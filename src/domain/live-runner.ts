import type {
  Approval,
  Artifact,
  DomainError,
  EntityId,
  ISODateTime,
  JsonValue,
  PermissionGrant,
  PermissionOperation,
  RunEvent,
  SourceReference,
  System,
  WorkflowNode,
} from "./contracts";
import { createEntityId, currentTimestamp, type IdFactory } from "./ids";
import { type MockRunEmission, WorkflowValidationError } from "./orchestrator";
import { validateSystem } from "./validator";

export interface LiveSourceItem {
  id: string;
  title: string;
  url: string;
  summary?: string;
  sourceLabel?: string;
  sourceType?: string;
  publishedAt?: string;
  tags?: string[];
  location?: string;
  deadlineDays?: number;
  metadata?: Record<string, JsonValue>;
}

export interface LiveSourceFetchParams {
  query: string;
  sourceType?: string;
  url?: string;
  limit?: number;
}

export interface LiveSourceFetchResult {
  items: LiveSourceItem[];
  fetchedAt: string;
  warnings: string[];
}

export interface LiveRunnerDeps {
  completePrompt(prompt: string, systemPrompt?: string): Promise<string>;
  fetchSources(params: LiveSourceFetchParams): Promise<LiveSourceFetchResult>;
}

export interface LiveRunOptions {
  runId?: EntityId;
  idFactory?: IdFactory;
  now?: () => ISODateTime;
  signal?: AbortSignal;
  approvedActionDigests?: string[];
  deniedActionDigests?: string[];
}

interface NodeExecutionOutput {
  items: LiveSourceItem[];
  sources: SourceReference[];
  briefMarkdown?: string;
  warnings: string[];
}

class LiveNodeExecutionError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, retryable = true) {
    super(message);
    this.name = "LiveNodeExecutionError";
    this.code = code;
    this.retryable = retryable;
  }
}

const consequentialOperations = new Set<PermissionOperation>(["write", "submit", "spend", "delete"]);

/**
 * Executes a validated workflow against live public sources and a real AI completion provider.
 */
export async function* runLiveWorkflow(
  system: System,
  deps: LiveRunnerDeps,
  options: LiveRunOptions = {},
): AsyncGenerator<MockRunEmission, void, void> {
  const validation = validateSystem(system);
  if (!validation.valid) throw new WorkflowValidationError(validation.errors);

  const idFactory = options.idFactory ?? createEntityId;
  const now = options.now ?? currentTimestamp;
  const runId = options.runId ?? idFactory("run");
  const emit = createRunEventFactory(runId, now, idFactory);
  const artifacts: Artifact[] = [];
  const outputs = new Map<EntityId, NodeExecutionOutput>();
  const orderedNodes = topologicalNodes(system.workflow.nodes, system.workflow.connections);
  let completedNodeIds: EntityId[] = [];

  yield {
    event: emit("run.started", { systemId: system.id, systemVersion: system.version }),
  };

  for (const node of orderedNodes) {
    if (options.signal?.aborted) {
      yield { event: emit("run.cancelled", { reason: "Cancelled by the user.", completedNodeIds }) };
      return;
    }

    const attempt = 1;
    yield { event: emit("node.started", { nodeId: node.id, attempt }) };

    const gateResult = evaluateNodePermissions(system, runId, node, options, idFactory);
    if (gateResult.kind === "failed") {
      yield { event: emit("node.failed", { nodeId: node.id, attempt, error: gateResult.error }) };
      yield {
        event: emit("run.failed", {
          nodeId: node.id,
          attempt,
          error: gateResult.error,
          artifactIds: artifacts.map((artifact) => artifact.id),
        }),
      };
      return;
    }
    if (gateResult.kind === "approval-required") {
      yield { event: emit("approval.required", { approval: gateResult.approval }) };
      return;
    }

    if (options.signal?.aborted) {
      yield { event: emit("run.cancelled", { reason: "Cancelled by the user.", completedNodeIds }) };
      return;
    }

    const input = readUpstreamOutput(system, node, outputs);

    let output: NodeExecutionOutput;
    try {
      output = await executeLiveNode(system, node, input, deps, now, idFactory);
    } catch (error) {
      const domainError = toNodeDomainError(node, error);
      yield { event: emit("node.failed", { nodeId: node.id, attempt, error: domainError }) };
      yield {
        event: emit("run.failed", {
          nodeId: node.id,
          attempt,
          error: domainError,
          artifactIds: artifacts.map((artifact) => artifact.id),
        }),
      };
      return;
    }

    if (options.signal?.aborted) {
      yield { event: emit("run.cancelled", { reason: "Cancelled by the user.", completedNodeIds }) };
      return;
    }

    outputs.set(node.id, output);
    const artifact = createLiveArtifact(node, runId, output, now(), idFactory);
    artifacts.push(artifact);
    completedNodeIds = [...completedNodeIds, node.id];

    yield {
      event: emit("node.completed", {
        nodeId: node.id,
        attempt,
        artifactIds: [artifact.id],
        summary: artifact.summary,
      }),
      artifact,
    };
  }

  const finalArtifact = artifacts[artifacts.length - 1];
  yield {
    event: emit("run.completed", {
      summary: finalArtifact?.summary ?? "Live workflow completed.",
      artifactIds: artifacts.map((artifact) => artifact.id),
    }),
  };
}

