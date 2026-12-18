import type {
  Agent,
  BuildAggregate,
  BuildEvent,
  Connection,
  DomainError,
  EntityId,
  NodePatch,
  PlannedComponent,
  System,
  Workflow,
  WorkflowNode,
} from "./contracts";
import { createEntityId, currentTimestamp } from "./ids";
import { validateSystem } from "./validator";

export class DomainEventError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "DomainEventError";
    this.code = code;
  }
}

export function reduceBuildEvent(aggregate: BuildAggregate, event: BuildEvent): BuildAggregate {
  if (event.aggregateId !== aggregate.id) {
    throw new DomainEventError("BUILD_ID_MISMATCH", "The build event belongs to a different build.");
  }
  if (aggregate.appliedEventIds.includes(event.eventId)) return aggregate;
  if (event.sequence !== aggregate.lastSequence + 1) {
    throw new DomainEventError(
      event.sequence <= aggregate.lastSequence ? "BUILD_EVENT_REPLAY" : "BUILD_EVENT_GAP",
      event.sequence <= aggregate.lastSequence
        ? "An old build event arrived with a new event ID."
        : `Expected build event ${aggregate.lastSequence + 1}, received ${event.sequence}.`,
    );
  }
  if (["ready", "failed"].includes(aggregate.status)) {
    throw new DomainEventError("BUILD_ALREADY_TERMINAL", "A completed or failed build cannot accept new events.");
  }

  let next: BuildAggregate = {
    ...aggregate,
    lastSequence: event.sequence,
    appliedEventIds: [...aggregate.appliedEventIds, event.eventId],
  };

  switch (event.type) {
    case "plan.created":
      next = {
        ...next,
        status: "building",
        plan: { summary: event.payload.summary, components: event.payload.components },
        system: { ...next.system, goal: event.payload.goal, status: "draft", updatedAt: event.occurredAt },
      };
      break;
    case "component.proposed":
      next = {
        ...next,
        status: "building",
        plan: next.plan ? { ...next.plan, components: upsertPlannedComponent(next.plan.components, event.payload.node) } : undefined,
        system: upsertNode(next.system, { ...event.payload.node, status: "proposed" }),
      };
      break;
    case "component.created":
      next = {
        ...next,
        status: "building",
        plan: next.plan ? { ...next.plan, components: upsertPlannedComponent(next.plan.components, event.payload.node) } : undefined,
        system: upsertNode(next.system, { ...event.payload.node, status: "building" }),
      };
      break;
    case "connection.created":
      assertConnection(next.system, event.payload.connection);
      next = {
        ...next,
        status: "building",
        system: {
          ...next.system,
          workflow: {
            ...next.system.workflow,
            status: "building",
            connections: upsertConnection(next.system.workflow.connections, event.payload.connection),
          },
          updatedAt: event.occurredAt,
        },
      };
      break;
    case "permission.required": {
      const permission = event.payload.permission;
      next = {
        ...next,
        status: "building",
        system: {
          ...next.system,
          permissions: upsertById(next.system.permissions, permission),
          workflow: {
            ...next.system.workflow,
            nodes: next.system.workflow.nodes.map((node) =>
              node.id === permission.nodeId ? { ...node, status: "needs-approval" } : node,
            ),
          },
          updatedAt: event.occurredAt,
        },
      };
      break;
    }
    case "build.paused":
      next = {
        ...next,
        status: "paused",
        system: { ...next.system, status: "paused", updatedAt: event.occurredAt },
      };
      break;
    case "build.completed": {
      if (!event.payload.validation.valid) {
        throw new DomainEventError("BUILD_VALIDATION_FAILED", event.payload.validation.errors[0]?.message ?? "The generated workflow did not validate.");
      }
      const result = validateSystem(next.system);
      if (!result.valid) {
        throw new DomainEventError("BUILD_VALIDATION_FAILED", result.errors[0]?.message ?? "The generated workflow did not validate.");
      }
      next = {
        ...next,
        status: "ready",
        system: {
          ...next.system,
          status: "ready",
          workflow: {
            ...next.system.workflow,
            status: "ready",
            nodes: next.system.workflow.nodes.map((node) => ({
              ...node,
              status: node.status === "needs-approval" ? "needs-approval" : "ready",
            })),
          },
          updatedAt: event.occurredAt,
        },
      };
      break;
    }
    case "build.failed":
      next = {
        ...next,
        status: "failed",
        error: event.payload.error,
        system: { ...next.system, status: "failed", updatedAt: event.occurredAt },
      };
      break;
    default:
      return assertNever(event);
  }
  return next;
}

