import type { JsonValue, NodeKind, PermissionOperation, System } from "../../domain/contracts";
import type { WorkflowPlanStep } from "../../domain/planner";

const allowedKinds = new Set<NodeKind>([
  "source-search",
  "normalize",
  "eligibility-filter",
  "rank",
  "prepare-brief",
]);

const allowedOperations = new Set<PermissionOperation>([
  "read",
  "draft",
  "write",
  "submit",
  "spend",
  "delete",
]);

export interface WorkflowJsonPermission {
  capabilityId: string;
  resourceScope: string;
  operation: PermissionOperation;
  purpose: string;
  stepIndex?: number;
}

export interface WorkflowJsonStep extends WorkflowPlanStep {
  config?: Record<string, JsonValue>;
}

export interface ParsedWorkflowJson {
  name?: string;
  goal?: string;
  steps: WorkflowJsonStep[];
  permissions?: WorkflowJsonPermission[];
  importedSystem?: System;
}

function formatConversationContext(conversationContext: Array<{ role: string; content: string }>): string {
  return conversationContext
    .filter((message) => message.content.trim())
    .map((message) => `${message.role === "assistant" ? "Magtar" : "User"}: ${message.content.trim()}`)
    .join("\n");
}

export function createOpenCodeWorkflowPrompt(
  goal: string,
  conversationContext: Array<{ role: string; content: string }> = [],
): string {
  const context = formatConversationContext(conversationContext);
  return [
    "Design a small workflow for the user's goal. Do not use tools, search the web, read files, or run commands.",
    "This test build can only execute local opportunity fixtures. Use 3 to 5 steps and only these kinds: source-search, normalize, eligibility-filter, rank, prepare-brief.",
    "The fixtures expose only internship, hackathon, and fellowship rows with Remote, Bengaluru, or India locations, skill tags, focus domains, and deadline days. Do not claim live search or city-level coverage beyond those sample records. Magtar maps explicitly requested locations, skills, deadlines, opportunity types, and focus areas into node configuration; unspecified filters stay open.",
    "The first step must be source-search and the final step must be prepare-brief. Keep each title under 60 characters and purpose under 140 characters.",
    "Return only valid JSON in this exact shape: {\"steps\":[{\"kind\":\"source-search\",\"title\":\"...\",\"purpose\":\"...\"}]}. Do not include markdown fences or any other keys.",
    context ? `Relevant Chat context:\n${context}` : "",
    `User goal: ${goal}`,
  ].filter(Boolean).join("\n\n");
}

/** Builds an OpenCode prompt for general workflows that may declare permission requests for consequential actions. */
export function createOpenCodeGeneralWorkflowPrompt(
  goal: string,
  conversationContext: Array<{ role: string; content: string }> = [],
): string {
  const context = formatConversationContext(conversationContext);
  return [
    "Design a small workflow for the user's goal. Do not use tools, search the web, read files, or run commands.",
    "Use 3 to 5 steps with kinds from: source-search, normalize, eligibility-filter, rank, prepare-brief. Each step may include an optional config object (for source-search, use source: \"live-web-sources\" | \"arxiv\" | \"github\" | \"remote-jobs\" | \"url\"; for prepare-brief, use format: \"markdown\").",
    "Keep each title under 60 characters and purpose under 140 characters.",
    "If the goal involves external writes, submissions, spending, or deletions, include an optional \"permissions\" array of {\"capabilityId\":\"...\",\"resourceScope\":\"...\",\"operation\":\"read|draft|write|submit|spend|delete\",\"purpose\":\"...\",\"stepIndex\":0}. Consequential actions require user permission review before running.",
    "Return only valid JSON in this shape: {\"name\":\"...\",\"goal\":\"...\",\"steps\":[{\"kind\":\"source-search\",\"title\":\"...\",\"purpose\":\"...\"}],\"permissions\":[]}. Do not include markdown fences.",
    context ? `Relevant Chat context:\n${context}` : "",
    `User goal: ${goal}`,
  ].filter(Boolean).join("\n\n");
}

