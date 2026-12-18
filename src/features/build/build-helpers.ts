import type {
  Artifact,
  Connection,
  EntityId,
  JsonValue,
  NodeKind,
  RunAggregate,
  RunEvent,
  System,
  WorkflowNode,
} from "../../domain/contracts";
import type { RunImprovementSuggestion } from "../opencode/workflow-modifier";

export type CanvasNodeVisualRole = "trigger" | "agent" | "action";

export interface AgentToolItem {
  id: string;
  label: string;
  kind: "search" | "lookup" | "calculator" | "memory" | "custom";
  description?: string;
}

export interface NodeEditorMetadata {
  nodeRole?: CanvasNodeVisualRole;
  chatModel: string;
  maxIterations: number;
  memoryLimit: string;
  agentTools: AgentToolItem[];
}

export interface BuildCollaborationMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  actionLabel?: string;
  actionRequest?: string;
  applied?: boolean;
}

export interface LiveExecutionStepLog {
  nodeId: EntityId;
  shortLabel: string;
  title: string;
  role: CanvasNodeVisualRole;
  status: "queued" | "running" | "complete" | "needs-approval" | "failed" | "paused";
  processingLine: string;
  jsonOutput: string;
}

export type BuildEditorTab = "editor" | "executions" | "test";

const VALID_ROLES = new Set<CanvasNodeVisualRole>(["trigger", "agent", "action"]);
const VALID_TOOL_KINDS = new Set<AgentToolItem["kind"]>(["search", "lookup", "calculator", "memory", "custom"]);
const CONSEQUENTIAL_OPS = new Set(["write", "submit", "spend", "delete"]);
const SECRET_KEY_PATTERN = /(?:api[_-]?key|secret|token|password|passphrase|authorization|credential|private[_-]?key)/i;
const DEFAULT_CHAT_MODEL = "opencode/big-pickle";
const DEFAULT_MAX_ITERATIONS = 10;
const DEFAULT_MEMORY_LIMIT = "50k tokens";

export function resolveNodeVisualRole(
  node: WorkflowNode,
  allNodes: WorkflowNode[],
): CanvasNodeVisualRole {
  const configuredRole = node.config?.nodeRole;
  if (typeof configuredRole === "string" && VALID_ROLES.has(configuredRole as CanvasNodeVisualRole)) {
    return configuredRole as CanvasNodeVisualRole;
  }

  if (node.kind === "source-search") {
    return "trigger";
  }

  if (Array.isArray(node.config?.agentTools)) {
    return "agent";
  }

  const hasOtherDesignatedAgent = allNodes.some(
    (candidate) =>
      candidate.id !== node.id &&
      (candidate.config?.nodeRole === "agent" || Array.isArray(candidate.config?.agentTools)),
  );

  if (!hasOtherDesignatedAgent && node.kind === "rank" && allNodes.length >= 3) {
    const firstRankNode = allNodes.find((candidate) => candidate.kind === "rank");
    if (!firstRankNode || firstRankNode.id === node.id) {
      return "agent";
    }
  }

  return "action";
}

export function readNodeEditorMetadata(
  node: WorkflowNode,
  defaultModel?: string,
  allNodes?: WorkflowNode[],
): NodeEditorMetadata {
  const config = isPlainRecord(node.config) ? node.config : {};
  const rawRole = config.nodeRole;
  const nodeRole = typeof rawRole === "string" && VALID_ROLES.has(rawRole as CanvasNodeVisualRole)
    ? (rawRole as CanvasNodeVisualRole)
    : undefined;

  const rawModel = config.chatModel;
  const chatModel = typeof rawModel === "string" && rawModel.trim()
    ? rawModel.trim()
    : defaultModel?.trim() || DEFAULT_CHAT_MODEL;

  const rawIterations = config.maxIterations;
  const maxIterations = typeof rawIterations === "number" && Number.isInteger(rawIterations) && rawIterations >= 1
    ? Math.min(rawIterations, 100)
    : DEFAULT_MAX_ITERATIONS;

  const rawMemoryLimit = config.memoryLimit;
  const memoryLimit = typeof rawMemoryLimit === "string" && rawMemoryLimit.trim()
    ? rawMemoryLimit.trim()
    : DEFAULT_MEMORY_LIMIT;

  const hasSavedTools = Array.isArray(config.agentTools);
  const savedTools = hasSavedTools ? sanitizeAgentTools(config.agentTools as JsonValue[]) : [];
  const isDesignatedAgent = allNodes
    ? resolveNodeVisualRole(node, allNodes) === "agent"
    : nodeRole === "agent" || (nodeRole === undefined && node.kind === "rank");

  const agentTools = hasSavedTools
    ? savedTools
    : isDesignatedAgent
      ? deriveStarterAgentTools(node.kind)
      : [];

  return {
    ...(nodeRole ? { nodeRole } : {}),
    chatModel,
    maxIterations,
    memoryLimit,
    agentTools,
  };
}