type PermissionGateResult =
  | { kind: "ok" }
  | { kind: "failed"; error: DomainError }
  | { kind: "approval-required"; approval: Approval };

function evaluateNodePermissions(
  system: System,
  runId: EntityId,
  node: WorkflowNode,
  options: LiveRunOptions,
  idFactory: IdFactory,
): PermissionGateResult {
  const nodePermissions = node.permissionIds
    .map((permissionId) => system.permissions.find((permission) => permission.id === permissionId))
    .filter((permission): permission is PermissionGrant => Boolean(permission));

  const blocked = nodePermissions.find(
    (permission) => permission.state !== "granted" && permission.state !== "requested",
  );
  if (blocked) {
    return {
      kind: "failed",
      error: {
        code: "PERMISSION_NOT_GRANTED",
        message: `Access for ${blocked.resourceScope} was ${blocked.state}. Review the permission before running this step.`,
        retryable: false,
        entityId: node.id,
      },
    };
  }

  for (const permission of nodePermissions) {
    const needsApproval =
      permission.state === "requested" || consequentialOperations.has(permission.operation);
    if (!needsApproval) continue;

    const actionDigest = buildActionDigest(system, node.id, permission);
    if (options.deniedActionDigests?.includes(actionDigest)) {
      return {
        kind: "failed",
        error: {
          code: "PERMISSION_DENIED",
          message: `User denied permission for ${permission.operation} access to ${permission.resourceScope}.`,
          retryable: false,
          entityId: node.id,
        },
      };
    }

    if (options.approvedActionDigests?.includes(actionDigest)) {
      continue;
    }

    return {
      kind: "approval-required",
      approval: {
        id: idFactory("approval"),
        runId,
        systemId: system.id,
        systemVersion: system.version,
        nodeId: node.id,
        actionDigest,
        userVisibleSummary: `Review ${permission.operation} access to ${permission.resourceScope} for this step. Approval applies to this run only.`,
        state: "pending",
      },
    };
  }

  return { kind: "ok" };
}

async function executeLiveNode(
  system: System,
  node: WorkflowNode,
  input: NodeExecutionOutput,
  deps: LiveRunnerDeps,
  now: () => ISODateTime,
  idFactory: IdFactory,
): Promise<NodeExecutionOutput> {
  switch (node.kind) {
    case "source-search":
      return executeSourceSearchNode(system, node, deps, now, idFactory);
    case "normalize":
      return executeNormalizeNode(node, input);
    case "eligibility-filter":
      return executeFilterNode(system, node, input, deps);
    case "rank":
      return executeRankNode(system, node, input, deps);
    case "prepare-brief":
      return executeBriefNode(system, node, input, deps);
  }
}

