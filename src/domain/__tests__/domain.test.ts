import { describe, expect, it } from "vitest";
import type { Artifact, BuildEvent, ISODateTime, RunAggregate, RunEvent, System, WorkflowNode } from "../contracts";
import { createBuildAggregate, createDemoSystem, createOpportunityPlan, deriveOpportunityFixtureConstraints, isOpportunityFixtureGoal, planBuildEvents } from "../planner";
import {
  DomainEventError,
  addSystemNode,
  connectSystemNodes,
  disconnectSystemNodes,
  patchSystemNode,
  reduceBuildEvent,
  removeSystemNode,
  updateSystemAgents,
} from "../reducer";
import { runMockWorkflow } from "../orchestrator";
import { runLiveWorkflow, type LiveRunnerDeps } from "../live-runner";
import { validateSystem } from "../validator";
import { suggestNodeEdit } from "../suggestions";
import {
  analyzeRunForImprovements,
  applyWorkflowEditProposal,
  proposeWorkflowEditWithAi,
} from "../../features/opencode/workflow-modifier";

const FIXED_TIME: ISODateTime = "2026-12-07T12:00:00.000Z";

function makeIdFactory() {
  let next = 0;
  return (prefix: string) => `${prefix}_${++next}`;
}

function readySystem(): System {
  const idFactory = makeIdFactory();
  const system = createDemoSystem("Find remote and Bengaluru internships and hackathons", {
    idFactory,
    now: () => FIXED_TIME,
  });
  const build = createBuildAggregate(system, "build_test");
  const events = planBuildEvents(system, build.id, { idFactory, now: () => FIXED_TIME });
  const result = events.reduce(reduceBuildEvent, build);
  return result.system;
}

describe("deterministic workflow planner", () => {
  it("translates profile, location, and deadline details into fixture node configuration", () => {
    const constraints = deriveOpportunityFixtureConstraints(
      "Find software engineering internships for Python and React in Bengaluru or remote, with at least two weeks before deadlines",
    );
    expect(constraints).toEqual({
      acceptedLocations: ["Remote", "Bengaluru"],
      minimumDeadlineDays: 14,
      skills: ["python", "react"],
      types: ["internship"],
      domains: ["software engineering"],
    });
    const system = createDemoSystem("Find software engineering internships for Python and React in Bengaluru or remote, with at least two weeks before deadlines", {
      idFactory: makeIdFactory(), now: () => FIXED_TIME,
    });
    const plan = createOpportunityPlan(system);
    expect(plan.find((node) => node.kind === "eligibility-filter")?.config).toMatchObject({
      acceptedLocations: ["Remote", "Bengaluru"],
      minimumDeadlineDays: 14,
      interests: ["python", "react"],
      types: ["internship"],
      domains: ["software engineering"],
    });
    expect(plan.find((node) => node.kind === "rank")?.config.prioritize).toEqual(["python", "react"]);
  });

  it("emits an ordered plan, five visible components, connections, and completion", () => {
    const idFactory = makeIdFactory();
    const system = createDemoSystem("Find remote internships", { idFactory, now: () => FIXED_TIME });
    const events = planBuildEvents(system, "build_demo", { idFactory, now: () => FIXED_TIME });

    expect(events[0].type).toBe("plan.created");
    expect(events.at(-1)?.type).toBe("build.completed");
    expect(events.map((event) => event.sequence)).toEqual(events.map((_, index) => index + 1));
    expect(new Set(events.map((event) => event.eventId)).size).toBe(events.length);
    expect(events.filter((event) => event.type === "component.proposed")).toHaveLength(5);
    expect(events.filter((event) => event.type === "component.created")).toHaveLength(5);
    expect(events.filter((event) => event.type === "connection.created")).toHaveLength(4);
  });

  it("reduces incrementally and treats an already-applied event as an idempotent no-op", () => {
    const idFactory = makeIdFactory();
    const system = createDemoSystem("Find internship opportunities", { idFactory, now: () => FIXED_TIME });
    const build = createBuildAggregate(system, "build_reduce");
    const events = planBuildEvents(system, build.id, { idFactory, now: () => FIXED_TIME });
    const afterFirst = reduceBuildEvent(build, events[0]);
    expect(afterFirst.status).toBe("building");
    expect(afterFirst.plan?.components).toHaveLength(5);
    expect(reduceBuildEvent(afterFirst, events[0])).toBe(afterFirst);

    expect(() => reduceBuildEvent(afterFirst, events[2])).toThrow(DomainEventError);
    expect(() => reduceBuildEvent(afterFirst, { ...events[1], aggregateId: "wrong-build" })).toThrow(DomainEventError);
  });

  it("keeps a partial graph available after a build failure", () => {
    const idFactory = makeIdFactory();
    const system = createDemoSystem("Find internships", { idFactory, now: () => FIXED_TIME });
    const build = createBuildAggregate(system, "build_partial");
    const planned = planBuildEvents(system, build.id, { idFactory, now: () => FIXED_TIME });
    const partial = planned.slice(0, 5).reduce(reduceBuildEvent, build);
    const failure: BuildEvent = {
      eventId: "event_failure",
      aggregateId: build.id,
      sequence: partial.lastSequence + 1,
      occurredAt: FIXED_TIME,
      type: "build.failed",
      payload: { error: { code: "MOCK_BUILD_FAILURE", message: "Fixture failure", retryable: true } },
    };
    const failed = reduceBuildEvent(partial, failure);

    expect(failed.status).toBe("failed");
    expect(failed.system.workflow.nodes.length).toBeGreaterThan(0);
    expect(failed.error?.code).toBe("MOCK_BUILD_FAILURE");
  });
});

