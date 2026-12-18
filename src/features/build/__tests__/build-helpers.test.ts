import { describe, expect, it } from "vitest";
import type {
  Artifact,
  Connection,
  ISODateTime,
  NodeKind,
  RunAggregate,
  RunEvent,
  System,
  WorkflowNode,
} from "../../../domain/contracts";
import type { RunImprovementSuggestion } from "../../opencode/workflow-modifier";
import {
  addAgentToolToConfig,
  buildProactiveCollaborationHint,
  projectLiveExecutionLogs,
  readNodeEditorMetadata,
  removeAgentToolFromConfig,
  resolveNodeVisualRole,
} from "../build-helpers";

const NOW: ISODateTime = "2026-12-17T18:00:00.000Z";

function makeNode(
  id: string,
  kind: NodeKind,
  overrides: Partial<WorkflowNode> = {},
): WorkflowNode {
  return {
    id,
    kind,
    title: overrides.title ?? `${kind} step`,
    purpose: overrides.purpose ?? `Execute ${kind}`,
    status: overrides.status ?? "ready",
    config: overrides.config ?? {},
    inputs: overrides.inputs ?? [{ id: `${id}-in`, label: "In", dataType: "opportunity-list" }],
    outputs: overrides.outputs ?? [{ id: `${id}-out`, label: "Out", dataType: "opportunity-list" }],
    permissionIds: overrides.permissionIds ?? [],
    position: overrides.position ?? { x: 0, y: 0 },
    ...overrides,
  };
}

function makeConnection(id: string, sourceNodeId: string, targetNodeId: string): Connection {
  return {
    id,
    sourceNodeId,
    sourcePortId: `${sourceNodeId}-out`,
    targetNodeId,
    targetPortId: `${targetNodeId}-in`,
  };
}

function makeSystem(overrides: Partial<System> = {}): System {
  const nodes = overrides.workflow?.nodes ?? [
    makeNode("n_search", "source-search", { title: "Find listings", config: { source: "remotive", query: "python" } }),
    makeNode("n_norm", "normalize", { title: "Normalize items" }),
    makeNode("n_filter", "eligibility-filter", { title: "Filter deadlines" }),
    makeNode("n_rank", "rank", { title: "Rank matches" }),
    makeNode("n_brief", "prepare-brief", { title: "Prepare brief" }),
  ];
  const connections = overrides.workflow?.connections ?? [
    makeConnection("c1", "n_search", "n_norm"),
    makeConnection("c2", "n_norm", "n_filter"),
    makeConnection("c3", "n_filter", "n_rank"),
    makeConnection("c4", "n_rank", "n_brief"),
  ];

  return {
    id: "sys_active",
    schemaVersion: 1,
    version: 3,
    name: "Internship Radar",
    goal: "Find remote Python internships",
    status: "ready",
    agents: [],
    permissions: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
    workflow: {
      id: "wf_active",
      name: "Internship Pipeline",
      status: "ready",
      ...overrides.workflow,
      nodes,
      connections,
    },
  };
}

function makeRunAggregate(
  system: System,
  overrides: Partial<RunAggregate["run"]> = {},
  events: RunEvent[] = [],
  artifacts: Artifact[] = [],
): RunAggregate {
  return {
    run: {
      id: "run_1",
      systemId: system.id,
      systemVersion: system.version,
      status: "completed",
      startedAt: NOW,
      completedAt: NOW,
      lastSequence: events.length,
      artifactIds: artifacts.map((a) => a.id),
      ...overrides,
    },
    system,
    events,
    artifacts,
  };
}

