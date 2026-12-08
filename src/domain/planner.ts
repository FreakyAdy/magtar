import type {
  Agent,
  BuildAggregate,
  BuildEvent,
  BuildStatus,
  EntityId,
  ISODateTime,
  NodeKind,
  PermissionGrant,
  PortDefinition,
  System,
  WorkflowNode,
} from "./contracts";
import { createEntityId, currentTimestamp, type IdFactory } from "./ids";

const agentSeeds: Array<Pick<Agent, "role" | "name" | "purpose" | "instructionSummary">> = [
  {
    role: "operator",
    name: "Operator",
    purpose: "Explains construction and keeps the user in control.",
    instructionSummary: "Use clear language, report uncertainty, and ask before consequential actions.",
  },
  {
    role: "analyst",
    name: "Analyst",
    purpose: "Checks structure, constraints, and dependencies.",
    instructionSummary: "Validate node configuration and connection integrity.",
  },
  {
    role: "guardian",
    name: "Guardian",
    purpose: "Checks access, privacy, and user impact.",
    instructionSummary: "Keep access read-only and scoped; never grant permissions automatically.",
  },
  {
    role: "advocate",
    name: "Advocate",
    purpose: "Checks that the system matches the user's goal.",
    instructionSummary: "Keep the workflow focused on the stated opportunity-discovery goal.",
  },
  {
    role: "executor",
    name: "Workflow executor",
    purpose: "Runs deterministic local workflow steps.",
    instructionSummary: "Use only the bundled local opportunity fixtures in this build.",
  },
];

export interface CreateDraftOptions {
  idFactory?: IdFactory;
  now?: () => ISODateTime;
}

export function createDemoSystem(goal: string, options: CreateDraftOptions = {}): System {
  const idFactory = options.idFactory ?? createEntityId;
  const now = options.now ?? currentTimestamp;
  const timestamp = now();
  const normalizedGoal = goal.trim();
  const agents = agentSeeds.map((agent) => ({ ...agent, id: idFactory("agent") }));

  return {
    id: idFactory("system"),
    schemaVersion: 1,
    version: 1,
    name: deriveSystemName(normalizedGoal),
    goal: normalizedGoal,
    status: "draft",
    agents,
    workflow: {
      id: idFactory("workflow"),
      name: normalizedGoal ? "Workflow" : "New workflow",
      status: "draft",
      nodes: [],
      connections: [],
    },
    permissions: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function isOpportunityFixtureGoal(goal: string): boolean {
  return /\b(?:internships?|hackathons?|fellowships?|opportunit(?:y|ies))\b/i.test(goal);
}

export function deriveSystemName(goal: string): string {
  const concise = goal.replace(/[.!?].*$/, "").trim();
  return concise.length > 42 ? `${concise.slice(0, 39).trimEnd()}…` : concise || "New system";
}

export interface OpportunityFixtureConstraints {
  acceptedLocations: string[];
  minimumDeadlineDays: number;
  skills: string[];
  types: Array<"internship" | "hackathon" | "fellowship">;
  domains: string[];
}

export function deriveOpportunityFixtureConstraints(goal: string): OpportunityFixtureConstraints {
  const acceptedLocations: string[] = [];
  if (/\bremote\b/i.test(goal)) acceptedLocations.push("Remote");
  if (/\b(?:bengaluru|bangalore)\b/i.test(goal)) acceptedLocations.push("Bengaluru");
  else if (/\bindia\b/i.test(goal)) acceptedLocations.push("India");
  if (!acceptedLocations.length) acceptedLocations.push("Remote", "Bengaluru", "India");

  const numberWords: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
    seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  };
  const deadlineMatch = goal.match(/\b(?:at least|minimum(?: of)?|no less than)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(days?|weeks?|months?)\b/i)
    ?? goal.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(days?|weeks?|months?)\s+(?:before|ahead)\b/i);
  const deadlineAmount = deadlineMatch
    ? Number(deadlineMatch[1]) || numberWords[deadlineMatch[1].toLowerCase()] || 1
    : 0;
  const deadlineUnit = deadlineMatch?.[2].toLowerCase() ?? "days";
  const unitDays = deadlineUnit.startsWith("week") ? 7 : deadlineUnit.startsWith("month") ? 30 : 1;

  const skillLabels = ["civic technology", "typescript", "python", "research", "react", "design", "data"];
  const skills = skillLabels.filter((skill) => {
    const pattern = skill === "civic technology"
      ? /\bcivic(?:\s+technology|\s+tech)\b/i
      : new RegExp(`\\b${skill}\\b`, "i");
    return pattern.test(goal);
  });

  const types = (["internship", "hackathon", "fellowship"] as const)
    .filter((type) => new RegExp(`\\b${type}s?\\b`, "i").test(goal));
  const domainLabels = ["software engineering", "artificial intelligence", "civic technology", "product design", "research"];
  const domains = domainLabels.filter((domain) => {
    const pattern = domain === "artificial intelligence"
      ? /\b(?:artificial intelligence|\bai\b)\b/i
      : new RegExp(`\\b${domain.replaceAll(" ", "\\s+")}\\b`, "i");
    return pattern.test(goal);
  });

  return {
    acceptedLocations,
    minimumDeadlineDays: Math.max(0, Math.min(deadlineAmount * unitDays, 365)),
    skills,
    types,
    domains,
  };
}

