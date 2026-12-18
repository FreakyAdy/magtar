export type EntityId = string;
export type ISODateTime = string;
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export type SystemStatus = "draft" | "ready" | "running" | "paused" | "failed" | "archived";
export type BuildStatus = "draft" | "building" | "paused" | "ready" | "failed";
export type NodeStatus =
  | "proposed"
  | "building"
  | "ready"
  | "running"
  | "needs-approval"
  | "blocked"
  | "complete"
  | "failed";
export type RunStatus = "queued" | "running" | "waiting" | "completed" | "failed" | "cancelled" | "interrupted";
export type AgentRole = "operator" | "analyst" | "guardian" | "advocate" | "executor";
export type NodeKind = "source-search" | "normalize" | "eligibility-filter" | "rank" | "prepare-brief";
export type PermissionOperation = "read" | "draft" | "write" | "submit" | "spend" | "delete";
export type PermissionState = "requested" | "granted" | "denied" | "revoked";

export interface Agent {
  id: EntityId;
  role: AgentRole;
  name: string;
  purpose: string;
  instructionSummary: string;
}

export interface CanvasPosition {
  x: number;
  y: number;
}

export interface PortDefinition {
  id: string;
  label: string;
  dataType: "text" | "opportunities" | "opportunity-list" | "brief";
}

export interface WorkflowNode {
  id: EntityId;
  kind: NodeKind;
  title: string;
  purpose: string;
  status: NodeStatus;
  agentId?: EntityId;
  config: Record<string, JsonValue>;
  inputs: PortDefinition[];
  outputs: PortDefinition[];
  permissionIds: EntityId[];
  position: CanvasPosition;
  latestArtifactId?: EntityId;
}

export interface NodePatch {
  title?: string;
  purpose?: string;
  config?: WorkflowNode["config"];
  replaceConfig?: boolean;
}

export interface Connection {
  id: EntityId;
  sourceNodeId: EntityId;
  sourcePortId: string;
  targetNodeId: EntityId;
  targetPortId: string;
  label?: string;
}

export interface Workflow {
  id: EntityId;
  name: string;
  status: BuildStatus;
  nodes: WorkflowNode[];
  connections: Connection[];
}

export interface PermissionGrant {
  id: EntityId;
  systemId: EntityId;
  nodeId?: EntityId;
  capabilityId: string;
  resourceScope: string;
  operation: PermissionOperation;
  purpose: string;
  state: PermissionState;
  grantedAt?: ISODateTime;
  expiresAt?: ISODateTime;
}

export interface Approval {
  id: EntityId;
  runId: EntityId;
  systemId: EntityId;
  systemVersion: number;
  nodeId: EntityId;
  actionDigest: string;
  userVisibleSummary: string;
  state: "pending" | "approved" | "denied";
  decidedAt?: ISODateTime;
}

export interface SecretRef {
  id: EntityId;
  provider: string;
  label: string;
}

export interface Schedule {
  id: EntityId;
  systemId: EntityId;
  state: "draft" | "active" | "paused" | "revoked";
  cadence: { kind: "once" | "daily" | "weekly"; timeOfDay?: string; weekdays?: number[] };
  timezone: string;
  runtimeGuarantee: "app-open-only" | "os-managed";
  systemVersionPolicy: { kind: "pinned"; version: number } | { kind: "latest" };
  nextRunAt?: ISODateTime;
  lastRunAt?: ISODateTime;
}