export function serializeSystemToJson(system: System): string {
  return JSON.stringify(system, null, 2);
}

export function parseWorkflowJsonInput(rawJson: string): ParsedWorkflowJson {
  const trimmed = rawJson.trim();
  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  if (!unfenced) {
    throw new Error("Workflow JSON input is empty.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(unfenced);
  } catch {
    throw new Error("Workflow JSON input is not valid JSON.");
  }

  if (!isPlainObject(parsed)) {
    throw new Error("Workflow JSON input must be a JSON object.");
  }

  if ("schemaVersion" in parsed) {
    return parseExportedSystemJson(parsed);
  }

  return parseWorkflowStepsJson(parsed);
}

function parseExportedSystemJson(record: Record<string, unknown>): ParsedWorkflowJson {
  if (record.schemaVersion !== 1) {
    throw new Error(`Unsupported Magtar system schemaVersion: ${String(record.schemaVersion)}.`);
  }
  if (!isPlainObject(record.workflow) || !Array.isArray(record.workflow.nodes) || !Array.isArray(record.workflow.connections)) {
    throw new Error("Exported Magtar system JSON must include workflow.nodes and workflow.connections arrays.");
  }
  if (record.workflow.nodes.length === 0) {
    throw new Error("Exported Magtar system JSON must contain at least one workflow node.");
  }

  const nodeIndexById = new Map<string, number>();
  const steps: WorkflowJsonStep[] = record.workflow.nodes.map((rawNode, index) => {
    if (!isPlainObject(rawNode)) {
      throw new Error(`Workflow node ${index + 1} is not an object.`);
    }
    if (typeof rawNode.title !== "string" || !rawNode.title.trim() || typeof rawNode.purpose !== "string" || !rawNode.purpose.trim()) {
      throw new Error(`Workflow node ${index + 1} needs a title and purpose.`);
    }
    if (typeof rawNode.kind !== "string" || !rawNode.kind.trim()) {
      throw new Error(`Workflow node ${index + 1} needs a kind.`);
    }
    if (typeof rawNode.id === "string") {
      nodeIndexById.set(rawNode.id, index);
    }
    const step: WorkflowJsonStep = {
      kind: mapToNodeKind(rawNode.kind),
      title: rawNode.title.trim().slice(0, 80),
      purpose: rawNode.purpose.trim().slice(0, 240),
    };
    if (isPlainObject(rawNode.config)) {
      step.config = rawNode.config as Record<string, JsonValue>;
    }
    return step;
  });

  const permissions: WorkflowJsonPermission[] = [];
  if (Array.isArray(record.permissions)) {
    for (const [index, rawPermission] of record.permissions.entries()) {
      const normalized = normalizePermission(rawPermission, `Permission ${index + 1}`);
      if (isPlainObject(rawPermission) && typeof rawPermission.nodeId === "string") {
        const mappedIndex = nodeIndexById.get(rawPermission.nodeId);
        if (mappedIndex !== undefined) normalized.stepIndex = mappedIndex;
      }
      permissions.push(normalized);
    }
  }

  return {
    name: typeof record.name === "string" && record.name.trim() ? record.name.trim() : undefined,
    goal: typeof record.goal === "string" && record.goal.trim() ? record.goal.trim() : undefined,
    steps,
    permissions: permissions.length > 0 ? permissions : undefined,
    importedSystem: record as unknown as System,
  };
}

function parseWorkflowStepsJson(record: Record<string, unknown>): ParsedWorkflowJson {
  if (!Array.isArray(record.steps) || record.steps.length === 0) {
    throw new Error("Workflow JSON must contain a non-empty \"steps\" array.");
  }

  const permissions: WorkflowJsonPermission[] = [];
  const steps: WorkflowJsonStep[] = record.steps.map((rawStep, index) => {
    if (!isPlainObject(rawStep)) {
      throw new Error(`Workflow step ${index + 1} is not an object.`);
    }
    if (typeof rawStep.kind !== "string" || !rawStep.kind.trim()) {
      throw new Error(`Workflow step ${index + 1} needs a kind.`);
    }
    if (typeof rawStep.title !== "string" || !rawStep.title.trim() || typeof rawStep.purpose !== "string" || !rawStep.purpose.trim()) {
      throw new Error(`Workflow step ${index + 1} needs a title and purpose.`);
    }

    const step: WorkflowJsonStep = {
      kind: mapToNodeKind(rawStep.kind),
      title: rawStep.title.trim().slice(0, 80),
      purpose: rawStep.purpose.trim().slice(0, 240),
    };
    if (isPlainObject(rawStep.config)) {
      step.config = normalizeStepConfig(step.kind, rawStep.config as Record<string, JsonValue>);
    }
    if (rawStep.permission !== undefined) {
      const permission = normalizePermission(rawStep.permission, `Step ${index + 1} permission`);
      permission.stepIndex = index;
      permissions.push(permission);
    }
    return step;
  });

  if (record.permissions !== undefined) {
    if (!Array.isArray(record.permissions)) {
      throw new Error("Workflow \"permissions\" must be an array.");
    }
    for (const [index, rawPermission] of record.permissions.entries()) {
      permissions.push(normalizePermission(rawPermission, `Permission ${index + 1}`));
    }
  }

  return {
    name: typeof record.name === "string" && record.name.trim() ? record.name.trim() : undefined,
    goal: typeof record.goal === "string" && record.goal.trim() ? record.goal.trim() : undefined,
    steps,
    permissions: permissions.length > 0 ? permissions : undefined,
  };
}

function normalizePermission(raw: unknown, label: string): WorkflowJsonPermission {
  if (!isPlainObject(raw)) {
    throw new Error(`${label} must be an object.`);
  }
  if (typeof raw.capabilityId !== "string" || !raw.capabilityId.trim()) {
    throw new Error(`${label} needs a capabilityId.`);
  }
  if (typeof raw.resourceScope !== "string" || !raw.resourceScope.trim()) {
    throw new Error(`${label} needs a resourceScope.`);
  }
  if (typeof raw.operation !== "string" || !allowedOperations.has(raw.operation as PermissionOperation)) {
    throw new Error(`${label} uses an unsupported operation.`);
  }
  if (typeof raw.purpose !== "string" || !raw.purpose.trim()) {
    throw new Error(`${label} needs a purpose.`);
  }
  const permission: WorkflowJsonPermission = {
    capabilityId: raw.capabilityId.trim(),
    resourceScope: raw.resourceScope.trim(),
    operation: raw.operation as PermissionOperation,
    purpose: raw.purpose.trim(),
  };
  if (typeof raw.stepIndex === "number" && Number.isInteger(raw.stepIndex) && raw.stepIndex >= 0) {
    permission.stepIndex = raw.stepIndex;
  }
  return permission;
}

function normalizeStepConfig(kind: NodeKind, config: Record<string, JsonValue>): Record<string, JsonValue> {
  const next: Record<string, JsonValue> = { ...config };
  if (kind === "source-search" && typeof next.source === "string") {
    const rawSource = next.source.trim().toLowerCase();
    const allowed = new Set([
      "local-opportunity-fixtures",
      "live-web-sources",
      "ai-research",
      "arxiv",
      "github",
      "remote-jobs",
      "url",
    ]);
    if (!allowed.has(rawSource)) {
      if (rawSource.includes("arxiv")) next.source = "arxiv";
      else if (rawSource.includes("github")) next.source = "github";
      else if (rawSource.includes("job") || rawSource.includes("intern") || rawSource.includes("remotive") || rawSource.includes("arbeitnow")) next.source = "remote-jobs";
      else if (rawSource.includes("fixture")) next.source = "local-opportunity-fixtures";
      else if (rawSource.startsWith("http://") || rawSource.startsWith("https://")) {
        next.url = next.source;
        next.source = "url";
      } else {
        next.source = "live-web-sources";
      }
    } else {
      next.source = rawSource;
    }
  }
  if (kind === "prepare-brief" && typeof next.format === "string") {
    const fmt = next.format.trim().toLowerCase();
    if (!["markdown", "table", "json"].includes(fmt)) {
      next.format = "markdown";
    } else {
      next.format = fmt;
    }
  }
  return next;
}

function mapToNodeKind(rawKind: string): NodeKind {
  const trimmed = rawKind.trim();
  if (allowedKinds.has(trimmed as NodeKind)) {
    return trimmed as NodeKind;
  }
  const normalized = trimmed.toLowerCase();
  if (/\b(?:filter|eligibility|validate|check|guard|condition|gate|match|verify|screen)\b|filter|eligib|validat|guard|verify/.test(normalized)) {
    return "eligibility-filter";
  }
  if (/rank|score|sort|priorit|classif|analy|evaluat|select|compar/.test(normalized)) {
    return "rank";
  }
  if (/normaliz|clean|pars|transform|extract|dedup|format|enrich|merg|convert|standardiz/.test(normalized)) {
    return "normalize";
  }
  if (/brief|summar|report|draft|write|notif|send|email|submit|publish|export|save|creat|post|spend|delet|dispatch/.test(normalized)) {
    return "prepare-brief";
  }
  if (/source|search|fetch|collect|ingest|read|query|scrap|trigger|input|http|api|webhook|load|discover|crawl/.test(normalized)) {
    return "source-search";
  }
  return "normalize";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function parseOpenCodeWorkflowPlan(response: string): WorkflowPlanStep[] {
  const candidate = response.match(/\{[\s\S]*\}/)?.[0];
  if (!candidate) throw new Error("OpenCode did not return a JSON workflow plan.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    throw new Error("OpenCode returned invalid JSON. Try again or use the local mock planner.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("OpenCode workflow plan must be a JSON object.");
  }
  const steps = (parsed as { steps?: unknown }).steps;
  if (!Array.isArray(steps) || steps.length < 3 || steps.length > 5) {
    throw new Error("OpenCode workflow plans must contain 3 to 5 steps.");
  }

  const normalized = steps.map(normalizeStep);

  if (normalized[0].kind !== "source-search" || normalized.at(-1)?.kind !== "prepare-brief") {
    throw new Error("OpenCode plans must start with local fixture search and finish with a review brief.");
  }
  return normalized;
}

/** Returns only complete step objects from an ACP text stream. */
export function parseOpenCodeWorkflowPlanProgress(response: string): WorkflowPlanStep[] {
  const stepsKey = response.indexOf('"steps"');
  if (stepsKey < 0) return [];
  const arrayStart = response.indexOf("[", stepsKey);
  if (arrayStart < 0) return [];

  const steps: WorkflowPlanStep[] = [];
  let cursor = arrayStart + 1;
  while (cursor < response.length) {
    while (cursor < response.length && /[\s,]/.test(response[cursor])) cursor += 1;
    if (response[cursor] === "]" || cursor >= response.length) break;
    if (response[cursor] !== "{") break;

    const objectEnd = findObjectEnd(response, cursor);
    if (objectEnd < 0) break;
    try {
      steps.push(normalizeStep(JSON.parse(response.slice(cursor, objectEnd + 1)), steps.length));
    } catch {
      break;
    }
    cursor = objectEnd + 1;
  }
  return steps;
}

function normalizeStep(step: unknown, index: number): WorkflowPlanStep {
  if (!step || typeof step !== "object" || Array.isArray(step)) {
    throw new Error(`OpenCode step ${index + 1} is not an object.`);
  }
  const record = step as Record<string, unknown>;
  if (typeof record.kind !== "string" || !allowedKinds.has(record.kind as NodeKind)) {
    throw new Error(`OpenCode step ${index + 1} uses an unsupported node type.`);
  }
  if (typeof record.title !== "string" || typeof record.purpose !== "string") {
    throw new Error(`OpenCode step ${index + 1} needs a title and purpose.`);
  }
  return {
    kind: record.kind as NodeKind,
    title: record.title.trim().slice(0, 80),
    purpose: record.purpose.trim().slice(0, 240),
  };
}

function findObjectEnd(value: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const character = value[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}