describe("system validation and scoped edits", () => {
  it("rejects a dangling connection instead of treating it as a valid workflow", () => {
    const system = readySystem();
    const broken: System = {
      ...system,
      workflow: {
        ...system.workflow,
        connections: system.workflow.connections.map((connection, index) =>
          index === 0 ? { ...connection, targetNodeId: "missing_node" } : connection,
        ),
      },
    };

    const result = validateSystem(broken);
    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.code)).toContain("CONNECTION_NODE_MISSING");
  });

  it("edits one node while preserving its stable ID and all unrelated node data", () => {
    const system = readySystem();
    const [selected, ...rest] = system.workflow.nodes;
    const unrelatedSnapshot = structuredClone(rest);
    const edited = patchSystemNode(system, selected.id, {
      purpose: "Use only opportunities with at least two weeks before the deadline.",
      config: { limit: 6 },
    });
    const editedNode = edited.workflow.nodes.find((node) => node.id === selected.id)!;

    expect(editedNode.id).toBe(selected.id);
    expect(editedNode.purpose).toMatch(/two weeks/);
    expect(editedNode.config.limit).toBe(6);
    expect(edited.workflow.nodes.slice(1)).toEqual(unrelatedSnapshot);
    expect(edited.status).toBe("draft");
  });

  it("suggests a preview-only, scoped two-week deadline filter edit", () => {
    const system = readySystem();
    const filterNode = system.workflow.nodes.find((node) => node.kind === "eligibility-filter")!;
    const before = structuredClone(filterNode);
    const suggestion = suggestNodeEdit(filterNode, "Only include opportunities with deadlines at least two weeks away");

    expect(suggestion?.explanation).toContain("14 days");
    expect(suggestion?.patch).toEqual({
      purpose: "Only include opportunities with deadlines at least 14 days away.",
      config: { minimumDeadlineDays: 14 },
    });
    expect(filterNode).toEqual(before);
  });

  it("returns no edit for unsupported or unrelated requests", () => {
    const system = readySystem();
    const filterNode = system.workflow.nodes.find((node) => node.kind === "eligibility-filter")!;
    const rankNode = system.workflow.nodes.find((node) => node.kind === "rank")!;

    expect(suggestNodeEdit(filterNode, "Only include opportunities with a fee below $50")).toBeNull();
    expect(suggestNodeEdit(filterNode, "Internships with a fee below $50")).toBeNull();
    expect(suggestNodeEdit(rankNode, "Only include opportunities with deadlines at least two weeks away")).toBeNull();
  });

  it("suggests location, skill, and type edits for eligibility-filter and rank nodes", () => {
    const system = readySystem();
    const filterNode = system.workflow.nodes.find((node) => node.kind === "eligibility-filter")!;
    const rankNode = system.workflow.nodes.find((node) => node.kind === "rank")!;

    expect(suggestNodeEdit(filterNode, "only remote")?.patch.config).toEqual({
      acceptedLocations: ["Remote"],
    });
    const remoteOnlyFilter = { ...filterNode, config: { ...filterNode.config, acceptedLocations: ["Remote"] } };
    expect(suggestNodeEdit(remoteOnlyFilter, "include Bengaluru")?.patch.config).toEqual({
      acceptedLocations: ["Remote", "Bengaluru"],
    });
    expect(suggestNodeEdit(filterNode, "Remote and India")?.patch.config).toEqual({
      acceptedLocations: ["Remote", "India"],
    });

    expect(suggestNodeEdit(filterNode, "internships only")?.patch.config).toEqual({
      types: ["internship"],
    });
    const internshipOnlyFilter = { ...filterNode, config: { ...filterNode.config, types: ["internship"] } };
    expect(suggestNodeEdit(internshipOnlyFilter, "include hackathons")?.patch.config).toEqual({
      types: ["internship", "hackathon"],
    });

    expect(suggestNodeEdit(filterNode, "prioritize Python and React")?.patch.config).toEqual({
      interests: ["python", "react"],
    });
    expect(suggestNodeEdit(rankNode, "prioritize Python and React")?.patch.config).toEqual({
      prioritize: ["python", "react"],
    });
  });
});