export function addAgentToolToConfig(
  config: Record<string, JsonValue>,
  label: string,
  kind: AgentToolItem["kind"] = "custom",
): Record<string, JsonValue> {
  const baseConfig = isPlainRecord(config) ? { ...config } : {};
  const trimmedLabel = label.trim();
  if (!trimmedLabel) {
    return baseConfig;
  }

  const normalizedKind = VALID_TOOL_KINDS.has(kind) ? kind : "custom";
  const existingTools = Array.isArray(baseConfig.agentTools)
    ? sanitizeAgentTools(baseConfig.agentTools as JsonValue[])
    : [];

  const nextId = createDeterministicToolId(trimmedLabel, existingTools);
  const nextTool: AgentToolItem = {
    id: nextId,
    label: trimmedLabel,
    kind: normalizedKind,
  };

  return {
    ...baseConfig,
    agentTools: [...existingTools, nextTool].map(serializeAgentTool),
  };
}

export function removeAgentToolFromConfig(
  config: Record<string, JsonValue>,
  toolId: string,
): Record<string, JsonValue> {
  const baseConfig = isPlainRecord(config) ? { ...config } : {};
  const existingTools = Array.isArray(baseConfig.agentTools)
    ? sanitizeAgentTools(baseConfig.agentTools as JsonValue[])
    : [];

  return {
    ...baseConfig,
    agentTools: existingTools
      .filter((tool) => tool.id !== toolId)
      .map(serializeAgentTool),
  };
}