export function createBuildAggregate(system: System, buildId: EntityId = createEntityId("build")): BuildAggregate {
  return {
    id: buildId,
    systemId: system.id,
    status: "draft",
    lastSequence: 0,
    appliedEventIds: [],
    system: structuredClone(system),
  };
}

export interface PlanOptions {
  idFactory?: IdFactory;
  now?: () => ISODateTime;
  nodes?: WorkflowNode[];
}

export interface WorkflowPlanStep {
  kind: NodeKind;
  title: string;
  purpose: string;
}

export function createWorkflowNodesFromPlan(
  system: System,
  steps: WorkflowPlanStep[],
  idFactory: IdFactory = createEntityId,
  indexOffset = 0,
): WorkflowNode[] {
  const executor = system.agents.find((agent) => agent.role === "executor")?.id;
  const fixtureGoal = isOpportunityFixtureGoal(system.goal);
  const constraints = deriveOpportunityFixtureConstraints(system.goal);
  const defaultSkills = ["typescript", "react", "design", "research"];
  const configByKind: Record<NodeKind, WorkflowNode["config"]> = {
    "source-search": {
      source: fixtureGoal ? "local-opportunity-fixtures" : "live-web-sources",
      query: system.goal,
      limit: 20,
    },
    normalize: { dedupeBy: fixtureGoal ? "id" : "url" },
    "eligibility-filter": fixtureGoal
      ? {
          acceptedLocations: constraints.acceptedLocations,
          minimumDeadlineDays: constraints.minimumDeadlineDays,
          interests: constraints.skills,
          types: constraints.types,
          domains: constraints.domains,
        }
      : { criteria: system.goal },
    rank: fixtureGoal
      ? { prioritize: constraints.skills.length ? constraints.skills : defaultSkills, limit: 10 }
      : { limit: 10 },
    "prepare-brief": { format: "markdown", includeSourceLabels: true },
  };

  return steps.map((step, stepIndex) => {
    const index = indexOffset + stepIndex;
    const id = idFactory("node");
    const producesBrief = step.kind === "prepare-brief";
    const inputs: PortDefinition[] = step.kind === "source-search"
      ? []
      : [{ id: `${id}-in`, label: "Opportunities", dataType: "opportunity-list" }];
    const outputs: PortDefinition[] = [{
      id: `${id}-out`,
      label: producesBrief ? "Review brief" : "Opportunities",
      dataType: producesBrief ? "brief" : "opportunity-list",
    }];
    const column = index % 4 === 0 || index % 4 === 3 ? 0 : 1;

    return {
      id,
      kind: step.kind,
      title: step.title.trim().slice(0, 80) || `Workflow step ${index + 1}`,
      purpose: step.purpose.trim().slice(0, 240) || "Processes local fixture data for this workflow.",
      status: "proposed",
      agentId: executor,
      config: configByKind[step.kind],
      inputs,
      outputs,
      permissionIds: [],
      position: { x: column ? 430 : 40, y: 80 + Math.floor(index / 2) * 210 },
    };
  });
}