describe("deterministic mock execution", () => {
  it("rejects goals outside the bundled opportunity fixture domain", async () => {
    expect(isOpportunityFixtureGoal("Find engineering internships and hackathons")).toBe(true);
    expect(isOpportunityFixtureGoal("Validate a local CSV file")).toBe(false);

    const unsupported = { ...readySystem(), goal: "Validate a local CSV file" };
    await expect(async () => {
      for await (const _emission of runMockWorkflow(unsupported, { runId: "run_wrong_domain" })) {
        // A supported runner would yield events, but this system must fail before a run starts.
      }
    }).rejects.toThrow(/only supports internship, hackathon, and fellowship opportunity discovery/i);
  });

  it("produces stable local-fixture outputs and one successful terminal event", async () => {
    const system = readySystem();
    const execute = async (runId: string) => {
      const idFactory = makeIdFactory();
      const emissions = [];
      for await (const emission of runMockWorkflow(system, {
        runId,
        idFactory,
        now: () => FIXED_TIME,
      })) emissions.push(emission);
      return emissions;
    };

    const first = await execute("run_fixture");
    const second = await execute("run_fixture");
    expect(first).toEqual(second);
    expect(first[0].event.type).toBe("run.started");
    expect(first.at(-1)?.event.type).toBe("run.completed");
    expect(first.filter(({ event }) => event.type === "node.completed")).toHaveLength(5);
    expect(first.flatMap(({ artifact }) => artifact?.sources ?? []).every((source) => source.sourceKind === "local-fixture")).toBe(true);

    const brief = first.find(({ artifact }) => artifact?.kind === "research-brief")?.artifact;
    expect(brief?.summary).toContain("4 opportunity matches");
    expect(brief?.sources[0].url).toBeUndefined();
  });

  it("applies profile skills, requested opportunity types, and explicit focus area", async () => {
    const idFactory = makeIdFactory();
    const goal = "Find software engineering internships and hackathons for a student in Bengaluru this summer. I know Python and React, prefer remote or Bengaluru roles, and need at least two weeks before deadlines.";
    const system = createDemoSystem(goal, { idFactory, now: () => FIXED_TIME });
    const build = createBuildAggregate(system, "build_profile_filters");
    const ready = planBuildEvents(system, build.id, { idFactory, now: () => FIXED_TIME }).reduce(reduceBuildEvent, build).system;
    const emissions = [];
    for await (const emission of runMockWorkflow(ready, {
      runId: "run_profile_filters",
      idFactory,
      now: () => FIXED_TIME,
    })) emissions.push(emission);

    const brief = emissions.find(({ artifact }) => artifact?.kind === "research-brief")?.artifact;
    const matches = (brief?.content as { matches?: Array<{ id: string }> } | undefined)?.matches ?? [];
    expect(new Set(matches.map((match) => match.id))).toEqual(new Set([
      "fixture-northstar-ai-internship",
      "fixture-bengaluru-software-internship",
    ]));
  });

  it("records node and run failure after a selected mock step and does not emit success", async () => {
    const system = readySystem();
    const idFactory = makeIdFactory();
    const failingNodeId = system.workflow.nodes[2].id;
    const emissions = [];
    for await (const emission of runMockWorkflow(system, {
      runId: "run_failure",
      idFactory,
      now: () => FIXED_TIME,
      failAtNodeId: failingNodeId,
    })) emissions.push(emission);

    expect(emissions.at(-2)?.event.type).toBe("node.failed");
    expect(emissions.at(-1)?.event.type).toBe("run.failed");
    expect(emissions.some(({ event }) => event.type === "run.completed")).toBe(false);
    expect(emissions.filter(({ artifact }) => artifact).length).toBe(2);
  });

  it("records cancellation between steps and preserves earlier results", async () => {
    const system = readySystem();
    const controller = new AbortController();
    const idFactory = makeIdFactory();
    const emissions = [];
    const stream = runMockWorkflow(system, {
      runId: "run_cancelled",
      idFactory,
      now: () => FIXED_TIME,
      signal: controller.signal,
    });
    emissions.push((await stream.next()).value!);
    emissions.push((await stream.next()).value!);
    emissions.push((await stream.next()).value!);
    controller.abort();
    emissions.push((await stream.next()).value!);

    expect(emissions.at(-1)?.event.type).toBe("run.cancelled");
    expect(emissions.some(({ event }) => event.type === "run.completed")).toBe(false);
  });

  it("pauses for requested access and requires a per-run approval for a consequential action", async () => {
    const base = readySystem();
    const firstNode = base.workflow.nodes[0];
    const permission = {
      id: "permission_submit",
      systemId: base.id,
      nodeId: firstNode.id,
      capabilityId: "application-submit",
      resourceScope: "internship application",
      operation: "submit" as const,
      purpose: "Submit an application",
      state: "granted" as const,
    };
    const guarded: System = {
      ...base,
      permissions: [permission],
      workflow: {
        ...base.workflow,
        nodes: base.workflow.nodes.map((node) =>
          node.id === firstNode.id ? { ...node, permissionIds: [permission.id] } : node,
        ),
      },
    };
    const emissions = [];
    for await (const emission of runMockWorkflow(guarded, {
      runId: "run_permission_gate",
      idFactory: makeIdFactory(),
      now: () => FIXED_TIME,
    })) emissions.push(emission);

    const approvalEvent = emissions.find(({ event }) => event.type === "approval.required")?.event;
    expect(approvalEvent?.type).toBe("approval.required");
    if (approvalEvent?.type === "approval.required") {
      expect(approvalEvent.payload.approval.state).toBe("pending");
      expect(approvalEvent.payload.approval.runId).toBe("run_permission_gate");
      expect(approvalEvent.payload.approval.systemVersion).toBe(guarded.version);
    }
    expect(emissions.some(({ event }) => event.type === "node.completed")).toBe(false);
    expect(emissions.some(({ event }) => event.type === "run.completed")).toBe(false);
  });

  it("resumes and completes when the exact actionDigest is in approvedActionDigests", async () => {
    const base = readySystem();
    const firstNode = base.workflow.nodes[0];
    const permission = {
      id: "permission_submit",
      systemId: base.id,
      nodeId: firstNode.id,
      capabilityId: "application-submit",
      resourceScope: "internship application",
      operation: "submit" as const,
      purpose: "Submit an application",
      state: "granted" as const,
    };
    const guarded: System = {
      ...base,
      permissions: [permission],
      workflow: {
        ...base.workflow,
        nodes: base.workflow.nodes.map((node) =>
          node.id === firstNode.id ? { ...node, permissionIds: [permission.id] } : node,
        ),
      },
    };

    const pausedEmissions = [];
    for await (const emission of runMockWorkflow(guarded, {
      runId: "run_pause_for_approval",
      idFactory: makeIdFactory(),
      now: () => FIXED_TIME,
    })) pausedEmissions.push(emission);

    const approvalEvent = pausedEmissions.find(({ event }) => event.type === "approval.required")?.event;
    expect(approvalEvent?.type).toBe("approval.required");
    const actionDigest = approvalEvent?.type === "approval.required"
      ? approvalEvent.payload.approval.actionDigest
      : "";

    const staleEmissions = [];
    for await (const emission of runMockWorkflow(guarded, {
      runId: "run_stale_digest",
      idFactory: makeIdFactory(),
      now: () => FIXED_TIME,
      approvedActionDigests: ["wrong:digest"],
    })) staleEmissions.push(emission);
    expect(staleEmissions.at(-1)?.event.type).toBe("approval.required");

    const resumedEmissions = [];
    for await (const emission of runMockWorkflow(guarded, {
      runId: "run_approved_resume",
      idFactory: makeIdFactory(),
      now: () => FIXED_TIME,
      approvedActionDigests: [actionDigest],
    })) resumedEmissions.push(emission);

    expect(resumedEmissions.at(-1)?.event.type).toBe("run.completed");
    expect(resumedEmissions.filter(({ event }) => event.type === "node.completed")).toHaveLength(5);
  });

  it("fails cleanly with PERMISSION_DENIED when actionDigest is in deniedActionDigests", async () => {
    const base = readySystem();
    const firstNode = base.workflow.nodes[0];
    const permission = {
      id: "permission_read_requested",
      systemId: base.id,
      nodeId: firstNode.id,
      capabilityId: "local-profile",
      resourceScope: "student profile",
      operation: "read" as const,
      purpose: "Read student preferences",
      state: "requested" as const,
    };
    const guarded: System = {
      ...base,
      permissions: [permission],
      workflow: {
        ...base.workflow,
        nodes: base.workflow.nodes.map((node) =>
          node.id === firstNode.id ? { ...node, permissionIds: [permission.id] } : node,
        ),
      },
    };
    const actionDigest = `${guarded.id}:${guarded.version}:${firstNode.id}:${permission.id}:${permission.operation}:${permission.resourceScope}`;

    const emissions = [];
    for await (const emission of runMockWorkflow(guarded, {
      runId: "run_denied",
      idFactory: makeIdFactory(),
      now: () => FIXED_TIME,
      deniedActionDigests: [actionDigest],
    })) emissions.push(emission);

    const nodeFailed = emissions.find(({ event }) => event.type === "node.failed")?.event;
    const runFailed = emissions.find(({ event }) => event.type === "run.failed")?.event;
    expect(nodeFailed?.type).toBe("node.failed");
    expect(runFailed?.type).toBe("run.failed");
    if (runFailed?.type === "run.failed") {
      expect(runFailed.payload.error.code).toBe("PERMISSION_DENIED");
      expect(runFailed.payload.error.message).toContain("User denied permission for");
    }
    expect(emissions.some(({ event }) => event.type === "run.completed")).toBe(false);
  });
});