export interface System {
  id: EntityId;
  schemaVersion: 1;
  version: number;
  name: string;
  goal: string;
  status: SystemStatus;
  agents: Agent[];
  workflow: Workflow;
  permissions: PermissionGrant[];
  scheduleId?: EntityId;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface SystemVersion {
  systemId: EntityId;
  version: number;
  savedAt: ISODateTime;
  snapshot: System;
}

export interface SourceReference {
  id: EntityId;
  title: string;
  url?: string;
  sourceKind: "local-fixture" | "external";
  accessedAt: ISODateTime;
}

export interface Artifact {
  id: EntityId;
  runId: EntityId;
  nodeId?: EntityId;
  kind: "opportunity-list" | "research-brief" | "summary";
  title: string;
  summary: string;
  content: JsonValue;
  sources: SourceReference[];
  createdAt: ISODateTime;
}

export interface Run {
  id: EntityId;
  systemId: EntityId;
  systemVersion: number;
  status: RunStatus;
  startedAt: ISODateTime;
  completedAt?: ISODateTime;
  lastSequence: number;
  artifactIds: EntityId[];
}

export interface DomainError {
  code: string;
  message: string;
  retryable: boolean;
  entityId?: EntityId;
}

export interface EventEnvelope<TType extends string, TPayload> {
  eventId: EntityId;
  aggregateId: EntityId;
  sequence: number;
  occurredAt: ISODateTime;
  type: TType;
  payload: TPayload;
}

export interface PlannedComponent {
  id: EntityId;
  kind: NodeKind;
  title: string;
  purpose: string;
}

export type BuildEvent =
  | EventEnvelope<"plan.created", { goal: string; summary: string; components: PlannedComponent[] }>
  | EventEnvelope<"component.proposed", { node: WorkflowNode }>
  | EventEnvelope<"component.created", { node: WorkflowNode }>
  | EventEnvelope<"connection.created", { connection: Connection }>
  | EventEnvelope<"permission.required", { permission: PermissionGrant }>
  | EventEnvelope<"build.paused", { reason: string; entityId?: EntityId }>
  | EventEnvelope<"build.completed", { summary: string; validation: { valid: boolean; errors: DomainError[] } }>
  | EventEnvelope<"build.failed", { error: DomainError; entityId?: EntityId }>;

export interface BuildAggregate {
  id: EntityId;
  systemId: EntityId;
  status: BuildStatus;
  lastSequence: number;
  appliedEventIds: EntityId[];
  system: System;
  plan?: { summary: string; components: PlannedComponent[] };
  error?: DomainError;
}

export type RunEvent =
  | EventEnvelope<"run.started", { systemId: EntityId; systemVersion: number }>
  | EventEnvelope<"node.started", { nodeId: EntityId; attempt: number }>
  | EventEnvelope<"node.completed", { nodeId: EntityId; attempt: number; artifactIds: EntityId[]; summary: string }>
  | EventEnvelope<"node.failed", { nodeId: EntityId; attempt: number; error: DomainError }>
  | EventEnvelope<"approval.required", { approval: Approval }>
  | EventEnvelope<"run.cancelled", { reason: string; completedNodeIds: EntityId[] }>
  | EventEnvelope<"run.interrupted", { reason: string; artifactIds: EntityId[] }>
  | EventEnvelope<"run.failed", { nodeId: EntityId; attempt: number; error: DomainError; artifactIds: EntityId[] }>
  | EventEnvelope<"run.completed", { summary: string; artifactIds: EntityId[] }>;

export interface RunAggregate {
  run: Run;
  system: System;
  events: RunEvent[];
  artifacts: Artifact[];
}

export interface SystemRepository {
  listSystems(): Promise<System[]>;
  getSystem(systemId: EntityId): Promise<System | undefined>;
  saveSystem(system: System): Promise<SystemVersion>;
  listVersions(systemId: EntityId): Promise<SystemVersion[]>;
  loadVersion(systemId: EntityId, version: number): Promise<SystemVersion | undefined>;
}

export interface RunRepository {
  saveRun(run: Run, systemVersion: SystemVersion): Promise<void>;
  appendRunEvent(event: RunEvent): Promise<void>;
  appendRunEmission(event: RunEvent, artifact?: Artifact): Promise<void>;
  saveArtifacts(artifacts: Artifact[]): Promise<void>;
  recoverInFlightRuns(): Promise<void>;
  listRuns(systemId: EntityId): Promise<Run[]>;
  loadRun(runId: EntityId): Promise<RunAggregate | undefined>;
}

export interface SecretStore {
  get(ref: SecretRef): Promise<string | undefined>;
  set(ref: SecretRef, value: string): Promise<void>;
  delete(ref: SecretRef): Promise<void>;
}