async function executeSourceSearchNode(
  system: System,
  node: WorkflowNode,
  deps: LiveRunnerDeps,
  now: () => ISODateTime,
  idFactory: IdFactory,
): Promise<NodeExecutionOutput> {
  const query = typeof node.config.query === "string" && node.config.query.trim()
    ? node.config.query.trim()
    : system.goal;
  const sourceType = typeof node.config.source === "string" ? node.config.source : undefined;
  const url = typeof node.config.url === "string" && node.config.url.trim()
    ? node.config.url.trim()
    : undefined;
  const limit = typeof node.config.limit === "number" && node.config.limit > 0
    ? node.config.limit
    : 10;

  let fetched: LiveSourceFetchResult;
  try {
    fetched = await deps.fetchSources({ query, sourceType, url, limit });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new LiveNodeExecutionError(
      "LIVE_SOURCE_FAILED",
      `Live source fetch failed for "${node.title}": ${detail}`,
      true,
    );
  }

  if (!Array.isArray(fetched.items) || fetched.items.length === 0) {
    const warningText = fetched.warnings?.length ? ` (${fetched.warnings.join("; ")})` : "";
    throw new LiveNodeExecutionError(
      "LIVE_SOURCE_FAILED",
      `Live source search returned 0 results for "${query}"${warningText}. Adjust the query or source provider and retry.`,
      true,
    );
  }

  const accessedAt = fetched.fetchedAt || now();
  const items = fetched.items.map((item, index) => normalizeItem(item, index));
  const sources: SourceReference[] = items.map((item) => ({
    id: idFactory("source"),
    title: item.title,
    url: item.url || undefined,
    sourceKind: item.url || sourceType !== "local-opportunity-fixtures" ? "external" : "local-fixture",
    accessedAt,
  }));

  return {
    items,
    sources: deduplicateSources(sources),
    warnings: fetched.warnings ?? [],
  };
}

function executeNormalizeNode(
  node: WorkflowNode,
  input: NodeExecutionOutput,
): NodeExecutionOutput {
  const dedupeKey = typeof node.config.dedupeBy === "string" && node.config.dedupeBy.trim()
    ? node.config.dedupeBy.trim()
    : "url";
  const seen = new Set<string>();
  const items: LiveSourceItem[] = [];

  for (const [index, rawItem] of input.items.entries()) {
    const item = normalizeItem(rawItem, index);
    const candidateKey = extractDedupeKey(item, dedupeKey);
    if (candidateKey && seen.has(candidateKey)) continue;
    if (candidateKey) seen.add(candidateKey);
    items.push(item);
  }

  return {
    items,
    sources: filterSourcesForItems(input.sources, items),
    warnings: input.warnings,
  };
}

async function executeFilterNode(
  system: System,
  node: WorkflowNode,
  input: NodeExecutionOutput,
  deps: LiveRunnerDeps,
): Promise<NodeExecutionOutput> {
  if (input.items.length === 0) {
    return { items: [], sources: [], warnings: input.warnings };
  }

  let filtered = applyStructuredFilters(node, input.items);
  const criteria = typeof node.config.criteria === "string" ? node.config.criteria.trim() : "";

  if (filtered.length > 0 && (criteria || hasSemanticFilterIntent(node))) {
    const agent = findNodeAgent(system, node);
    const prompt = [
      "Filter the candidate items below according to the workflow step criteria.",
      `Workflow goal: ${system.goal}`,
      `Step purpose: ${node.purpose}`,
      criteria ? `Explicit criteria: ${criteria}` : "",
      `Config: ${JSON.stringify(node.config)}`,
      `Items: ${JSON.stringify(filtered.map(summarizeItemForPrompt))}`,
      'Return ONLY valid JSON: {"keepIds":["id1"],"reasons":{"id1":"short reason"}}.',
    ].filter(Boolean).join("\n");

    try {
      const raw = await deps.completePrompt(prompt, agent?.instructionSummary);
      const parsed = tryParseJsonObject(raw);
      if (parsed && Array.isArray(parsed.keepIds)) {
        const keepSet = new Set(parsed.keepIds.map(String));
        const reasons = isPlainObject(parsed.reasons) ? parsed.reasons : {};
        filtered = filtered
          .filter((item) => keepSet.has(item.id))
          .map((item) => {
            const reason = reasons[item.id];
            if (typeof reason !== "string" || !reason.trim()) return item;
            return {
              ...item,
              metadata: { ...(item.metadata ?? {}), filterReason: reason.trim() },
            };
          });
      }
    } catch {
      // Preserve structured-filter results if semantic filtering is unavailable.
    }
  }

  return {
    items: filtered,
    sources: filterSourcesForItems(input.sources, filtered),
    warnings: input.warnings,
  };
}