function upsertNode(system: System, node: WorkflowNode): System {
  const current = system.workflow.nodes.find((existing) => existing.id === node.id);
  if (current && current.kind !== node.kind) {
    throw new DomainEventError("NODE_ID_REUSED", "A node ID cannot be reused for a different node type.");
  }
  const nodes = current
    ? system.workflow.nodes.map((existing) => (existing.id === node.id ? { ...existing, ...node } : existing))
    : [...system.workflow.nodes, node];
  return {
    ...system,
    status: "draft",
    workflow: { ...system.workflow, status: "building", nodes },
    updatedAt: system.updatedAt,
  };
}

function upsertPlannedComponent(
  components: PlannedComponent[],
  node: WorkflowNode,
): NonNullable<BuildAggregate["plan"]>["components"] {
  const component = { id: node.id, kind: node.kind, title: node.title, purpose: node.purpose };
  return components.some((item) => item.id === node.id)
    ? components.map((item) => item.id === node.id ? component : item)
    : [...components, component];
}

function assertConnection(system: System, connection: Connection): void {
  const source = system.workflow.nodes.find((node) => node.id === connection.sourceNodeId);
  const target = system.workflow.nodes.find((node) => node.id === connection.targetNodeId);
  if (!source || !target) throw new DomainEventError("CONNECTION_NODE_MISSING", "A build event referenced a node that has not been created.");
  if (!source.outputs.some((port) => port.id === connection.sourcePortId)) {
    throw new DomainEventError("CONNECTION_OUTPUT_MISSING", "A build event referenced an unknown source port.");
  }
  if (!target.inputs.some((port) => port.id === connection.targetPortId)) {
    throw new DomainEventError("CONNECTION_INPUT_MISSING", "A build event referenced an unknown target port.");
  }
}

function upsertConnection(connections: Connection[], connection: Connection): Connection[] {
  const current = connections.find((existing) => existing.id === connection.id);
  if (current && (current.sourceNodeId !== connection.sourceNodeId || current.targetNodeId !== connection.targetNodeId)) {
    throw new DomainEventError("CONNECTION_ID_REUSED", "A connection ID cannot be reused for different endpoints.");
  }
  return current
    ? connections.map((existing) => (existing.id === connection.id ? connection : existing))
    : [...connections, connection];
}

function upsertById<T extends { id: EntityId }>(items: T[], item: T): T[] {
  return items.some((existing) => existing.id === item.id)
    ? items.map((existing) => (existing.id === item.id ? item : existing))
    : [...items, item];
}

export type { NodePatch } from "./contracts";

function withDraftWorkflow(
  system: System,
  workflowPatch: Partial<Pick<Workflow, "nodes" | "connections">>,
  systemPatch: Partial<Pick<System, "permissions" | "agents">> = {},
): System {
  return {
    ...system,
    ...systemPatch,
    status: "draft",
    workflow: {
      ...system.workflow,
      ...workflowPatch,
      status: "draft",
    },
    updatedAt: currentTimestamp(),
  };
}