export function buildProactiveCollaborationHint(
  system: System,
  latestRun?: RunAggregate,
  improvements?: RunImprovementSuggestion[],
): BuildCollaborationMessage | null {
  const nodes = system.workflow.nodes;
  if (nodes.length === 0) {
    return null;
  }

  const scopedRun = latestRun && latestRun.run.systemId === system.id ? latestRun : undefined;
  const createdAt = scopedRun?.run.completedAt ?? scopedRun?.run.startedAt ?? system.updatedAt;
  const nodeIds = new Set(nodes.map((node) => node.id));
  const validImprovements = (improvements ?? []).filter(
    (item) => !item.targetNodeId || nodeIds.has(item.targetNodeId),
  );

  if (validImprovements.length > 0 && (!latestRun || scopedRun)) {
    const top = validImprovements[0];
    return {
      id: `collab-hint-improvement-${top.id}`,
      role: "assistant",
      content: `${top.title}: ${top.rationale}`,
      createdAt,
      actionLabel: "Apply suggestion",
      actionRequest: top.id,
      applied: false,
    };
  }

  if (scopedRun?.run.status === "waiting") {
    const approvalEvent = [...scopedRun.events].reverse().find((event) => event.type === "approval.required");
    const summary = approvalEvent && approvalEvent.type === "approval.required"
      ? approvalEvent.payload.approval.userVisibleSummary
      : "An action step requires your explicit per-run approval before continuing.";
    return {
      id: `collab-hint-approval-${scopedRun.run.id}`,
      role: "assistant",
      content: `Execution is paused for permission review: ${summary}`,
      createdAt,
    };
  }

  if (scopedRun?.run.status === "failed") {
    const failureEvent = [...scopedRun.events].reverse().find((event) => event.type === "node.failed");
    const failedNode = failureEvent && failureEvent.type === "node.failed"
      ? nodes.find((node) => node.id === failureEvent.payload.nodeId)
      : undefined;
    const message = failureEvent && failureEvent.type === "node.failed"
      ? redactSecretStrings(failureEvent.payload.error.message)
      : "The latest run encountered an error.";
    return {
      id: `collab-hint-failed-${scopedRun.run.id}`,
      role: "assistant",
      content: `Latest run failed${failedNode ? ` at "${failedNode.title}"` : ""}: ${message}`,
      createdAt,
      actionLabel: "Suggest fix",
      actionRequest: `Diagnose and propose a safe fix for the failure${failedNode ? ` in "${failedNode.title}"` : ""}: ${message}`,
      applied: false,
    };
  }

  const hasFilter = nodes.some((node) => node.kind === "eligibility-filter");
  if (!hasFilter && nodes.length >= 2) {
    return {
      id: `collab-hint-filter-${system.id}-v${system.version}`,
      role: "assistant",
      content: "I reviewed your workflow and noticed there is no eligibility filter step yet. Adding a filter step can prevent irrelevant or expired records from reaching your ranking agent and brief.",
      createdAt,
      actionLabel: "Generate logic automatically",
      actionRequest: "Add an eligibility-filter step before ranking to filter out mismatched or expired items.",
      applied: false,
    };
  }

  const guardedPermissions = system.permissions.filter(
    (perm) => perm.state !== "granted" || CONSEQUENTIAL_OPS.has(perm.operation),
  );
  if (guardedPermissions.length > 0) {
    return {
      id: `collab-hint-permissions-${system.id}-v${system.version}`,
      role: "assistant",
      content: `${guardedPermissions.length} permission scope${guardedPermissions.length === 1 ? "" : "s"} require explicit review before running or activating this workflow. Open the Test tab to inspect access boundaries.`,
      createdAt,
    };
  }

  const agentNode = nodes.find((node) => resolveNodeVisualRole(node, nodes) === "agent");
  return {
    id: `collab-hint-ready-${system.id}-v${system.version}`,
    role: "assistant",
    content: agentNode
      ? `Your ${nodes.length}-step workflow routes through "${agentNode.title}" with read-only defaults. Ask me to refine filters, adjust ranking priorities, or inspect node logic.`
      : `Your ${nodes.length}-step workflow is structured and ready. Ask me to adjust criteria, add a step, or explain how data flows between nodes.`,
    createdAt,
    actionLabel: "Review workflow",
    actionRequest: "Review this workflow and recommend one high-value refinement.",
    applied: false,
  };
}