async function executeRankNode(
  system: System,
  node: WorkflowNode,
  input: NodeExecutionOutput,
  deps: LiveRunnerDeps,
): Promise<NodeExecutionOutput> {
  if (input.items.length === 0) {
    return { items: [], sources: [], warnings: input.warnings };
  }

  const limit = typeof node.config.limit === "number" && node.config.limit >= 1
    ? Math.floor(node.config.limit)
    : 10;
  const agent = findNodeAgent(system, node);

  const prompt = [
    "Rank the candidate items below from most relevant to least relevant.",
    `Workflow goal: ${system.goal}`,
    `Step purpose: ${node.purpose}`,
    agent ? `Agent (${agent.name}): ${agent.purpose}. Instructions: ${agent.instructionSummary}` : "",
    `Config: ${JSON.stringify(node.config)}`,
    `Items: ${JSON.stringify(input.items.map(summarizeItemForPrompt))}`,
    'Return ONLY valid JSON: {"ranked":[{"id":"...","score":0.95,"reason":"..."}]}.',
  ].filter(Boolean).join("\n");

  let rankedItems: LiveSourceItem[] | null = null;
  try {
    const raw = await deps.completePrompt(prompt, agent?.instructionSummary);
    rankedItems = applyAiRanking(input.items, raw);
  } catch {
    rankedItems = null;
  }

  const ordered = rankedItems ?? fallbackRankItems(system, node, input.items);
  const sliced = ordered.slice(0, limit);

  return {
    items: sliced,
    sources: filterSourcesForItems(input.sources, sliced),
    warnings: input.warnings,
  };
}

async function executeBriefNode(
  system: System,
  node: WorkflowNode,
  input: NodeExecutionOutput,
  deps: LiveRunnerDeps,
): Promise<NodeExecutionOutput> {
  const agent = findNodeAgent(system, node);
  const format = typeof node.config.format === "string" ? node.config.format : "markdown";
  const prompt = [
    `Prepare a structured ${format} brief for the user's goal using ONLY the verified items and URLs below.`,
    "Cite real source URLs as Markdown links [Title](URL) where available. Do not invent URLs.",
    `Workflow goal: ${system.goal}`,
    `Step purpose: ${node.purpose}`,
    agent ? `Agent (${agent.name}): ${agent.instructionSummary}` : "",
    `Items: ${JSON.stringify(input.items.map(summarizeItemForPrompt))}`,
    `Sources: ${JSON.stringify(input.sources)}`,
  ].filter(Boolean).join("\n\n");

  let response: string;
  try {
    response = await deps.completePrompt(prompt, agent?.instructionSummary);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new LiveNodeExecutionError(
      "LIVE_AI_FAILED",
      `AI completion failed while preparing brief in "${node.title}": ${detail}`,
      true,
    );
  }

  const parsed = tryParseJsonObject(response);
  let markdown = parsed && typeof parsed.markdown === "string" && parsed.markdown.trim()
    ? parsed.markdown.trim()
    : response.trim();

  if (!markdown) {
    throw new LiveNodeExecutionError(
      "LIVE_AI_FAILED",
      `AI completion returned an empty brief for "${node.title}".`,
      true,
    );
  }

  markdown = ensureSourceUrlsInMarkdown(markdown, input.sources);

  return {
    items: input.items,
    sources: input.sources,
    briefMarkdown: markdown,
    warnings: input.warnings,
  };
}