export function addSystemNode(
  system: System,
  node: WorkflowNode,
  connectFromNodeId?: EntityId,
): System {
  if (system.workflow.nodes.some((existing) => existing.id === node.id)) {
    throw new DomainEventError("DUPLICATE_NODE_ID", "A workflow step with this identifier already exists.");
  }

  let connections = system.workflow.connections;
  if (connectFromNodeId !== undefined) {
    const sourceNode = system.workflow.nodes.find((existing) => existing.id === connectFromNodeId);
    if (!sourceNode) {
      throw new DomainEventError("CONNECTION_NODE_MISSING", "The source workflow step does not exist.");
    }
    const sourcePort = sourceNode.outputs[0];
    const targetPort = node.inputs[0];
    if (sourcePort && targetPort) {
      connections = [
        ...connections,
        {
          id: createEntityId("connection"),
          sourceNodeId: sourceNode.id,
          sourcePortId: sourcePort.id,
          targetNodeId: node.id,
          targetPortId: targetPort.id,
        },
      ];
    }
  }

  return withDraftWorkflow(system, {
    nodes: [...system.workflow.nodes, node],
    connections,
  });
}

export function removeSystemNode(system: System, nodeId: EntityId): System {
  if (!system.workflow.nodes.some((existing) => existing.id === nodeId)) {
    throw new DomainEventError("NODE_NOT_FOUND", "The selected workflow step no longer exists.");
  }

  const nodes = system.workflow.nodes.filter((existing) => existing.id !== nodeId);
  const connections = system.workflow.connections.filter(
    (connection) => connection.sourceNodeId !== nodeId && connection.targetNodeId !== nodeId,
  );
  const permissions = system.permissions.filter((permission) => permission.nodeId !== nodeId);

  return withDraftWorkflow(system, { nodes, connections }, { permissions });
}

export function connectSystemNodes(system: System, connection: Connection): System {
  if (connection.sourceNodeId === connection.targetNodeId) {
    return system;
  }
  assertConnection(system, connection);

  const duplicate = system.workflow.connections.some(
    (existing) =>
      existing.id === connection.id
      || (
        existing.sourceNodeId === connection.sourceNodeId
        && existing.sourcePortId === connection.sourcePortId
        && existing.targetNodeId === connection.targetNodeId
        && existing.targetPortId === connection.targetPortId
      ),
  );
  if (duplicate) {
    return system;
  }

  return withDraftWorkflow(system, {
    connections: [...system.workflow.connections, connection],
  });
}

export function disconnectSystemNodes(system: System, connectionId: EntityId): System {
  const connections = system.workflow.connections.filter((connection) => connection.id !== connectionId);
  if (connections.length === system.workflow.connections.length) {
    return system;
  }
  return withDraftWorkflow(system, { connections });
}

export function updateSystemAgents(system: System, agents: Agent[]): System {
  return withDraftWorkflow(system, {}, { agents: [...agents] });
}

export function patchSystemNode(system: System, nodeId: EntityId, patch: NodePatch): System {
  let changed = false;
  const { replaceConfig, ...nodeFields } = patch;
  const nodes = system.workflow.nodes.map((node) => {
    if (node.id !== nodeId) return node;
    changed = true;
    return {
      ...node,
      ...nodeFields,
      id: node.id,
      config: patch.config
        ? (replaceConfig ? { ...patch.config } : { ...node.config, ...patch.config })
        : node.config,
    };
  });
  if (!changed) throw new DomainEventError("NODE_NOT_FOUND", "The selected workflow step no longer exists.");
  return withDraftWorkflow(system, { nodes });
}

export function moveSystemNode(system: System, nodeId: EntityId, position: WorkflowNode["position"]): System {
  const nodeExists = system.workflow.nodes.some((node) => node.id === nodeId);
  if (!nodeExists) throw new DomainEventError("NODE_NOT_FOUND", "The selected workflow step no longer exists.");
  return withDraftWorkflow(system, {
    nodes: system.workflow.nodes.map((node) => (node.id === nodeId ? { ...node, position } : node)),
  });
}

function assertNever(value: never): never {
  throw new DomainEventError("BUILD_EVENT_UNKNOWN", `Unsupported build event ${(value as { type?: string }).type ?? "unknown"}.`);
}

export function buildError(code: string, message: string, entityId?: string): DomainError {
  return { code, message, retryable: false, entityId };
}