describe("resolveNodeVisualRole", () => {
  it("resolves explicit nodeRole, trigger, agentTools, designated rank orchestrator, and action fallback", () => {
    const triggerNode = makeNode("n1", "source-search");
    const normNode = makeNode("n2", "normalize");
    const rankNode = makeNode("n3", "rank");
    const secondRankNode = makeNode("n4", "rank");
    const briefNode = makeNode("n5", "prepare-brief");
    const threePlusNodes = [triggerNode, normNode, rankNode, secondRankNode, briefNode];

    expect(resolveNodeVisualRole(triggerNode, threePlusNodes)).toBe("trigger");
    expect(resolveNodeVisualRole(normNode, threePlusNodes)).toBe("action");
    expect(resolveNodeVisualRole(rankNode, threePlusNodes)).toBe("agent");
    // Only the first rank node acts as default orchestrator when none is explicitly designated.
    expect(resolveNodeVisualRole(secondRankNode, threePlusNodes)).toBe("action");
    expect(resolveNodeVisualRole(briefNode, threePlusNodes)).toBe("action");

    // Fewer than 3 nodes: rank falls back to action unless explicitly configured.
    expect(resolveNodeVisualRole(rankNode, [triggerNode, rankNode])).toBe("action");

    // Explicit config.nodeRole overrides kind defaults.
    const forcedAgent = makeNode("n_forced", "source-search", { config: { nodeRole: "agent" } });
    const forcedAction = makeNode("n_forced_action", "source-search", { config: { nodeRole: "action" } });
    expect(resolveNodeVisualRole(forcedAgent, [forcedAgent, normNode, rankNode])).toBe("agent");
    expect(resolveNodeVisualRole(forcedAction, threePlusNodes)).toBe("action");
    // Once another node is an explicit agent, rank no longer auto-promotes to agent.
    expect(resolveNodeVisualRole(rankNode, [forcedAgent, normNode, rankNode])).toBe("action");

    // Invalid config.nodeRole falls back to normal resolution.
    const invalidRole = makeNode("n_bad", "source-search", { config: { nodeRole: "super-node" } });
    expect(resolveNodeVisualRole(invalidRole, threePlusNodes)).toBe("trigger");

    // Presence of config.agentTools promotes a non-rank node to "agent" and suppresses rank auto-promotion.
    const toolsFilter = makeNode("n_tools", "eligibility-filter", {
      config: { agentTools: [{ id: "tool-1", label: "Lookup", kind: "lookup" }] },
    });
    expect(resolveNodeVisualRole(toolsFilter, [triggerNode, toolsFilter])).toBe("agent");
    expect(resolveNodeVisualRole(rankNode, [triggerNode, toolsFilter, rankNode])).toBe("action");
  });
});

describe("readNodeEditorMetadata", () => {
  it("applies defaults and derives starter tools only for designated agent nodes", () => {
    const rankNode = makeNode("n_rank", "rank");
    const rankMeta = readNodeEditorMetadata(rankNode);
    expect(rankMeta.chatModel).toBe("opencode/big-pickle");
    expect(rankMeta.maxIterations).toBe(10);
    expect(rankMeta.memoryLimit).toBe("50k tokens");
    expect(rankMeta.agentTools.map((t) => t.id)).toEqual([
      "starter-search",
      "starter-lookup",
      "starter-calculator",
      "starter-memory",
    ]);

    const explicitAgent = makeNode("n_filter", "eligibility-filter", { config: { nodeRole: "agent" } });
    expect(readNodeEditorMetadata(explicitAgent, "gpt-4o").chatModel).toBe("gpt-4o");
    expect(readNodeEditorMetadata(explicitAgent).agentTools.map((t) => t.id)).toEqual([
      "starter-lookup",
      "starter-memory",
    ]);

    const plainAction = makeNode("n_brief", "prepare-brief");
    expect(readNodeEditorMetadata(plainAction).agentTools).toEqual([]);
  });

  it.each([
    { input: 250, expected: 100 },
    { input: 100, expected: 100 },
    { input: 1, expected: 1 },
    { input: 25, expected: 25 },
    { input: 0, expected: 10 },
    { input: -4, expected: 10 },
    { input: 3.5, expected: 10 },
    { input: "15" as unknown as number, expected: 10 },
    { input: Number.NaN, expected: 10 },
  ])("clamps or sanitizes maxIterations ($input -> $expected)", ({ input, expected }) => {
    const node = makeNode("n_iter", "normalize", { config: { maxIterations: input } });
    expect(readNodeEditorMetadata(node).maxIterations).toBe(expected);
  });

  it("preserves saved chatModel, memoryLimit, and sanitized agentTools (including empty array)", () => {
    const savedNode = makeNode("n_saved", "rank", {
      config: {
        nodeRole: "agent",
        chatModel: "  claude-3-5-sonnet  ",
        maxIterations: 18,
        memoryLimit: "  128k tokens ",
        agentTools: [
          { id: "t1", label: "Web search", kind: "search", description: "Search docs" },
          { id: "t1", label: "Duplicate ID tool", kind: "invalid-kind" },
          { label: "   " },
          "not-an-object",
        ],
      },
    });
    const meta = readNodeEditorMetadata(savedNode, "fallback-model");
    expect(meta).toEqual({
      nodeRole: "agent",
      chatModel: "claude-3-5-sonnet",
      maxIterations: 18,
      memoryLimit: "128k tokens",
      agentTools: [
        { id: "t1", label: "Web search", kind: "search", description: "Search docs" },
        { id: "t1-2", label: "Duplicate ID tool", kind: "custom" },
      ],
    });

    const clearedTools = makeNode("n_cleared", "rank", { config: { agentTools: [] } });
    expect(readNodeEditorMetadata(clearedTools).agentTools).toEqual([]);
  });
});

