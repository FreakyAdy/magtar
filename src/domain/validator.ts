import type { DomainError, NodeKind, System, WorkflowNode } from "./contracts";

export interface ValidationResult {
  valid: boolean;
  errors: DomainError[];
}

export function validateSystem(system: System): ValidationResult {
  const errors: DomainError[] = [];
  const add = (code: string, message: string, entityId?: string) => errors.push({ code, message, retryable: false, entityId });

  if (!system.id.trim()) add("SYSTEM_ID_REQUIRED", "The system needs a stable identifier.");
  if (system.schemaVersion !== 1) add("SCHEMA_VERSION_UNSUPPORTED", "This system version needs a migration before it can run.", system.id);
  if (!Number.isInteger(system.version) || system.version < 1) add("SYSTEM_VERSION_INVALID", "The saved system version must be a positive integer.", system.id);
  if (!system.name.trim()) add("SYSTEM_NAME_REQUIRED", "Give the system a name before it can run.", system.id);
  if (!system.goal.trim()) add("SYSTEM_GOAL_REQUIRED", "Describe the outcome this system should produce.", system.id);
  if (system.workflow.nodes.length < 3) add("WORKFLOW_TOO_SMALL", "A runnable system needs at least three workflow steps.", system.workflow.id);

  const agents = new Map<string, boolean>();
  for (const agent of system.agents) {
    if (agents.has(agent.id)) add("DUPLICATE_AGENT_ID", "Agent identifiers must be unique.", agent.id);
    agents.set(agent.id, true);
  }

  const nodes = new Map<string, WorkflowNode>();
  for (const node of system.workflow.nodes) {
    if (nodes.has(node.id)) add("DUPLICATE_NODE_ID", "Node identifiers must be unique.", node.id);
    nodes.set(node.id, node);
    if (!node.title.trim()) add("NODE_TITLE_REQUIRED", "Every workflow step needs a title.", node.id);
    if (!node.purpose.trim()) add("NODE_PURPOSE_REQUIRED", "Explain why this workflow step exists.", node.id);
    if (!isNodeKind(node.kind)) add("NODE_KIND_UNSUPPORTED", `The node type “${node.kind}” is not supported.`, node.id);
    if (node.agentId && !agents.has(node.agentId) && !system.agents.some((agent) => agent.id === node.agentId)) {
      add("NODE_AGENT_MISSING", "This step refers to an agent that is not part of the system.", node.id);
    }
    validateNodeConfig(node, add);
  }

  const permissions = new Set<string>();
  for (const permission of system.permissions) {
    if (permissions.has(permission.id)) add("DUPLICATE_PERMISSION_ID", "Permission identifiers must be unique.", permission.id);
    permissions.add(permission.id);
    if (permission.nodeId && !nodes.has(permission.nodeId)) {
      add("PERMISSION_NODE_MISSING", "A permission refers to a workflow step that no longer exists.", permission.id);
    }
  }
  for (const node of nodes.values()) {
    for (const permissionId of node.permissionIds) {
      if (!permissions.has(permissionId)) add("NODE_PERMISSION_MISSING", "A workflow step refers to an unknown permission.", node.id);
    }
  }

  const connectionIds = new Set<string>();
  const outgoing = new Map<string, string[]>();
  const incomingCount = new Map<string, number>();
  for (const connection of system.workflow.connections) {
    if (connectionIds.has(connection.id)) add("DUPLICATE_CONNECTION_ID", "Connection identifiers must be unique.", connection.id);
    connectionIds.add(connection.id);
    const source = nodes.get(connection.sourceNodeId);
    const target = nodes.get(connection.targetNodeId);
    if (!source || !target) {
      add("CONNECTION_NODE_MISSING", "A connection must point to two existing workflow steps.", connection.id);
      continue;
    }
    if (source.id === target.id) add("CONNECTION_SELF_LOOP", "A workflow step cannot connect directly to itself.", connection.id);
    if (!source.outputs.some((port) => port.id === connection.sourcePortId)) {
      add("CONNECTION_OUTPUT_MISSING", "The connection source port does not exist.", connection.id);
    }
    if (!target.inputs.some((port) => port.id === connection.targetPortId)) {
      add("CONNECTION_INPUT_MISSING", "The connection target port does not exist.", connection.id);
    }
    const children = outgoing.get(source.id) ?? [];
    children.push(target.id);
    outgoing.set(source.id, children);
    incomingCount.set(target.id, (incomingCount.get(target.id) ?? 0) + 1);
  }

  if (system.workflow.connections.length < system.workflow.nodes.length - 1) {
    add("WORKFLOW_DISCONNECTED", "Connect the workflow steps before running the system.", system.workflow.id);
  }
  validateAcyclicAndConnected([...nodes.keys()], outgoing, incomingCount, add, system.workflow.id);

  return { valid: errors.length === 0, errors };
}

