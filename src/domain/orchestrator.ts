import type {
  Approval,
  Artifact,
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
import { isOpportunityFixtureGoal } from "./planner";
import { validateSystem } from "./validator";

export interface MockRunEmission {
  event: RunEvent;
  artifact?: Artifact;
}

export interface MockRunOptions {
  runId?: EntityId;
  idFactory?: IdFactory;
  now?: () => ISODateTime;
  intervalMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  failAtNodeId?: EntityId;
  signal?: AbortSignal;
  approvedActionDigests?: string[];
  deniedActionDigests?: string[];
}

const consequentialOperations = new Set<PermissionOperation>(["write", "submit", "spend", "delete"]);

export class WorkflowValidationError extends Error {
  readonly errors: ReturnType<typeof validateSystem>["errors"];

  constructor(errors: ReturnType<typeof validateSystem>["errors"]) {
    super(`Workflow validation failed: ${errors.map((error) => error.message).join(" ")}`);
    this.name = "WorkflowValidationError";
    this.errors = errors;
  }
}

export class UnsupportedFixtureScopeError extends Error {
  constructor() {
    super("The test runner only supports internship, hackathon, and fellowship opportunity discovery with bundled sample data.");
    this.name = "UnsupportedFixtureScopeError";
  }
}

interface OpportunityFixture {
  id: string;
  title: string;
  type: "internship" | "hackathon" | "fellowship";
  location: string;
  deadlineDays: number;
  skills: string[];
  domains: string[];
  sourceLabel: string;
}

const opportunityFixtures: OpportunityFixture[] = [
  {
    id: "fixture-northstar-ai-internship",
    title: "Northstar Applied AI Internship",
    type: "internship",
    location: "Remote",
    deadlineDays: 28,
    skills: ["typescript", "python", "research"],
    domains: ["software engineering", "artificial intelligence", "research"],
    sourceLabel: "Local fixture: Northstar sample listing",
  },
  {
    id: "fixture-bengaluru-civic-hackathon",
    title: "Bengaluru Civic Technology Hackathon",
    type: "hackathon",
    location: "Bengaluru",
    deadlineDays: 10,
    skills: ["react", "design", "civic technology"],
    domains: ["civic technology", "software engineering"],
    sourceLabel: "Local fixture: Bengaluru sample listing",
  },
  {
    id: "fixture-open-data-fellowship",
    title: "Open Data Research Fellowship",
    type: "fellowship",
    location: "India",
    deadlineDays: 38,
    skills: ["python", "research", "data"],
    domains: ["research", "data"],
    sourceLabel: "Local fixture: Open Data sample listing",
  },
  {
    id: "fixture-bengaluru-software-internship",
    title: "Bengaluru Software Engineering Internship",
    type: "internship",
    location: "Bengaluru",
    deadlineDays: 35,
    skills: ["python", "react", "typescript"],
    domains: ["software engineering"],
    sourceLabel: "Local fixture: Bengaluru sample listing",
  },
  {
    id: "fixture-pixel-foundry-internship",
    title: "Pixel Foundry Product Design Internship",
    type: "internship",
    location: "Remote",
    deadlineDays: 45,
    skills: ["react", "typescript", "design"],
    domains: ["product design"],
    sourceLabel: "Local fixture: Pixel Foundry sample listing",
  },
];

export async function* runMockWorkflow(
  system: System,
  options: MockRunOptions = {},
): AsyncGenerator<MockRunEmission, void, void> {
  if (!isOpportunityFixtureGoal(system.goal)) throw new UnsupportedFixtureScopeError();
  const validation = validateSystem(system);
  if (!validation.valid) throw new WorkflowValidationError(validation.errors);

  const idFactory = options.idFactory ?? createEntityId;
  const now = options.now ?? currentTimestamp;
  const runId = options.runId ?? idFactory("run");
  const events = eventFactory(runId, now, idFactory);
  const artifacts: Artifact[] = [];
  const outputs = new Map<EntityId, JsonValue>();
  const orderedNodes = topologicalNodes(system.workflow.nodes, system.workflow.connections);
  let completedNodeIds: EntityId[] = [];
  const allSources = [fixtureSource(now())];

  yield {
    event: events("run.started", { systemId: system.id, systemVersion: system.version }),
  };

  for (const [index, node] of orderedNodes.entries()) {
    if (options.signal?.aborted) {
      yield { event: events("run.cancelled", { reason: "Cancelled by the user.", completedNodeIds }) };
      return;
    }

    const attempt = 1;
    yield { event: events("node.started", { nodeId: node.id, attempt }) };

    const nodePermissions = node.permissionIds
      .map((permissionId) => system.permissions.find((permission) => permission.id === permissionId))
      .filter((permission): permission is PermissionGrant => Boolean(permission));

    const blocked = nodePermissions.find((permission) => permission.state !== "granted" && permission.state !== "requested");
    if (blocked) {
      const error = {
        code: "PERMISSION_NOT_GRANTED",
        message: `Access for ${blocked.resourceScope} was ${blocked.state}. Review the permission before running this step.`,
        retryable: false,
        entityId: node.id,
      };
      yield { event: events("node.failed", { nodeId: node.id, attempt, error }) };
      yield {
        event: events("run.failed", { nodeId: node.id, attempt, error, artifactIds: artifacts.map((artifact) => artifact.id) }),
      };
      return;
    }

    for (const permission of nodePermissions) {
      const needsApproval = permission.state === "requested" || consequentialOperations.has(permission.operation);
      if (!needsApproval) continue;

      const actionDigest = buildActionDigest(system, node.id, permission);
      if (options.deniedActionDigests?.includes(actionDigest)) {
        const error = {
          code: "PERMISSION_DENIED",
          message: `User denied permission for ${permission.operation} access to ${permission.resourceScope}.`,
          retryable: false,
          entityId: node.id,
        };
        yield { event: events("node.failed", { nodeId: node.id, attempt, error }) };
        yield {
          event: events("run.failed", { nodeId: node.id, attempt, error, artifactIds: artifacts.map((artifact) => artifact.id) }),
        };
        return;
      }

      if (options.approvedActionDigests?.includes(actionDigest)) {
        continue;
      }

      const approval = createApproval(system, runId, node.id, permission, idFactory);
      yield { event: events("approval.required", { approval }) };
      return;
    }

    if ((options.intervalMs ?? 0) > 0) await (options.sleep ?? defaultSleep)(options.intervalMs!);

    if (options.signal?.aborted) {
      yield { event: events("run.cancelled", { reason: "Cancelled by the user.", completedNodeIds }) };
      return;
    }

    if (options.failAtNodeId === node.id) {
      const error = {
        code: "MOCK_NODE_FAILURE",
        message: `${node.title} could not complete the deterministic mock step. Retry this step or edit its configuration.`,
        retryable: true,
        entityId: node.id,
      };
      yield { event: events("node.failed", { nodeId: node.id, attempt, error }) };
      yield {
        event: events("run.failed", { nodeId: node.id, attempt, error, artifactIds: artifacts.map((artifact) => artifact.id) }),
      };
      return;
    }

    const input = readNodeInput(system, node, outputs);
    const value = executeFixtureNode(node, input);
    outputs.set(node.id, value);
    const artifact = createNodeArtifact(node, runId, value, allSources, now(), idFactory);
    artifacts.push(artifact);
    completedNodeIds = [...completedNodeIds, node.id];

    yield {
      event: events("node.completed", {
        nodeId: node.id,
        attempt,
        artifactIds: [artifact.id],
        summary: summarizeOutput(node, value),
      }),
      artifact,
    };
    if ((options.intervalMs ?? 0) > 0 && index < orderedNodes.length - 1) {
      await (options.sleep ?? defaultSleep)(options.intervalMs!);
    }
  }

  const finalArtifact = artifacts[artifacts.length - 1];
  yield {
    event: events("run.completed", {
      summary: finalArtifact?.summary ?? "The mock workflow completed without a result.",
      artifactIds: artifacts.map((artifact) => artifact.id),
    }),
  };
}

function buildActionDigest(
  system: System,
  nodeId: EntityId,
  permission: Pick<PermissionGrant, "id" | "operation" | "resourceScope">,
): string {
  return `${system.id}:${system.version}:${nodeId}:${permission.id}:${permission.operation}:${permission.resourceScope}`;
}

function createApproval(
  system: System,
  runId: EntityId,
  nodeId: EntityId,
  permission: Pick<PermissionGrant, "id" | "operation" | "resourceScope">,
  idFactory: IdFactory,
): Approval {
  return {
    id: idFactory("approval"),
    runId,
    systemId: system.id,
    systemVersion: system.version,
    nodeId,
    actionDigest: buildActionDigest(system, nodeId, permission),
    userVisibleSummary: `Review ${permission.operation} access to ${permission.resourceScope} for this step. Approval applies to this run only.`,
    state: "pending",
  };
}

function eventFactory(runId: EntityId, now: () => ISODateTime, idFactory: IdFactory) {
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

function topologicalNodes(nodes: WorkflowNode[], connections: System["workflow"]["connections"]): WorkflowNode[] {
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

function readNodeInput(system: System, node: WorkflowNode, outputs: Map<EntityId, JsonValue>): JsonValue {
  const parent = system.workflow.connections.find((connection) => connection.targetNodeId === node.id);
  return parent ? outputs.get(parent.sourceNodeId) ?? [] : [];
}

function executeFixtureNode(node: WorkflowNode, input: JsonValue): JsonValue {
  switch (node.kind) {
    case "source-search":
      return opportunityFixtures as unknown as JsonValue;
    case "normalize": {
      const rows = asOpportunities(input);
      const seen = new Set<string>();
      return rows.filter((row) => {
        if (seen.has(row.id)) return false;
        seen.add(row.id);
        return true;
      }) as unknown as JsonValue;
    }
    case "eligibility-filter": {
      const rows = asOpportunities(input);
      const config = node.config;
      const minimum = typeof config.minimumDeadlineDays === "number" ? config.minimumDeadlineDays : 14;
      const locations = Array.isArray(config.acceptedLocations) ? config.acceptedLocations.map(String) : ["Remote", "Bengaluru", "India"];
      const interests = Array.isArray(config.interests) ? config.interests.map(String).map((interest) => interest.toLowerCase()) : [];
      const types = Array.isArray(config.types) ? config.types.map(String) : [];
      const domains = Array.isArray(config.domains) ? config.domains.map(String).map((domain) => domain.toLowerCase()) : [];
      return rows.filter((row) =>
        row.deadlineDays >= minimum
        && locations.includes(row.location)
        && (!interests.length || row.skills.some((skill) => interests.includes(skill.toLowerCase())))
        && (!types.length || types.includes(row.type))
        && (!domains.length || row.domains.some((domain) => domains.includes(domain.toLowerCase())))
      ) as unknown as JsonValue;
    }
    case "rank": {
      const rows = asOpportunities(input);
      const interests = systemInterests(node);
      const ranked = rows.map((row) => ({
        ...row,
        skillMatch: row.skills.filter((skill) => interests.has(skill.toLowerCase())).length,
      }));
      ranked.sort((a, b) => b.skillMatch - a.skillMatch || a.deadlineDays - b.deadlineDays || a.id.localeCompare(b.id));
      const limit = typeof node.config.limit === "number" ? node.config.limit : 10;
      return ranked.slice(0, limit) as unknown as JsonValue;
    }
    case "prepare-brief": {
      const rows = asOpportunities(input);
      const lines = rows.map((row) => `- **${row.title}** — ${row.location}; closes in ${row.deadlineDays} days. ${row.sourceLabel}`);
      return {
        markdown: ["# Opportunity review", "", ...lines].join("\n"),
        matches: rows,
        fixtureOnly: true,
      } as unknown as JsonValue;
    }
  }
}

function systemInterests(node: WorkflowNode): Set<string> {
  const priorities = Array.isArray(node.config.prioritize) ? node.config.prioritize.map(String) : [];
  return new Set((priorities.length ? priorities : ["typescript", "react", "design", "research"]).map((skill) => skill.toLowerCase()));
}

function asOpportunities(value: JsonValue): OpportunityFixture[] {
  return Array.isArray(value) ? (value as unknown as OpportunityFixture[]) : [];
}

function createNodeArtifact(
  node: WorkflowNode,
  runId: EntityId,
  content: JsonValue,
  sources: SourceReference[],
  createdAt: ISODateTime,
  idFactory: IdFactory,
): Artifact {
  const rows = node.kind === "prepare-brief" && !Array.isArray(content)
    ? ((content as { matches?: JsonValue }).matches as unknown as OpportunityFixture[] | undefined) ?? []
    : asOpportunities(content);
  const isBrief = node.kind === "prepare-brief";
  return {
    id: idFactory("artifact"),
    runId,
    nodeId: node.id,
    kind: isBrief ? "research-brief" : node.kind === "source-search" || node.kind === "normalize" || node.kind === "eligibility-filter" || node.kind === "rank" ? "opportunity-list" : "summary",
    title: isBrief ? "Opportunity review brief" : `${node.title} output`,
    summary: isBrief
      ? `${rows.length} opportunity matches found in the local fixtures.`
      : `${rows.length} opportunity records processed from local fixtures.`,
    content,
    sources,
    createdAt,
  };
}

function summarizeOutput(node: WorkflowNode, value: JsonValue): string {
  if (node.kind === "prepare-brief") {
    const matches = (value as { matches?: JsonValue[] }).matches ?? [];
    return `Prepared a review brief with ${matches.length} local fixture matches.`;
  }
  return `${asOpportunities(value).length} local fixture opportunity records ready.`;
}

function fixtureSource(accessedAt: ISODateTime): SourceReference {
  return {
    id: "source-local-opportunity-fixture",
    title: "Magtar sample opportunity dataset",
    sourceKind: "local-fixture",
    accessedAt,
  };
}

async function defaultSleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}
