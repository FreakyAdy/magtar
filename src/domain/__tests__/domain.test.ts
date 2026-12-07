import { describe, expect, it } from "vitest";
import type { BuildEvent, ISODateTime, System } from "../contracts";
import { createBuildAggregate, createDemoSystem, createOpportunityPlan, deriveOpportunityFixtureConstraints, isOpportunityFixtureGoal, planBuildEvents } from "../planner";
import { DomainEventError, patchSystemNode, reduceBuildEvent } from "../reducer";
import { runMockWorkflow } from "../orchestrator";
import { validateSystem } from "../validator";
import { suggestNodeEdit } from "../suggestions";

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
    expect(suggestNodeEdit(rankNode, "Only include opportunities with deadlines at least two weeks away")).toBeNull();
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
});