function liveResearchSystem(): System {
  const base = readySystem();
  const nodes: WorkflowNode[] = base.workflow.nodes.map((node): WorkflowNode => {
    switch (node.kind) {
      case "source-search":
        return {
          ...node,
          config: { source: "live-web-sources", query: "open source typescript agents", limit: 5 },
        };
      case "normalize":
        return { ...node, config: { dedupeBy: "url" } };
      case "eligibility-filter":
        return { ...node, purpose: "Keep active AI agent tooling projects.", config: {} };
      case "rank":
        return { ...node, config: { limit: 3 } };
      case "prepare-brief":
        return { ...node, config: { format: "markdown" } };
    }
  });
  return {
    ...base,
    goal: "Track recent open-source TypeScript AI agent tools",
    workflow: { ...base.workflow, nodes },
  };
}

describe("generalized validation and immutable graph reducers", () => {
  it("accepts live-web-sources and general node configs while still rejecting empty queries and unknown sources", () => {
    const validLive = liveResearchSystem();
    expect(validateSystem(validLive)).toEqual({ valid: true, errors: [] });

    const tableBrief: System = {
      ...validLive,
      workflow: {
        ...validLive.workflow,
        nodes: validLive.workflow.nodes.map((node) =>
          node.kind === "prepare-brief" ? { ...node, config: { format: "table" } } : node,
        ),
      },
    };
    expect(validateSystem(tableBrief).valid).toBe(true);

    const emptyQuery: System = {
      ...validLive,
      workflow: {
        ...validLive.workflow,
        nodes: validLive.workflow.nodes.map((node) =>
          node.kind === "source-search" ? { ...node, config: { source: "arxiv", query: "   " } } : node,
        ),
      },
    };
    expect(validateSystem(emptyQuery).errors.map((error) => error.code)).toContain("SEARCH_QUERY_REQUIRED");

    const unknownSource: System = {
      ...validLive,
      workflow: {
        ...validLive.workflow,
        nodes: validLive.workflow.nodes.map((node) =>
          node.kind === "source-search" ? { ...node, config: { source: "unknown-provider", query: "ai" } } : node,
        ),
      },
    };
    expect(validateSystem(unknownSource).errors.map((error) => error.code)).toContain("SOURCE_NOT_ALLOWED");
  });

  it("supports adding, removing, connecting, disconnecting nodes, and updating agents immutably", () => {
    const system = readySystem();
    const tailNode = system.workflow.nodes.at(-1)!;
    const extraNode: WorkflowNode = {
      id: "node_extra",
      kind: "rank",
      title: "Second pass rank",
      purpose: "Re-rank final items.",
      status: "proposed",
      config: { limit: 5 },
      inputs: [{ id: "node_extra-in", label: "Items", dataType: "opportunity-list" }],
      outputs: [{ id: "node_extra-out", label: "Items", dataType: "opportunity-list" }],
      permissionIds: [],
      position: { x: 800, y: 120 },
    };

    const withAdded = addSystemNode(system, extraNode, tailNode.id);
    expect(withAdded.status).toBe("draft");
    expect(withAdded.workflow.nodes).toHaveLength(system.workflow.nodes.length + 1);
    expect(withAdded.workflow.connections.some((c) => c.sourceNodeId === tailNode.id && c.targetNodeId === extraNode.id)).toBe(true);

    const duplicateAttempt = connectSystemNodes(withAdded, withAdded.workflow.connections[0]);
    expect(duplicateAttempt.workflow.connections).toHaveLength(withAdded.workflow.connections.length);

    const selfLoopAttempt = connectSystemNodes(withAdded, {
      id: "conn_self",
      sourceNodeId: extraNode.id,
      sourcePortId: extraNode.outputs[0].id,
      targetNodeId: extraNode.id,
      targetPortId: extraNode.inputs[0].id,
    });
    expect(selfLoopAttempt.workflow.connections).toHaveLength(withAdded.workflow.connections.length);

    const addedConn = withAdded.workflow.connections.find((c) => c.targetNodeId === extraNode.id)!;
    const disconnected = disconnectSystemNodes(withAdded, addedConn.id);
    expect(disconnected.workflow.connections).toHaveLength(system.workflow.connections.length);

    const withPermission: System = {
      ...withAdded,
      permissions: [
        {
          id: "perm_extra",
          systemId: withAdded.id,
          nodeId: extraNode.id,
          capabilityId: "web",
          resourceScope: "public web",
          operation: "read",
          purpose: "Read",
          state: "granted",
        },
      ],
    };
    const afterRemove = removeSystemNode(withPermission, extraNode.id);
    expect(afterRemove.workflow.nodes).toHaveLength(system.workflow.nodes.length);
    expect(afterRemove.workflow.connections.some((c) => c.targetNodeId === extraNode.id || c.sourceNodeId === extraNode.id)).toBe(false);
    expect(afterRemove.permissions.some((p) => p.nodeId === extraNode.id)).toBe(false);

    const updatedAgents = updateSystemAgents(afterRemove, [
      {
        id: "agent_custom",
        role: "analyst",
        name: "Custom Analyst",
        purpose: "Analyze results",
        instructionSummary: "Be concise.",
      },
    ]);
    expect(updatedAgents.status).toBe("draft");
    expect(updatedAgents.agents).toHaveLength(1);
    expect(updatedAgents.agents[0].id).toBe("agent_custom");
  });
});