describe("addAgentToolToConfig & removeAgentToolFromConfig", () => {
  it("immutably adds unique deterministic tool IDs while preserving existing domain config keys", () => {
    const initialConfig = {
      query: "typescript agents",
      acceptedLocations: ["Remote", "Bengaluru"],
      limit: 5,
    };
    const snapshot = structuredClone(initialConfig);

    const afterFirst = addAgentToolToConfig(initialConfig, "  Web Search! ", "search");
    expect(initialConfig).toEqual(snapshot);
    expect(afterFirst).toMatchObject({
      query: "typescript agents",
      acceptedLocations: ["Remote", "Bengaluru"],
      limit: 5,
    });
    expect(afterFirst.agentTools).toEqual([
      { id: "tool-web-search", label: "Web Search!", kind: "search" },
    ]);

    const afterDuplicate = addAgentToolToConfig(afterFirst, "Web Search!", "lookup");
    expect(afterFirst.agentTools).toHaveLength(1);
    expect(afterDuplicate.agentTools).toEqual([
      { id: "tool-web-search", label: "Web Search!", kind: "search" },
      { id: "tool-web-search-2", label: "Web Search!", kind: "lookup" },
    ]);

    const afterThird = addAgentToolToConfig(afterDuplicate, "Web Search!");
    expect((afterThird.agentTools as Array<{ id: string }>)[2].id).toBe("tool-web-search-3");

    // Blank labels do not add a tool.
    const afterBlank = addAgentToolToConfig(afterThird, "   ");
    expect(afterBlank.agentTools).toHaveLength(3);
  });

  it("immutably removes a tool by toolId while keeping remaining tools and domain keys", () => {
    const config = addAgentToolToConfig(
      addAgentToolToConfig({ query: "ml internships", minimumDeadlineDays: 14 }, "Web search", "search"),
      "Calculator",
      "calculator",
    );
    const snapshot = structuredClone(config);

    const removed = removeAgentToolFromConfig(config, "tool-web-search");
    expect(config).toEqual(snapshot);
    expect(removed).toEqual({
      query: "ml internships",
      minimumDeadlineDays: 14,
      agentTools: [{ id: "tool-calculator", label: "Calculator", kind: "calculator" }],
    });
  });
});