function createLiveArtifact(
  node: WorkflowNode,
  runId: EntityId,
  output: NodeExecutionOutput,
  createdAt: ISODateTime,
  idFactory: IdFactory,
): Artifact {
  if (node.kind === "prepare-brief") {
    return {
      id: idFactory("artifact"),
      runId,
      nodeId: node.id,
      kind: "research-brief",
      title: node.title || "Live research brief",
      summary: `Prepared live brief from ${output.items.length} items and ${output.sources.length} external sources.`,
      content: {
        markdown: output.briefMarkdown ?? "",
        items: output.items as unknown as JsonValue,
        liveRun: true,
      },
      sources: output.sources,
      createdAt,
    };
  }

  return {
    id: idFactory("artifact"),
    runId,
    nodeId: node.id,
    kind: "opportunity-list",
    title: `${node.title} output`,
    summary: `${output.items.length} live source items processed (${output.sources.length} external sources).`,
    content: output.items as unknown as JsonValue,
    sources: output.sources,
    createdAt,
  };
}

function readUpstreamOutput(
  system: System,
  node: WorkflowNode,
  outputs: Map<EntityId, NodeExecutionOutput>,
): NodeExecutionOutput {
  const incomingConnections = system.workflow.connections.filter(
    (connection) => connection.targetNodeId === node.id,
  );
  if (incomingConnections.length === 0) {
    return { items: [], sources: [], warnings: [] };
  }

  const items: LiveSourceItem[] = [];
  const sources: SourceReference[] = [];
  const warnings: string[] = [];

  for (const connection of incomingConnections) {
    const upstream = outputs.get(connection.sourceNodeId);
    if (!upstream) continue;
    items.push(...upstream.items);
    sources.push(...upstream.sources);
    warnings.push(...upstream.warnings);
  }

  return {
    items,
    sources: deduplicateSources(sources),
    warnings: [...new Set(warnings)],
  };
}

function applyStructuredFilters(node: WorkflowNode, items: LiveSourceItem[]): LiveSourceItem[] {
  const config = node.config;
  const minimumDeadlineDays = typeof config.minimumDeadlineDays === "number"
    ? config.minimumDeadlineDays
    : undefined;
  const acceptedLocations = Array.isArray(config.acceptedLocations)
    ? config.acceptedLocations.map((location) => String(location).toLowerCase())
    : undefined;
  const interests = Array.isArray(config.interests)
    ? config.interests.map((interest) => String(interest).toLowerCase())
    : undefined;

  return items.filter((item) => {
    if (
      minimumDeadlineDays !== undefined
      && typeof item.deadlineDays === "number"
      && item.deadlineDays < minimumDeadlineDays
    ) {
      return false;
    }
    if (
      acceptedLocations
      && acceptedLocations.length > 0
      && typeof item.location === "string"
      && item.location.trim()
      && !acceptedLocations.includes(item.location.toLowerCase())
    ) {
      return false;
    }
    if (interests && interests.length > 0 && Array.isArray(item.tags) && item.tags.length > 0) {
      const loweredTags = item.tags.map((tag) => tag.toLowerCase());
      const haystack = `${item.title} ${item.summary ?? ""}`.toLowerCase();
      const matched = interests.some(
        (interest) => loweredTags.includes(interest) || haystack.includes(interest),
      );
      if (!matched) return false;
    }
    return true;
  });
}

function hasSemanticFilterIntent(node: WorkflowNode): boolean {
  const keys = Object.keys(node.config);
  if (keys.length === 0) return true;
  const structuredOnly = keys.every((key) =>
    ["minimumDeadlineDays", "acceptedLocations", "interests", "types", "domains"].includes(key),
  );
  return !structuredOnly || Boolean(node.purpose.trim());
}