describe("live AI + public-source runner", () => {
  it("fetches external sources, uses AI for ranking and brief generation, and preserves external source URLs", async () => {
    const system = liveResearchSystem();
    const deps: LiveRunnerDeps = {
      fetchSources: async () => ({
        fetchedAt: FIXED_TIME,
        warnings: [],
        items: [
          {
            id: "gh-1",
            title: "AgentKit TS",
            url: "https://github.com/example/agentkit-ts",
            summary: "Lightweight TypeScript workflow toolkit",
            tags: ["typescript", "agents"],
          },
          {
            id: "gh-1-dup",
            title: "AgentKit TS",
            url: "https://github.com/example/agentkit-ts",
            summary: "Duplicate URL entry",
            tags: ["typescript"],
          },
          {
            id: "gh-2",
            title: "FlowGraph",
            url: "https://github.com/example/flowgraph",
            summary: "Node execution library",
            tags: ["typescript", "workflow"],
          },
        ],
      }),
      completePrompt: async (prompt) => {
        if (prompt.includes("Filter the candidate items")) {
          return JSON.stringify({
            keepIds: ["gh-1", "gh-2"],
            reasons: { "gh-1": "Active TS toolkit", "gh-2": "Relevant workflow runtime" },
          });
        }
        if (prompt.includes("Rank the candidate items")) {
          return JSON.stringify({
            ranked: [
              { id: "gh-2", score: 0.98, reason: "Best match for workflow graphs" },
              { id: "gh-1", score: 0.91, reason: "Strong agent toolkit" },
            ],
          });
        }
        return [
          "# Open-Source Agent Brief",
          "",
          "- [FlowGraph](https://github.com/example/flowgraph) — Top ranked workflow runtime.",
          "- [AgentKit TS](https://github.com/example/agentkit-ts) — Lightweight toolkit.",
        ].join("\n");
      },
    };

    const emissions = [];
    for await (const emission of runLiveWorkflow(system, deps, {
      runId: "run_live_1",
      idFactory: makeIdFactory(),
      now: () => FIXED_TIME,
    })) {
      emissions.push(emission);
    }

    expect(emissions[0].event.type).toBe("run.started");
    expect(emissions.at(-1)?.event.type).toBe("run.completed");
    expect(emissions.filter(({ event }) => event.type === "node.completed")).toHaveLength(5);

    const briefArtifact = emissions.find(({ artifact }) => artifact?.kind === "research-brief")?.artifact;
    expect(briefArtifact).toBeDefined();
    expect(briefArtifact?.sources.length).toBe(2);
    expect(briefArtifact?.sources.every((source) => source.sourceKind === "external" && Boolean(source.url))).toBe(true);

    const briefContent = briefArtifact?.content as { markdown: string; items: Array<{ id: string }>; liveRun: boolean };
    expect(briefContent.liveRun).toBe(true);
    expect(briefContent.items.map((item) => item.id)).toEqual(["gh-2", "gh-1"]);
    expect(briefContent.markdown).toContain("https://github.com/example/flowgraph");
  });

  it("fails explicitly with LIVE_SOURCE_FAILED when fetchSources returns zero items", async () => {
    const system = liveResearchSystem();
    const deps: LiveRunnerDeps = {
      fetchSources: async () => ({ items: [], fetchedAt: FIXED_TIME, warnings: ["No results"] }),
      completePrompt: async () => "unused",
    };

    const emissions = [];
    for await (const emission of runLiveWorkflow(system, deps, {
      runId: "run_live_empty",
      idFactory: makeIdFactory(),
      now: () => FIXED_TIME,
    })) {
      emissions.push(emission);
    }

    const runFailed = emissions.at(-1)?.event;
    expect(runFailed?.type).toBe("run.failed");
    if (runFailed?.type === "run.failed") {
      expect(runFailed.payload.error.code).toBe("LIVE_SOURCE_FAILED");
    }
  });

  it("pauses for per-run approval on consequential permissions and resumes when approved", async () => {
    const base = liveResearchSystem();
    const firstNode = base.workflow.nodes[0];
    const permission = {
      id: "perm_live_write",
      systemId: base.id,
      nodeId: firstNode.id,
      capabilityId: "external-write",
      resourceScope: "external webhook",
      operation: "write" as const,
      purpose: "Post results",
      state: "granted" as const,
    };
    const guarded: System = {
      ...base,
      permissions: [permission],
      workflow: {
        ...base.workflow,
        nodes: base.workflow.nodes.map((node) =>
          node.id === firstNode.id ? { ...node, permissionIds: [permission.id] } : node,
        ),
      },
    };
    const deps: LiveRunnerDeps = {
      fetchSources: async () => ({
        fetchedAt: FIXED_TIME,
        warnings: [],
        items: [{ id: "item-1", title: "Live Result", url: "https://example.org/item-1" }],
      }),
      completePrompt: async () => "# Brief\n\n- [Live Result](https://example.org/item-1)",
    };

    const paused = [];
    for await (const emission of runLiveWorkflow(guarded, deps, {
      runId: "run_live_pause",
      idFactory: makeIdFactory(),
      now: () => FIXED_TIME,
    })) {
      paused.push(emission);
    }

    const approvalEvent = paused.find(({ event }) => event.type === "approval.required")?.event;
    expect(approvalEvent?.type).toBe("approval.required");
    const actionDigest = approvalEvent?.type === "approval.required"
      ? approvalEvent.payload.approval.actionDigest
      : "";

    const resumed = [];
    for await (const emission of runLiveWorkflow(guarded, deps, {
      runId: "run_live_resume",
      idFactory: makeIdFactory(),
      now: () => FIXED_TIME,
      approvedActionDigests: [actionDigest],
    })) {
      resumed.push(emission);
    }

    expect(resumed.at(-1)?.event.type).toBe("run.completed");
    expect(resumed.filter(({ event }) => event.type === "node.completed")).toHaveLength(5);
  });
});