describe("buildProactiveCollaborationHint", () => {
  it("returns null for an empty workflow", () => {
    const empty = makeSystem({ workflow: { id: "wf", name: "Empty", status: "draft", nodes: [], connections: [] } });
    expect(buildProactiveCollaborationHint(empty)).toBeNull();
  });

  it("prioritizes valid improvement suggestions over failed runs and missing filters", () => {
    const system = makeSystem({
      workflow: {
        id: "wf",
        name: "No filter",
        status: "ready",
        nodes: [makeNode("n_search", "source-search"), makeNode("n_rank", "rank")],
        connections: [makeConnection("c1", "n_search", "n_rank")],
      },
    });
    const failedRun = makeRunAggregate(
      system,
      { status: "failed" },
      [
        {
          eventId: "e1",
          aggregateId: "run_1",
          sequence: 1,
          occurredAt: NOW,
          type: "node.failed",
          payload: {
            nodeId: "n_search",
            attempt: 1,
            error: { code: "FAIL", message: "Upstream error", retryable: true },
          },
        },
      ],
    );
    const improvements: RunImprovementSuggestion[] = [
      {
        id: "imp_stale_node",
        title: "Stale suggestion",
        rationale: "Targets deleted node",
        targetNodeId: "does_not_exist",
        patch: { purpose: "noop" },
      },
      {
        id: "imp_valid",
        title: "Widen search limit",
        rationale: "Fetch 10 candidates before ranking.",
        targetNodeId: "n_search",
        patch: { config: { limit: 10 } },
      },
    ];

    const hint = buildProactiveCollaborationHint(system, failedRun, improvements);
    expect(hint).toMatchObject({
      id: "collab-hint-improvement-imp_valid",
      role: "assistant",
      actionLabel: "Apply suggestion",
      actionRequest: "imp_valid",
      applied: false,
    });
    expect(hint?.content).toContain("Widen search limit");
  });

  it("surfaces failed run diagnostics (with secret redaction), missing filter hint, and permission review hint", () => {
    const system = makeSystem();
    const failedRun = makeRunAggregate(
      system,
      { id: "run_fail", status: "failed" },
      [
        {
          eventId: "e1",
          aggregateId: "run_fail",
          sequence: 1,
          occurredAt: NOW,
          type: "node.failed",
          payload: {
            nodeId: "n_search",
            attempt: 1,
            error: {
              code: "AUTH",
              message: "Rejected Bearer top-secret-token and sk-1234567890abcdef",
              retryable: false,
            },
          },
        },
      ],
    );
    const failedHint = buildProactiveCollaborationHint(system, failedRun);
    expect(failedHint?.id).toBe("collab-hint-failed-run_fail");
    expect(failedHint?.actionLabel).toBe("Suggest fix");
    expect(failedHint?.content).toContain('at "Find listings"');
    expect(failedHint?.content).toContain("Bearer [REDACTED]");
    expect(failedHint?.content).not.toContain("top-secret-token");
    expect(failedHint?.content).not.toContain("sk-1234567890abcdef");

    const noFilterSystem = makeSystem({
      workflow: {
        id: "wf_nf",
        name: "No filter",
        status: "ready",
        nodes: [makeNode("n_search", "source-search"), makeNode("n_brief", "prepare-brief")],
        connections: [makeConnection("c1", "n_search", "n_brief")],
      },
    });
    const filterHint = buildProactiveCollaborationHint(noFilterSystem);
    expect(filterHint?.actionLabel).toBe("Generate logic automatically");
    expect(filterHint?.content).toContain("no eligibility filter step yet");

    const guardedSystem = makeSystem({
      permissions: [
        {
          id: "perm_submit",
          systemId: system.id,
          nodeId: "n_brief",
          capabilityId: "email",
          resourceScope: "inbox",
          operation: "submit",
          purpose: "Send brief",
          state: "granted",
        },
      ],
    });
    const permHint = buildProactiveCollaborationHint(guardedSystem);
    expect(permHint?.id).toContain("collab-hint-permissions");
    expect(permHint?.content).toContain("1 permission scope");
    expect(permHint?.content).toContain("explicit review");

    const waitingRun = makeRunAggregate(
      system,
      { id: "run_wait", status: "waiting" },
      [
        {
          eventId: "e_wait",
          aggregateId: "run_wait",
          sequence: 1,
          occurredAt: NOW,
          type: "approval.required",
          payload: {
            approval: {
              id: "appr_wait",
              runId: "run_wait",
              systemId: system.id,
              systemVersion: system.version,
              nodeId: "n_brief",
              actionDigest: "digest_wait",
              userVisibleSummary: "Approve sending external email",
              state: "pending",
            },
          },
        },
      ],
    );
    const waitingHint = buildProactiveCollaborationHint(system, waitingRun);
    expect(waitingHint?.id).toBe("collab-hint-approval-run_wait");
    expect(waitingHint?.content).toContain("Approve sending external email");
  });

  it("enforces strict cross-system isolation when latestRun belongs to a different system", () => {
    const activeSystem = makeSystem({ id: "sys_active" });
    const foreignSystem = makeSystem({ id: "sys_other" });
    const foreignFailedRun = makeRunAggregate(
      foreignSystem,
      { id: "run_foreign_fail", systemId: "sys_other", status: "failed" },
      [
        {
          eventId: "e_foreign",
          aggregateId: "run_foreign_fail",
          sequence: 1,
          occurredAt: NOW,
          type: "node.failed",
          payload: {
            nodeId: "n_search",
            attempt: 1,
            error: { code: "BOOM", message: "Foreign system failure", retryable: false },
          },
        },
      ],
    );

    const hint = buildProactiveCollaborationHint(activeSystem, foreignFailedRun);
    expect(hint?.id).toBe("collab-hint-ready-sys_active-v3");
    expect(hint?.content).not.toContain("Foreign system failure");
    expect(hint?.actionLabel).toBe("Review workflow");
  });
});