export function projectLiveExecutionLogs(
  system: System,
  runAggregate?: RunAggregate,
): LiveExecutionStepLog[] {
  const scopedRun = runAggregate && runAggregate.run.systemId === system.id ? runAggregate : undefined;
  const allNodes = system.workflow.nodes;
  const orderedNodes = orderNodesTopologically(allNodes, system.workflow.connections);

  const latestEventByNodeId = new Map<EntityId, RunEvent>();
  const startedNodeIds = new Set<EntityId>();
  const completedNodeIds = new Set<EntityId>();
  const failedNodeIds = new Set<EntityId>();
  const approvalNodeIds = new Set<EntityId>();

  if (scopedRun) {
    for (const event of scopedRun.events) {
      const nodeId = extractEventNodeId(event);
      if (!nodeId) continue;
      latestEventByNodeId.set(nodeId, event);
      switch (event.type) {
        case "node.started":
          startedNodeIds.add(nodeId);
          failedNodeIds.delete(nodeId);
          break;
        case "node.completed":
          completedNodeIds.add(nodeId);
          approvalNodeIds.delete(nodeId);
          failedNodeIds.delete(nodeId);
          break;
        case "node.failed":
          failedNodeIds.add(nodeId);
          break;
        case "approval.required":
          approvalNodeIds.add(nodeId);
          break;
        default:
          break;
      }
    }
  }

  const latestArtifactByNodeId = new Map<EntityId, Artifact>();
  if (scopedRun) {
    for (const artifact of scopedRun.artifacts) {
      if (artifact.nodeId) {
        latestArtifactByNodeId.set(artifact.nodeId, artifact);
      }
    }
  }

  return orderedNodes.map((node) => {
    const role = resolveNodeVisualRole(node, allNodes);
    const shortLabel = resolveShortStepLabel(node, role);
    const status = resolveStepLogStatus(
      node,
      system,
      scopedRun,
      { startedNodeIds, completedNodeIds, failedNodeIds, approvalNodeIds },
    );

    const artifact = latestArtifactByNodeId.get(node.id);
    const event = latestEventByNodeId.get(node.id);

    let rawOutput: unknown;
    if (artifact) {
      rawOutput = artifact.content;
    } else if (event) {
      rawOutput = event.payload;
    } else {
      rawOutput = {
        nodeId: node.id,
        kind: node.kind,
        status,
        config: node.config,
      };
    }

    const sanitizedOutput = sanitizeForLog(rawOutput);
    const jsonOutput = JSON.stringify(sanitizedOutput, null, 2) ?? "{}";

    return {
      nodeId: node.id,
      shortLabel,
      title: node.title,
      role,
      status,
      processingLine: `Processing node: ${node.title}`,
      jsonOutput,
    };
  });
}

function deriveStarterAgentTools(kind: NodeKind): AgentToolItem[] {
  if (kind === "rank") {
    return [
      { id: "starter-search", label: "Source search", kind: "search", description: "Reads configured opportunity sources" },
      { id: "starter-lookup", label: "Record lookup", kind: "lookup", description: "Inspects normalized item fields" },
      { id: "starter-calculator", label: "Match scoring", kind: "calculator", description: "Evaluates skill and deadline fit" },
      { id: "starter-memory", label: "Run history", kind: "memory", description: "References prior run context" },
    ];
  }
  return [
    { id: "starter-lookup", label: "Context lookup", kind: "lookup", description: "Reads upstream workflow items" },
    { id: "starter-memory", label: "Workflow state", kind: "memory", description: "Tracks session constraints" },
  ];
}

function sanitizeAgentTools(rawList: JsonValue[]): AgentToolItem[] {
  const result: AgentToolItem[] = [];
  const seenIds = new Set<string>();

  for (let index = 0; index < rawList.length; index += 1) {
    const entry = rawList[index];
    if (!isPlainRecord(entry)) continue;
    const label = typeof entry.label === "string" ? entry.label.trim() : "";
    if (!label) continue;

    const rawKind = typeof entry.kind === "string" ? entry.kind : "custom";
    const kind = VALID_TOOL_KINDS.has(rawKind as AgentToolItem["kind"])
      ? (rawKind as AgentToolItem["kind"])
      : "custom";

    const rawId = typeof entry.id === "string" && entry.id.trim()
      ? entry.id.trim()
      : createDeterministicToolId(label, result, index + 1);
    const id = seenIds.has(rawId) ? `${rawId}-${index + 1}` : rawId;
    seenIds.add(id);

    const description = typeof entry.description === "string" && entry.description.trim()
      ? entry.description.trim()
      : undefined;

    result.push({
      id,
      label,
      kind,
      ...(description ? { description } : {}),
    });
  }

  return result;
}

function serializeAgentTool(tool: AgentToolItem): JsonValue {
  const serialized: { [key: string]: JsonValue } = {
    id: tool.id,
    label: tool.label,
    kind: tool.kind,
  };
  if (tool.description) {
    serialized.description = tool.description;
  }
  return serialized;
}