function applyAiRanking(items: LiveSourceItem[], response: string): LiveSourceItem[] | null {
  const trimmed = response.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const objectMatch = trimmed.match(/\{[\s\S]*\}/)?.[0];
    if (!objectMatch) return null;
    try {
      parsed = JSON.parse(objectMatch);
    } catch {
      return null;
    }
  }

  const byId = new Map(items.map((item) => [item.id, item]));
  const ordered: LiveSourceItem[] = [];
  const used = new Set<string>();

  const entries: Array<{ id: string; score?: number; reason?: string }> = [];
  if (isPlainObject(parsed) && Array.isArray(parsed.ranked)) {
    for (const row of parsed.ranked) {
      if (isPlainObject(row) && typeof row.id === "string") {
        entries.push({
          id: row.id,
          score: typeof row.score === "number" ? row.score : undefined,
          reason: typeof row.reason === "string" ? row.reason : undefined,
        });
      }
    }
  } else if (isPlainObject(parsed) && Array.isArray(parsed.ids)) {
    for (const id of parsed.ids) {
      if (typeof id === "string") entries.push({ id });
    }
  } else if (Array.isArray(parsed)) {
    for (const row of parsed) {
      if (typeof row === "string") entries.push({ id: row });
      else if (isPlainObject(row) && typeof row.id === "string") {
        entries.push({
          id: row.id,
          score: typeof row.score === "number" ? row.score : undefined,
          reason: typeof row.reason === "string" ? row.reason : undefined,
        });
      }
    }
  }

  if (entries.length === 0) return null;

  for (const entry of entries) {
    const match = byId.get(entry.id);
    if (!match || used.has(match.id)) continue;
    used.add(match.id);
    ordered.push({
      ...match,
      metadata: {
        ...(match.metadata ?? {}),
        ...(entry.score !== undefined ? { score: entry.score } : {}),
        ...(entry.reason ? { rankReason: entry.reason } : {}),
      },
    });
  }

  for (const item of items) {
    if (!used.has(item.id)) ordered.push(item);
  }
  return ordered;
}

function fallbackRankItems(
  system: System,
  node: WorkflowNode,
  items: LiveSourceItem[],
): LiveSourceItem[] {
  const priorities = Array.isArray(node.config.prioritize)
    ? node.config.prioritize.map((entry) => String(entry).toLowerCase())
    : system.goal.toLowerCase().split(/\W+/).filter((word) => word.length > 3);

  return [...items].sort((left, right) => {
    const leftScore = keywordOverlapScore(left, priorities);
    const rightScore = keywordOverlapScore(right, priorities);
    return rightScore - leftScore;
  });
}

function keywordOverlapScore(item: LiveSourceItem, keywords: string[]): number {
  const haystack = `${item.title} ${item.summary ?? ""} ${(item.tags ?? []).join(" ")}`.toLowerCase();
  let score = 0;
  for (const keyword of keywords) {
    if (haystack.includes(keyword)) score += 1;
  }
  return score;
}

function normalizeItem(item: LiveSourceItem, index: number): LiveSourceItem {
  const title = (item.title ?? "").trim() || `Item ${index + 1}`;
  const url = (item.url ?? "").trim();
  const id = (item.id ?? "").trim() || url || `item-${index + 1}`;
  return {
    ...item,
    id,
    title,
    url,
    summary: item.summary?.trim() || undefined,
    sourceLabel: item.sourceLabel?.trim() || undefined,
    tags: Array.isArray(item.tags) ? item.tags.map((tag) => String(tag).trim()).filter(Boolean) : undefined,
  };
}

function extractDedupeKey(item: LiveSourceItem, dedupeBy: string): string {
  switch (dedupeBy) {
    case "id":
      return item.id.toLowerCase();
    case "title":
      return item.title.toLowerCase();
    case "url":
      return (item.url || item.id).toLowerCase();
    default: {
      const value = (item as unknown as Record<string, unknown>)[dedupeBy];
      return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : item.id.toLowerCase();
    }
  }
}