export function createOpportunityPlan(system: System, idFactory: IdFactory = createEntityId): WorkflowNode[] {
  return createWorkflowNodesFromPlan(system, [
    { kind: "source-search", title: "Collect opportunities", purpose: "Loads a small local fixture of internship and hackathon listings." },
    { kind: "normalize", title: "Normalize listings", purpose: "Removes duplicate fixture entries and makes fields consistent." },
    { kind: "eligibility-filter", title: "Check fit and timing", purpose: "Keeps opportunities in the requested region with enough time to apply." },
    { kind: "rank", title: "Rank matches", purpose: "Orders matches by skill overlap and closing date." },
    { kind: "prepare-brief", title: "Prepare a review brief", purpose: "Creates a draft-only summary with fixture source labels." },
  ], idFactory);
}

export function planBuildEvents(
  system: System,
  buildId: EntityId,
  options: PlanOptions = {},
): BuildEvent[] {
  const idFactory = options.idFactory ?? createEntityId;
  const now = options.now ?? currentTimestamp;
  const nodes = options.nodes ?? createOpportunityPlan(system, idFactory);
  const plannedComponents = nodes.map(({ id, kind, title, purpose }) => ({ id, kind, title, purpose }));
  const events: BuildEvent[] = [];
  let sequence = 0;
  const push = <T extends BuildEvent["type"]>(type: T, payload: Extract<BuildEvent, { type: T }>["payload"]) => {
    sequence += 1;
    events.push({
      eventId: idFactory("event"),
      aggregateId: buildId,
      sequence,
      occurredAt: now(),
      type,
      payload,
    } as BuildEvent);
  };

  push("plan.created", {
    goal: system.goal,
    summary: `${nodes.length} local, read-only steps will process and summarize fixture data.`,
    components: plannedComponents,
  });

  for (const node of nodes) {
    push("component.proposed", { node: { ...node, status: "proposed" } });
    push("component.created", { node: { ...node, status: "building" } });
  }

  for (let index = 0; index < nodes.length - 1; index += 1) {
    const source = nodes[index];
    const target = nodes[index + 1];
    push("connection.created", {
      connection: {
        id: idFactory("connection"),
        sourceNodeId: source.id,
        sourcePortId: source.outputs[0].id,
        targetNodeId: target.id,
        targetPortId: target.inputs[0].id,
        label: index === 3 ? "ranked matches" : "opportunity records",
      },
    });
  }

  const permission: PermissionGrant | undefined = undefined;
  if (permission) push("permission.required", { permission });

  push("build.completed", {
    summary: "The opportunity discovery graph is ready. It uses local fixture data only.",
    validation: { valid: true, errors: [] },
  });
  return events;
}

export interface StreamOptions extends PlanOptions {
  intervalMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
}

export async function* streamBuildEvents(
  system: System,
  buildId: EntityId,
  options: StreamOptions = {},
): AsyncGenerator<BuildEvent, void, void> {
  const events = planBuildEvents(system, buildId, options);
  const delay = options.sleep ?? defaultSleep;
  for (const event of events) {
    yield event;
    if ((options.intervalMs ?? 0) > 0) await delay(options.intervalMs!);
  }
}

async function defaultSleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function asBuildStatus(status: BuildStatus): BuildStatus {
  return status;
}