const ALLOWED_SEARCH_SOURCES = new Set([
  "local-opportunity-fixtures",
  "live-web-sources",
  "ai-research",
  "arxiv",
  "github",
  "remote-jobs",
  "url",
]);

const ALLOWED_BRIEF_FORMATS = new Set(["markdown", "table", "json"]);

function validateNodeConfig(
  node: WorkflowNode,
  add: (code: string, message: string, entityId?: string) => void,
): void {
  const config = node.config;
  switch (node.kind) {
    case "source-search":
      if (typeof config.query !== "string" || !config.query.trim()) {
        add("SEARCH_QUERY_REQUIRED", "Describe which sources or topics to collect.", node.id);
      }
      if (typeof config.source !== "string" || !ALLOWED_SEARCH_SOURCES.has(config.source)) {
        add("SOURCE_NOT_ALLOWED", "Choose a supported source provider for this search step.", node.id);
      }
      break;
    case "normalize":
      if (
        config.dedupeBy !== undefined
        && (typeof config.dedupeBy !== "string" || !config.dedupeBy.trim())
      ) {
        add("NORMALIZE_CONFIG_INVALID", "Specify a valid deduplication field such as id, url, or title.", node.id);
      }
      break;
    case "eligibility-filter":
      if (
        config.minimumDeadlineDays !== undefined
        && (typeof config.minimumDeadlineDays !== "number" || Number.isNaN(config.minimumDeadlineDays) || config.minimumDeadlineDays < 0)
      ) {
        add("FILTER_DEADLINE_INVALID", "Set a non-negative minimum deadline window.", node.id);
      }
      if (config.acceptedLocations !== undefined && !Array.isArray(config.acceptedLocations)) {
        add("FILTER_LOCATION_REQUIRED", "Choose at least one accepted location.", node.id);
      }
      break;
    case "rank":
      if (
        config.limit !== undefined
        && (typeof config.limit !== "number" || Number.isNaN(config.limit) || config.limit < 1)
      ) {
        add("RANK_LIMIT_INVALID", "Set a positive maximum number of matches.", node.id);
      }
      break;
    case "prepare-brief":
      if (
        config.format !== undefined
        && (typeof config.format !== "string" || !ALLOWED_BRIEF_FORMATS.has(config.format))
      ) {
        add("BRIEF_FORMAT_UNSUPPORTED", "Prepare-brief supports markdown, table, or json output formats.", node.id);
      }
      break;
  }
}

function validateAcyclicAndConnected(
  ids: string[],
  outgoing: Map<string, string[]>,
  incomingCount: Map<string, number>,
  add: (code: string, message: string, entityId?: string) => void,
  workflowId: string,
): void {
  if (ids.length === 0) return;
  const roots = ids.filter((id) => (incomingCount.get(id) ?? 0) === 0);
  if (roots.length === 0) {
    add("WORKFLOW_CYCLE", "The workflow needs a start step and cannot contain a cycle.", workflowId);
    return;
  }

  const reachable = new Set<string>();
  const queue = [...roots];
  while (queue.length) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    queue.push(...(outgoing.get(id) ?? []));
  }
  for (const id of ids) {
    if (!reachable.has(id)) add("WORKFLOW_ORPHAN_NODE", "Every workflow step must connect to a start step.", id);
  }

  const indegree = new Map(ids.map((id) => [id, incomingCount.get(id) ?? 0]));
  const topo = ids.filter((id) => indegree.get(id) === 0);
  let visited = 0;
  while (topo.length) {
    const id = topo.shift()!;
    visited += 1;
    for (const child of outgoing.get(id) ?? []) {
      const count = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, count);
      if (count === 0) topo.push(child);
    }
  }
  if (visited !== ids.length) add("WORKFLOW_CYCLE", "The workflow contains a connection loop.", workflowId);
}

function isNodeKind(value: string): value is NodeKind {
  return ["source-search", "normalize", "eligibility-filter", "rank", "prepare-brief"].includes(value);
}