describe("conversational AI workflow modifier and run improvement analyzer", () => {
  it("parses update-node proposals and applies them while preserving unrelated nodes and positions", async () => {
    const system = readySystem();
    const rankNode = system.workflow.nodes.find((node) => node.kind === "rank")!;
    const unrelatedSnapshots = structuredClone(system.workflow.nodes.filter((node) => node.id !== rankNode.id));

    const proposal = await proposeWorkflowEditWithAi({
      system,
      selectedNodeId: rankNode.id,
      request: "Keep top 3 matches and prioritize Rust",
      completePrompt: async () =>
        "```json\n"
        + JSON.stringify({
          action: "update-node",
          nodeId: rankNode.id,
          explanation: "Limits output to 3 items and prioritizes Rust.",
          patch: {
            purpose: "Rank top 3 matches prioritizing Rust.",
            config: { limit: 3, prioritize: ["rust"] },
          },
        })
        + "\n```",
    });

    expect(proposal.action).toBe("update-node");
    const updated = applyWorkflowEditProposal(system, proposal, makeIdFactory());
    const updatedRank = updated.workflow.nodes.find((node) => node.id === rankNode.id)!;
    expect(updatedRank.config.limit).toBe(3);
    expect(updatedRank.config.prioritize).toEqual(["rust"]);
    expect(updatedRank.position).toEqual(rankNode.position);
    expect(updated.workflow.nodes.filter((node) => node.id !== rankNode.id)).toEqual(unrelatedSnapshots);
  });

  it("parses add-node proposals, splices connections cleanly, and preserves existing node positions", async () => {
    const system = readySystem();
    const normalizeNode = system.workflow.nodes.find((node) => node.kind === "normalize")!;
    const originalPositions = new Map(system.workflow.nodes.map((node) => [node.id, node.position]));

    const proposal = await proposeWorkflowEditWithAi({
      system,
      selectedNodeId: normalizeNode.id,
      request: "Add a deduplication review filter after normalize",
      completePrompt: async () =>
        JSON.stringify({
          action: "add-node",
          afterNodeId: normalizeNode.id,
          explanation: "Inserts an extra quality filter after normalization.",
          step: {
            kind: "eligibility-filter",
            title: "Quality gate",
            purpose: "Remove low-signal items before main filtering.",
            config: { minimumDeadlineDays: 0 },
          },
        }),
    });

    const updated = applyWorkflowEditProposal(system, proposal, makeIdFactory());
    expect(updated.workflow.nodes).toHaveLength(system.workflow.nodes.length + 1);
    for (const originalNode of system.workflow.nodes) {
      const preserved = updated.workflow.nodes.find((node) => node.id === originalNode.id)!;
      expect(preserved.position).toEqual(originalPositions.get(originalNode.id));
    }
    expect(validateSystem(updated).valid).toBe(true);
  });

  it("analyzes failed or zero-match runs and merges deterministic diagnostics with AI suggestions", async () => {
    const system = readySystem();
    const filterNode = system.workflow.nodes.find((node) => node.kind === "eligibility-filter")!;
    const emptyFilterArtifact: Artifact = {
      id: "artifact_empty_filter",
      runId: "run_diag",
      nodeId: filterNode.id,
      kind: "opportunity-list",
      title: "Filter output",
      summary: "0 matches",
      content: [],
      sources: [],
      createdAt: FIXED_TIME,
    };
    const failedEvent: RunEvent = {
      eventId: "evt_fail",
      aggregateId: "run_diag",
      sequence: 1,
      occurredAt: FIXED_TIME,
      type: "node.failed",
      payload: {
        nodeId: system.workflow.nodes[0].id,
        attempt: 1,
        error: { code: "LIVE_SOURCE_FAILED", message: "Zero results returned", retryable: true },
      },
    };
    const runAggregate: RunAggregate = {
      run: {
        id: "run_diag",
        systemId: system.id,
        systemVersion: system.version,
        status: "failed",
        startedAt: FIXED_TIME,
        lastSequence: 1,
        artifactIds: [emptyFilterArtifact.id],
      },
      system,
      events: [failedEvent],
      artifacts: [emptyFilterArtifact],
    };

    const suggestions = await analyzeRunForImprovements({
      runAggregate,
      completePrompt: async () =>
        JSON.stringify({
          suggestions: [
            {
              title: "Widen rank limit",
              rationale: "Keeping more candidates gives better coverage in the brief.",
              targetNodeId: system.workflow.nodes.find((node) => node.kind === "rank")!.id,
              patch: { config: { limit: 15 } },
            },
          ],
        }),
    });

    expect(suggestions.some((s) => s.targetNodeId === system.workflow.nodes[0].id)).toBe(true);
    expect(suggestions.some((s) => s.targetNodeId === filterNode.id)).toBe(true);
    expect(suggestions.some((s) => s.title === "Widen rank limit")).toBe(true);
  });
});