function createDeterministicToolId(
  label: string,
  existingTools: AgentToolItem[],
  fallbackIndex = 1,
): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || `item-${fallbackIndex}`;
  const baseId = `tool-${slug}`;
  const existingIds = new Set(existingTools.map((tool) => tool.id));
  if (!existingIds.has(baseId)) {
    return baseId;
  }
  let suffix = 2;
  while (existingIds.has(`${baseId}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}-${suffix}`;
}

function orderNodesTopologically(
  nodes: WorkflowNode[],
  connections: Connection[],
): WorkflowNode[] {
  const incoming = new Map(nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<EntityId, EntityId[]>();

  for (const connection of connections) {
    if (!incoming.has(connection.targetNodeId) || !incoming.has(connection.sourceNodeId)) {
      continue;
    }
    incoming.set(connection.targetNodeId, (incoming.get(connection.targetNodeId) ?? 0) + 1);
    const children = outgoing.get(connection.sourceNodeId) ?? [];
    children.push(connection.targetNodeId);
    outgoing.set(connection.sourceNodeId, children);
  }

  const ready = nodes.filter((node) => incoming.get(node.id) === 0);
  const ordered: WorkflowNode[] = [];
  const seen = new Set<EntityId>();

  while (ready.length > 0) {
    const node = ready.shift()!;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    ordered.push(node);

    for (const childId of outgoing.get(node.id) ?? []) {
      const nextCount = (incoming.get(childId) ?? 0) - 1;
      incoming.set(childId, nextCount);
      if (nextCount === 0) {
        const child = nodes.find((candidate) => candidate.id === childId);
        if (child) ready.push(child);
      }
    }
  }

  for (const node of nodes) {
    if (!seen.has(node.id)) {
      ordered.push(node);
    }
  }

  return ordered;
}

function extractEventNodeId(event: RunEvent): EntityId | undefined {
  switch (event.type) {
    case "node.started":
    case "node.completed":
    case "node.failed":
    case "run.failed":
      return event.payload.nodeId;
    case "approval.required":
      return event.payload.approval.nodeId;
    default:
      return undefined;
  }
}

function resolveShortStepLabel(node: WorkflowNode, role: CanvasNodeVisualRole): string {
  if (role === "trigger") return "TRIGGER";
  if (role === "agent") return "AI AGENT";
  switch (node.kind) {
    case "normalize":
      return "NORMALIZE";
    case "eligibility-filter":
      return "FILTER";
    case "rank":
      return "RANK";
    case "prepare-brief":
      return "BRIEF";
    case "source-search":
      return "SOURCE";
    default:
      return "ACTION";
  }
}

function resolveStepLogStatus(
  node: WorkflowNode,
  system: System,
  scopedRun: RunAggregate | undefined,
  sets: {
    startedNodeIds: Set<EntityId>;
    completedNodeIds: Set<EntityId>;
    failedNodeIds: Set<EntityId>;
    approvalNodeIds: Set<EntityId>;
  },
): LiveExecutionStepLog["status"] {
  if (!scopedRun) {
    switch (node.status) {
      case "complete":
        return "complete";
      case "running":
        return "running";
      case "needs-approval":
        return "needs-approval";
      case "failed":
      case "blocked":
        return "failed";
      default:
        return system.status === "paused" ? "paused" : "queued";
    }
  }

  if (sets.failedNodeIds.has(node.id)) return "failed";
  if (sets.approvalNodeIds.has(node.id)) return "needs-approval";
  if (sets.completedNodeIds.has(node.id)) return "complete";
  if (sets.startedNodeIds.has(node.id)) {
    return scopedRun.run.status === "running" ? "running" : "paused";
  }
  if (scopedRun.run.status === "cancelled" || scopedRun.run.status === "interrupted") {
    return "paused";
  }
  return "queued";
}

function sanitizeForLog(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactSecretStrings(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeForLog(entryValue);
      }
    }
    return out;
  }
  return String(value);
}

function redactSecretStrings(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/\bBasic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{10,}\b/g, "[REDACTED]")
    .replace(/\bghp_[A-Za-z0-9_]+/g, "[REDACTED]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]+/g, "[REDACTED]")
    .replace(/([?&](?:api_?key|token|access_token|secret|key|auth|password)=)[^&\s"']+/gi, "$1[REDACTED]");
}

function isPlainRecord(value: unknown): value is Record<string, JsonValue> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