function deduplicateSources(sources: SourceReference[]): SourceReference[] {
  const seen = new Set<string>();
  const result: SourceReference[] = [];
  for (const source of sources) {
    const key = (source.url || source.id).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(source);
  }
  return result;
}

function filterSourcesForItems(sources: SourceReference[], items: LiveSourceItem[]): SourceReference[] {
  if (items.length === 0) return [];
  const itemUrls = new Set(items.map((item) => item.url.toLowerCase()).filter(Boolean));
  const itemTitles = new Set(items.map((item) => item.title.toLowerCase()));
  const matched = sources.filter(
    (source) =>
      (source.url && itemUrls.has(source.url.toLowerCase()))
      || itemTitles.has(source.title.toLowerCase()),
  );
  return matched.length > 0 ? matched : sources;
}

function ensureSourceUrlsInMarkdown(markdown: string, sources: SourceReference[]): string {
  const citedSources = sources.filter((source) => Boolean(source.url));
  if (citedSources.length === 0) return markdown;
  const hasAnyUrl = citedSources.some((source) => source.url && markdown.includes(source.url));
  if (hasAnyUrl) return markdown;

  const lines = citedSources.map((source) => `- [${source.title}](${source.url})`);
  return [markdown, "", "## Sources", ...lines].join("\n");
}

function summarizeItemForPrompt(item: LiveSourceItem): Record<string, JsonValue> {
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    summary: item.summary ?? null,
    tags: item.tags ?? [],
    location: item.location ?? null,
    deadlineDays: item.deadlineDays ?? null,
  };
}

function findNodeAgent(system: System, node: WorkflowNode) {
  return node.agentId ? system.agents.find((agent) => agent.id === node.agentId) : undefined;
}

function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const candidate = trimmed.startsWith("{") ? trimmed : trimmed.match(/\{[\s\S]*\}/)?.[0];
  if (!candidate) return null;
  try {
    const parsed = JSON.parse(candidate);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toNodeDomainError(node: WorkflowNode, error: unknown): DomainError {
  if (error instanceof LiveNodeExecutionError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      entityId: node.id,
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    code: "LIVE_NODE_FAILED",
    message: `${node.title} failed: ${message}`,
    retryable: true,
    entityId: node.id,
  };
}

function buildActionDigest(
  system: System,
  nodeId: EntityId,
  permission: Pick<PermissionGrant, "id" | "operation" | "resourceScope">,
): string {
  return `${system.id}:${system.version}:${nodeId}:${permission.id}:${permission.operation}:${permission.resourceScope}`;
}

function createRunEventFactory(runId: EntityId, now: () => ISODateTime, idFactory: IdFactory) {
  let sequence = 0;
  return <T extends RunEvent["type"]>(
    type: T,
    payload: Extract<RunEvent, { type: T }>["payload"],
  ): RunEvent => {
    sequence += 1;
    return {
      eventId: idFactory("event"),
      aggregateId: runId,
      sequence,
      occurredAt: now(),
      type,
      payload,
    } as RunEvent;
  };
}

function topologicalNodes(
  nodes: WorkflowNode[],
  connections: System["workflow"]["connections"],
): WorkflowNode[] {
  const incoming = new Map(nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const connection of connections) {
    incoming.set(connection.targetNodeId, (incoming.get(connection.targetNodeId) ?? 0) + 1);
    const children = outgoing.get(connection.sourceNodeId) ?? [];
    children.push(connection.targetNodeId);
    outgoing.set(connection.sourceNodeId, children);
  }
  const ready = nodes.filter((node) => incoming.get(node.id) === 0);
  const ordered: WorkflowNode[] = [];
  while (ready.length) {
    const node = ready.shift()!;
    ordered.push(node);
    for (const childId of outgoing.get(node.id) ?? []) {
      const count = (incoming.get(childId) ?? 0) - 1;
      incoming.set(childId, count);
      if (count === 0) {
        const child = nodes.find((candidate) => candidate.id === childId);
        if (child) ready.push(child);
      }
    }
  }
  return ordered;
}