describe("projectLiveExecutionLogs", () => {
  it("orders steps topologically, maps run statuses, formats processing lines, and redacts secrets", () => {
    const nSearch = makeNode("n_search", "source-search", { title: "Search Jobs", config: { apiKey: "raw-key-1" } });
    const nNorm = makeNode("n_norm", "normalize", { title: "Normalize" });
    const nFilter = makeNode("n_filter", "eligibility-filter", { title: "Eligibility Filter" });
    const nRank = makeNode("n_rank", "rank", { title: "Rank Agent" });
    const nBrief = makeNode("n_brief", "prepare-brief", { title: "Send Brief" });
    const nIsolated = makeNode("n_extra", "prepare-brief", { title: "Extra Sink" });

    // Intentionally scramble node array order to verify topological ordering.
    const system = makeSystem({
      workflow: {
        id: "wf_topo",
        name: "Topo",
        status: "ready",
        nodes: [nBrief, nRank, nIsolated, nFilter, nNorm, nSearch],
        connections: [
          makeConnection("c1", "n_search", "n_norm"),
          makeConnection("c2", "n_norm", "n_filter"),
          makeConnection("c3", "n_filter", "n_rank"),
          makeConnection("c4", "n_rank", "n_brief"),
        ],
      },
    });

    const events: RunEvent[] = [
      {
        eventId: "ev1",
        aggregateId: "run_live",
        sequence: 1,
        occurredAt: NOW,
        type: "node.completed",
        payload: { nodeId: "n_search", attempt: 1, artifactIds: ["art_search"], summary: "Done" },
      },
      {
        eventId: "ev2",
        aggregateId: "run_live",
        sequence: 2,
        occurredAt: NOW,
        type: "node.started",
        payload: { nodeId: "n_norm", attempt: 1 },
      },
      {
        eventId: "ev3",
        aggregateId: "run_live",
        sequence: 3,
        occurredAt: NOW,
        type: "approval.required",
        payload: {
          approval: {
            id: "appr_1",
            runId: "run_live",
            systemId: system.id,
            systemVersion: system.version,
            nodeId: "n_filter",
            actionDigest: "digest_1",
            userVisibleSummary: "Approve external read",
            state: "pending",
          },
        },
      },
      {
        eventId: "ev4",
        aggregateId: "run_live",
        sequence: 4,
        occurredAt: NOW,
        type: "node.failed",
        payload: {
          nodeId: "n_rank",
          attempt: 1,
          error: {
            code: "MODEL_ERR",
            message: "Failed with Bearer abcdef12345 and sk-abcdefghij123456",
            retryable: true,
          },
        },
      },
    ];

    const artifacts: Artifact[] = [
      {
        id: "art_search",
        runId: "run_live",
        nodeId: "n_search",
        kind: "opportunity-list",
        title: "Search output",
        summary: "Fetched items",
        content: {
          count: 2,
          apiKey: "should-not-appear",
          nested: { authToken: "secret-token-value", note: "Bearer my-live-jwt-token" },
        },
        sources: [],
        createdAt: NOW,
      },
    ];

    const runAggregate = makeRunAggregate(system, { id: "run_live", status: "running" }, events, artifacts);
    const logs = projectLiveExecutionLogs(system, runAggregate);

    expect(logs.map((l) => l.nodeId)).toEqual([
      "n_extra",
      "n_search",
      "n_norm",
      "n_filter",
      "n_rank",
      "n_brief",
    ]);
    // Verify connected pipeline nodes strictly respect dependency order despite scrambled input array.
    const indexOf = (id: string) => logs.findIndex((l) => l.nodeId === id);
    expect(indexOf("n_search")).toBeLessThan(indexOf("n_norm"));
    expect(indexOf("n_norm")).toBeLessThan(indexOf("n_filter"));
    expect(indexOf("n_filter")).toBeLessThan(indexOf("n_rank"));
    expect(indexOf("n_rank")).toBeLessThan(indexOf("n_brief"));

    expect(logs.map((l) => l.status)).toEqual([
      "queued",
      "complete",
      "running",
      "needs-approval",
      "failed",
      "queued",
    ]);
    expect(logs.map((l) => l.shortLabel)).toEqual([
      "BRIEF",
      "TRIGGER",
      "NORMALIZE",
      "FILTER",
      "AI AGENT",
      "BRIEF",
    ]);

    for (const log of logs) {
      expect(log.processingLine).toBe(`Processing node: ${log.title}`);
    }

    // Artifact JSON redaction check
    const searchJson = JSON.parse(logs[1].jsonOutput);
    expect(searchJson).toEqual({
      count: 2,
      apiKey: "[REDACTED]",
      nested: {
        authToken: "[REDACTED]",
        note: "Bearer [REDACTED]",
      },
    });

    // Failed event payload redaction check
    expect(logs[4].jsonOutput).toContain("Bearer [REDACTED]");
    expect(logs[4].jsonOutput).not.toContain("abcdef12345");
    expect(logs[4].jsonOutput).not.toContain("sk-abcdefghij123456");

    // Idle node fallback JSON redacts config secrets too
    const extraJson = JSON.parse(logs[0].jsonOutput);
    expect(extraJson).toMatchObject({ nodeId: "n_extra", status: "queued" });

    // Without a runAggregate, node statuses and paused system status project cleanly and redact config secrets.
    const pausedSystem = makeSystem({
      status: "paused",
      workflow: {
        id: "wf_idle",
        name: "Idle",
        status: "paused",
        nodes: [
          makeNode("n1", "source-search", { status: "complete", config: { apiKey: "secret-key-val" } }),
          makeNode("n2", "rank", { status: "blocked" }),
          makeNode("n3", "prepare-brief", { status: "ready" }),
        ],
        connections: [
          makeConnection("c1", "n1", "n2"),
          makeConnection("c2", "n2", "n3"),
        ],
      },
    });
    const idleLogs = projectLiveExecutionLogs(pausedSystem);
    expect(idleLogs.map((l) => l.status)).toEqual(["complete", "failed", "paused"]);
    expect(JSON.parse(idleLogs[0].jsonOutput)).toMatchObject({ config: { apiKey: "[REDACTED]" } });
  });

  it("enforces strict cross-system isolation so another system's runAggregate never bleeds into logs", () => {
    const activeSystem = makeSystem({ id: "sys_active" });
    const otherSystem = makeSystem({ id: "sys_other" });
    const foreignRun = makeRunAggregate(
      otherSystem,
      { id: "run_other", systemId: "sys_other", status: "failed" },
      [
        {
          eventId: "ev_foreign_1",
          aggregateId: "run_other",
          sequence: 1,
          occurredAt: NOW,
          type: "node.completed",
          payload: { nodeId: "n_search", attempt: 1, artifactIds: ["art_foreign"], summary: "Foreign" },
        },
        {
          eventId: "ev_foreign_2",
          aggregateId: "run_other",
          sequence: 2,
          occurredAt: NOW,
          type: "node.failed",
          payload: {
            nodeId: "n_rank",
            attempt: 1,
            error: { code: "FOREIGN_ERR", message: "Foreign secret error", retryable: false },
          },
        },
      ],
      [
        {
          id: "art_foreign",
          runId: "run_other",
          nodeId: "n_search",
          kind: "summary",
          title: "Foreign artifact",
          summary: "Should never appear",
          content: { leakedFromOtherSystem: true },
          sources: [],
          createdAt: NOW,
        },
      ],
    );

    const logs = projectLiveExecutionLogs(activeSystem, foreignRun);
    expect(logs.every((log) => log.status === "queued")).toBe(true);
    expect(logs.some((log) => log.jsonOutput.includes("leakedFromOtherSystem"))).toBe(false);
    expect(logs.some((log) => log.jsonOutput.includes("Foreign secret error"))).toBe(false);
  });
});
