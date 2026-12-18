import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type {
  Approval,
  Artifact,
  BuildAggregate,
  Connection,
  ISODateTime,
  NodeKind,
  PermissionOperation,
  RunAggregate,
  RunEvent,
  System,
  WorkflowNode,
} from "../../domain/contracts";
import { runLiveWorkflow, type LiveRunnerDeps } from "../../domain/live-runner";
import { runMockWorkflow } from "../../domain/orchestrator";
import { createBuildAggregate, createDemoSystem, createOpportunityPlan, planBuildEvents } from "../../domain/planner";
import { patchSystemNode, reduceBuildEvent } from "../../domain/reducer";
import { validateSystem } from "../../domain/validator";
import { createRepositories } from "../../persistence/repositories";
import { AppShell } from "../../shell/AppShell";
import { BuildWorkspace } from "../build/BuildWorkspace";
import {
  addAgentToolToConfig,
  buildProactiveCollaborationHint,
  projectLiveExecutionLogs,
  readNodeEditorMetadata,
  removeAgentToolFromConfig,
  resolveNodeVisualRole,
} from "../build/build-helpers";
import { parseWorkflowJsonInput, serializeSystemToJson } from "../opencode/workflow-plan";
import { SettingsScreen } from "../settings/SettingsScreen";
import { SystemsWorkspace } from "../systems/SystemsWorkspace";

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
    inputs: overrides.inputs ?? (kind === "source-search" ? [] : [{ id: `${id}-in`, label: "In", dataType: "opportunity-list" }]),
    outputs: overrides.outputs ?? [{ id: `${id}-out`, label: "Out", dataType: kind === "prepare-brief" ? "brief" : "opportunity-list" }],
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

function makeReadySystem(overrides: Partial<System> = {}): System {
  const base = createDemoSystem("Find remote Python internships", { now: () => NOW });
  const nodes = createOpportunityPlan(base);
  const build = createBuildAggregate(base, "build_probe");
  const ready = planBuildEvents(base, build.id, { nodes, now: () => NOW }).reduce(reduceBuildEvent, build).system;
  return { ...ready, ...overrides };
}

describe("Challenger Area 1: Schema & Serialization Backwards Compatibility", () => {
  it("preserves new WorkflowNode.config metadata through serialize -> parse -> validate -> runMockWorkflow", async () => {
    const base = makeReadySystem();
    const enrichedNodes = base.workflow.nodes.map((node, index) => {
      if (node.kind === "rank") {
        return {
          ...node,
          config: {
            ...node.config,
            nodeRole: "agent" as const,
            chatModel: "GPT-4o",
            maxIterations: 25,
            memoryLimit: "128k tokens",
            agentTools: [
              { id: "tool-web-search", label: "Web search", kind: "search" },
              { id: "tool-calc", label: "Calculator", kind: "calculator" },
            ],
          },
        };
      }
      return {
        ...node,
        config: {
          ...node.config,
          nodeRole: index === 0 ? ("trigger" as const) : ("action" as const),
          chatModel: "Claude 3.5 Sonnet",
          maxIterations: 12,
          memoryLimit: "64k tokens",
        },
      };
    });
    const enrichedSystem: System = {
      ...base,
      workflow: { ...base.workflow, nodes: enrichedNodes },
    };

    const json = serializeSystemToJson(enrichedSystem);
    const parsed = parseWorkflowJsonInput(json);

    expect(parsed.importedSystem).toEqual(enrichedSystem);
    expect(parsed.steps).toHaveLength(5);
    expect(parsed.steps[3].config).toMatchObject({
      nodeRole: "agent",
      chatModel: "GPT-4o",
      maxIterations: 25,
      memoryLimit: "128k tokens",
      agentTools: [
        { id: "tool-web-search", label: "Web search", kind: "search" },
        { id: "tool-calc", label: "Calculator", kind: "calculator" },
      ],
    });

    expect(validateSystem(enrichedSystem)).toEqual({ valid: true, errors: [] });

    const emissions = [];
    for await (const emission of runMockWorkflow(enrichedSystem, { runId: "run_enriched", now: () => NOW })) {
      emissions.push(emission);
    }
    expect(emissions.at(-1)?.event.type).toBe("run.completed");
  });

  it("maintains full backwards compatibility with legacy schemaVersion:1 systems lacking editor metadata", async () => {
    const legacySystem = makeReadySystem();
    for (const node of legacySystem.workflow.nodes) {
      expect(node.config.nodeRole).toBeUndefined();
      expect(node.config.agentTools).toBeUndefined();
      expect(node.config.chatModel).toBeUndefined();
      expect(node.config.maxIterations).toBeUndefined();
      expect(node.config.memoryLimit).toBeUndefined();
    }

    const parsed = parseWorkflowJsonInput(serializeSystemToJson(legacySystem));
    expect(parsed.steps).toHaveLength(5);
    expect(validateSystem(legacySystem)).toEqual({ valid: true, errors: [] });

    const rankNode = legacySystem.workflow.nodes[3];
    expect(resolveNodeVisualRole(rankNode, legacySystem.workflow.nodes)).toBe("agent");
    expect(readNodeEditorMetadata(rankNode)).toMatchObject({
      chatModel: "opencode/big-pickle",
      maxIterations: 10,
      memoryLimit: "50k tokens",
    });

    const emissions = [];
    for await (const emission of runMockWorkflow(legacySystem, { runId: "run_legacy", now: () => NOW })) {
      emissions.push(emission);
    }
    expect(emissions.at(-1)?.event.type).toBe("run.completed");
  });
});

describe("Challenger Area 2: Fail-Closed Permission & Secret Boundaries", () => {
  it.each(["write", "submit", "spend", "delete"] as PermissionOperation[])(
    "fails closed on consequential operation '%s' in both runMockWorkflow and runLiveWorkflow even when permission state is 'granted'",
    async (operation) => {
      const base = makeReadySystem();
      const targetNode = base.workflow.nodes[4];
      const permission = {
        id: `perm_${operation}`,
        systemId: base.id,
        nodeId: targetNode.id,
        capabilityId: `cap-${operation}`,
        resourceScope: `target-${operation}`,
        operation,
        purpose: `Perform ${operation}`,
        state: "granted" as const,
      };
      const guarded: System = {
        ...base,
        permissions: [permission],
        workflow: {
          ...base.workflow,
          nodes: base.workflow.nodes.map((n) =>
            n.id === targetNode.id ? { ...n, permissionIds: [permission.id] } : n,
          ),
        },
      };

      const mockEmissions = [];
      for await (const emission of runMockWorkflow(guarded, { runId: `run_mock_${operation}`, now: () => NOW })) {
        mockEmissions.push(emission);
      }
      expect(mockEmissions.at(-1)?.event.type).toBe("approval.required");
      expect(mockEmissions.some((e) => e.event.type === "run.completed")).toBe(false);

      const liveDeps: LiveRunnerDeps = {
        fetchSources: async () => ({
          fetchedAt: NOW,
          warnings: [],
          items: [{ id: "i1", title: "Item 1", url: "https://example.org/1" }],
        }),
        completePrompt: async () => JSON.stringify({ keepIds: ["i1"], ranked: [{ id: "i1", score: 1 }] }),
      };
      const liveEmissions = [];
      for await (const emission of runLiveWorkflow(guarded, liveDeps, { runId: `run_live_${operation}`, now: () => NOW })) {
        liveEmissions.push(emission);
      }
      expect(liveEmissions.at(-1)?.event.type).toBe("approval.required");
      expect(liveEmissions.some((e) => e.event.type === "run.completed")).toBe(false);
    },
  );

  it("renders fail-closed approval banner and unchecked Active switch when workflow has pending/consequential permissions", () => {
    const base = makeReadySystem();
    const targetNode = base.workflow.nodes[4];
    const permission = {
      id: "perm_submit_ui",
      systemId: base.id,
      nodeId: targetNode.id,
      capabilityId: "cap-submit",
      resourceScope: "outbox",
      operation: "submit" as const,
      purpose: "Submit application",
      state: "requested" as const,
    };
    const sys: System = {
      ...base,
      permissions: [permission],
      workflow: {
        ...base.workflow,
        nodes: base.workflow.nodes.map((n) =>
          n.id === targetNode.id ? { ...n, permissionIds: [permission.id], status: "needs-approval" } : n,
        ),
      },
    };
    const build: BuildAggregate = {
      id: "b_perm",
      systemId: sys.id,
      status: "ready",
      lastSequence: 0,
      appliedEventIds: [],
      system: sys,
    };

    const html = renderToStaticMarkup(
      createElement(BuildWorkspace, {
        build,
        selectedNodeId: targetNode.id,
        saving: false,
        running: false,
        hasUnsavedChanges: false,
        workflowActive: false,
        onGenerate: () => {},
        onSelectNode: () => {},
        onEditNode: () => {},
        onSuggestNodeEdit: () => null,
        onMoveNode: () => {},
        onSave: () => {},
        onRun: () => {},
        onOpenActivity: () => {},
        onToggleActive: () => {},
        onApprovePermission: () => {},
        onDenyPermission: () => {},
      }),
    );

    expect(html).toContain("ACTION PERMISSION");
    expect(html).toContain("Approve for this run");
    expect(html).toContain("Deny");
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="false"');
  });

  it("redacts secrets in projectLiveExecutionLogs across artifact content, events, and node config", () => {
    const base = makeReadySystem();
    const nodesWithSecrets = base.workflow.nodes.map((node, index) =>
      index === 0
        ? {
            ...node,
            config: {
              ...node.config,
              apiKey: "sk-live-secret-1234567890",
              authToken: "Bearer my-jwt-secret-token",
              secretValue: "top-secret-password",
            },
          }
        : node,
    );
    const sys: System = { ...base, workflow: { ...base.workflow, nodes: nodesWithSecrets } };

    const idleLogs = projectLiveExecutionLogs(sys);
    expect(idleLogs[0].jsonOutput).not.toContain("sk-live-secret-1234567890");
    expect(idleLogs[0].jsonOutput).not.toContain("my-jwt-secret-token");
    expect(idleLogs[0].jsonOutput).not.toContain("top-secret-password");

    const events: RunEvent[] = [
      {
        eventId: "ev1",
        aggregateId: "run_sec",
        sequence: 1,
        occurredAt: NOW,
        type: "node.failed",
        payload: {
          nodeId: sys.workflow.nodes[1].id,
          attempt: 1,
          error: {
            code: "HTTP_401",
            message: "Unauthorized with Bearer super-secret-jwt and sk-proj-abcdef123456",
            retryable: false,
          },
        },
      },
    ];
    const artifacts: Artifact[] = [
      {
        id: "art1",
        runId: "run_sec",
        nodeId: sys.workflow.nodes[0].id,
        kind: "summary",
        title: "Search",
        summary: "Done",
        content: {
          password: "pw-value",
          nested: { private_key: "pem-body", note: "Bearer token-xyz-999" },
        },
        sources: [],
        createdAt: NOW,
      },
    ];
    const runAgg: RunAggregate = {
      run: {
        id: "run_sec",
        systemId: sys.id,
        systemVersion: sys.version,
        status: "failed",
        startedAt: NOW,
        completedAt: NOW,
        lastSequence: 1,
        artifactIds: ["art1"],
      },
      system: sys,
      events,
      artifacts,
    };

    const runLogs = projectLiveExecutionLogs(sys, runAgg);
    const allLogText = runLogs.map((l) => l.jsonOutput).join("\n");
    expect(allLogText).not.toContain("super-secret-jwt");
    expect(allLogText).not.toContain("sk-proj-abcdef123456");
    expect(allLogText).not.toContain("pw-value");
    expect(allLogText).not.toContain("pem-body");
    expect(allLogText).not.toContain("token-xyz-999");

    const hint = buildProactiveCollaborationHint(sys, runAgg);
    expect(hint?.content).not.toContain("super-secret-jwt");
    expect(hint?.content).not.toContain("sk-proj-abcdef123456");
  });

  it("redacts secrets in serializeSystemToJson, BrowserRepositoryStore persistence, and projectLiveExecutionLogs (D2 fix)", async () => {
    const base = makeReadySystem();
    const sys: System = {
      ...base,
      workflow: {
        ...base.workflow,
        nodes: base.workflow.nodes.map((node, index) =>
          index === 0
            ? {
                ...node,
                config: {
                  ...node.config,
                  apiKey: "sk-live-secret-1234567890",
                  authToken: "Bearer my-jwt-secret-token",
                  bearerToken: "tok-compound-secret",
                  note: "Inline sk-inline-secret-123456 and ghp_githubsecret12345",
                  url: "https://api.example.com/feed?api_key=querysecret123&token=qtok456",
                },
              }
            : node,
        ),
      },
    };

    const exported = serializeSystemToJson(sys);
    expect(exported).not.toContain("sk-live-secret-1234567890");
    expect(exported).not.toContain("my-jwt-secret-token");
    expect(exported).not.toContain("tok-compound-secret");
    expect(exported).not.toContain("sk-inline-secret-123456");
    expect(exported).not.toContain("ghp_githubsecret12345");
    expect(exported).not.toContain("querysecret123");
    expect(exported).not.toContain("qtok456");

    const map = new Map<string, string>();
    const repos = await createRepositories({
      backend: "browser",
      storage: {
        getItem: (k) => map.get(k) ?? null,
        setItem: (k, v) => { map.set(k, v); },
      },
      now: () => NOW,
    });
    const savedVer = await repos.systemRepository.saveSystem(sys);
    const runObj = {
      id: "run_d2",
      systemId: sys.id,
      systemVersion: savedVer.version,
      status: "running" as const,
      startedAt: NOW,
      lastSequence: 0,
      artifactIds: [],
    };
    await repos.runRepository.saveRun(runObj, savedVer);
    await repos.runRepository.appendRunEmission({
      eventId: "ev_d2",
      aggregateId: "run_d2",
      sequence: 1,
      occurredAt: NOW,
      type: "node.failed",
      payload: {
        nodeId: sys.workflow.nodes[0].id,
        attempt: 1,
        error: {
          code: "ERR",
          message: "Failed with Bearer secret-run-jwt and https://x.test?token=runqtok",
          retryable: false,
        },
      },
    });
    const rawStorage = map.get("magtar.local.v1") ?? "";
    expect(rawStorage).not.toContain("sk-live-secret-1234567890");
    expect(rawStorage).not.toContain("my-jwt-secret-token");
    expect(rawStorage).not.toContain("tok-compound-secret");
    expect(rawStorage).not.toContain("sk-inline-secret-123456");
    expect(rawStorage).not.toContain("ghp_githubsecret12345");
    expect(rawStorage).not.toContain("querysecret123");
    expect(rawStorage).not.toContain("qtok456");
    expect(rawStorage).not.toContain("secret-run-jwt");
    expect(rawStorage).not.toContain("runqtok");

    const logs = projectLiveExecutionLogs(sys);
    expect(logs[0].jsonOutput).not.toContain("querysecret123");
    expect(logs[0].jsonOutput).not.toContain("qtok456");
    expect(logs[0].jsonOutput).not.toContain("ghp_githubsecret12345");

    const settingsDesktopHtml = renderToStaticMarkup(
      createElement(SettingsScreen, {
        selectedProvider: "opencode-acp",
        compatibleSettings: { endpoint: "http://127.0.0.1:11434/v1", model: "" },
        apiKeyConfigured: true,
        desktopCredentialStore: true,
        openCodeConnected: false,
        openCodeBusy: false,
        openCodeLabel: "Big Pickle",
        openCodeNotice: "",
        onBack: () => {},
        onSelectProvider: () => {},
        onSaveCompatibleSettings: async () => {},
        onSaveApiKey: async () => {},
        onRemoveApiKey: async () => {},
        onTestCompatible: async () => "",
        onConnectOpenCode: async () => {},
        onDisconnectOpenCode: async () => {},
      }),
    );
    expect(settingsDesktopHtml).toContain('type="password"');
    expect(settingsDesktopHtml).toContain("never in browser localStorage");

    const settingsBrowserHtml = renderToStaticMarkup(
      createElement(SettingsScreen, {
        selectedProvider: "opencode-acp",
        compatibleSettings: { endpoint: "http://127.0.0.1:11434/v1", model: "" },
        apiKeyConfigured: false,
        desktopCredentialStore: false,
        openCodeConnected: false,
        openCodeBusy: false,
        openCodeLabel: "Big Pickle",
        openCodeNotice: "",
        onBack: () => {},
        onSelectProvider: () => {},
        onSaveCompatibleSettings: async () => {},
        onSaveApiKey: async () => {},
        onRemoveApiKey: async () => {},
        onTestCompatible: async () => "",
        onConnectOpenCode: async () => {},
        onDisconnectOpenCode: async () => {},
      }),
    );
    expect(settingsBrowserHtml).toContain("API keys require Magtar Desktop or the local runtime");
  });
});

describe("Challenger Area 3: Boundary & State Corruption Edge Cases", () => {
  it("sanitizes invalid maxIterations (0, -1, 101, 'abc', 1.5, NaN, Infinity) cleanly", () => {
    const cases: Array<{ raw: unknown; expected: number }> = [
      { raw: 0, expected: 10 },
      { raw: -1, expected: 10 },
      { raw: 101, expected: 100 },
      { raw: "abc", expected: 10 },
      { raw: 1.5, expected: 10 },
      { raw: Number.NaN, expected: 10 },
      { raw: Number.POSITIVE_INFINITY, expected: 10 },
      { raw: 1, expected: 1 },
      { raw: 100, expected: 100 },
    ];
    for (const testCase of cases) {
      const node = makeNode("n_iter", "normalize", {
        config: { maxIterations: testCase.raw as never },
      });
      expect(readNodeEditorMetadata(node).maxIterations).toBe(testCase.expected);
    }
  });

  it("handles duplicate tool names, empty tool names, and removing all tools without corrupting config or role", () => {
    const initial = { query: "rust jobs", limit: 5 };
    const withEmpty = addAgentToolToConfig(initial, "   ", "custom");
    expect(withEmpty).toEqual(initial);

    const first = addAgentToolToConfig(initial, "Web search", "search");
    const dup = addAgentToolToConfig(first, "Web search", "search");
    const tools = dup.agentTools as Array<{ id: string; label: string }>;
    expect(tools).toHaveLength(2);
    expect(tools[0].id).toBe("tool-web-search");
    expect(tools[1].id).toBe("tool-web-search-2");

    const afterRemoveOne = removeAgentToolFromConfig(dup, "tool-web-search");
    const afterRemoveAll = removeAgentToolFromConfig(afterRemoveOne, "tool-web-search-2");
    expect(afterRemoveAll).toEqual({ query: "rust jobs", limit: 5, agentTools: [] });

    const nodeWithClearedTools = makeNode("n_rank", "rank", { config: afterRemoveAll });
    expect(resolveNodeVisualRole(nodeWithClearedTools, [nodeWithClearedTools])).toBe("agent");
    expect(readNodeEditorMetadata(nodeWithClearedTools).agentTools).toEqual([]);
  });

  it("handles empty (0-node), disconnected, dangling-connection, and cyclic workflows without infinite loops or missing nodes", () => {
    const empty = makeReadySystem({
      workflow: { id: "wf_0", name: "Empty", status: "draft", nodes: [], connections: [] },
    });
    expect(projectLiveExecutionLogs(empty)).toEqual([]);
    expect(buildProactiveCollaborationHint(empty)).toBeNull();
    expect(validateSystem(empty).valid).toBe(false);

    const n1 = makeNode("n1", "source-search", { title: "N1" });
    const n2 = makeNode("n2", "normalize", { title: "N2" });
    const n3 = makeNode("n3", "rank", { title: "N3" });
    const n4 = makeNode("n4", "prepare-brief", { title: "N4" });

    const cyclicDisconnected = makeReadySystem({
      workflow: {
        id: "wf_cyc",
        name: "Cyclic + Disconnected",
        status: "draft",
        nodes: [n1, n2, n3, n4],
        connections: [
          makeConnection("c1", "n1", "n2"),
          makeConnection("c2", "n2", "n1"),
          makeConnection("c3", "n3", "n3"),
          makeConnection("c4", "n4", "nonexistent_node"),
        ],
      },
    });

    const logs = projectLiveExecutionLogs(cyclicDisconnected);
    expect(logs).toHaveLength(4);
    expect(logs.map((l) => l.nodeId).sort()).toEqual(["n1", "n2", "n3", "n4"]);
    expect(validateSystem(cyclicDisconnected).valid).toBe(false);
  });

  it("enforces cross-system isolation in buildProactiveCollaborationHint, projectLiveExecutionLogs, and BuildWorkspace", () => {
    const sysA = makeReadySystem({ id: "sys_A", name: "System A" });
    const sysB = makeReadySystem({ id: "sys_B", name: "System B" });

    const foreignApproval: Approval = {
      id: "appr_B",
      runId: "run_B",
      systemId: "sys_B",
      systemVersion: 1,
      nodeId: sysB.workflow.nodes[4].id,
      actionDigest: "digest_B",
      userVisibleSummary: "Foreign B secret approval summary",
      state: "pending",
    };

    const foreignRunB: RunAggregate = {
      run: {
        id: "run_B",
        systemId: "sys_B",
        systemVersion: 1,
        status: "waiting",
        startedAt: NOW,
        lastSequence: 1,
        artifactIds: ["art_B"],
      },
      system: sysB,
      events: [
        {
          eventId: "ev_B",
          aggregateId: "run_B",
          sequence: 1,
          occurredAt: NOW,
          type: "approval.required",
          payload: { approval: foreignApproval },
        },
      ],
      artifacts: [
        {
          id: "art_B",
          runId: "run_B",
          nodeId: sysB.workflow.nodes[0].id,
          kind: "summary",
          title: "Foreign B artifact",
          summary: "B output",
          content: { leakedFromB: true },
          sources: [],
          createdAt: NOW,
        },
      ],
    };

    const hintForA = buildProactiveCollaborationHint(sysA, foreignRunB, [
      { id: "imp_B", title: "Foreign B upgrade", rationale: "B only", targetNodeId: sysB.workflow.nodes[0].id },
    ]);
    expect(hintForA?.content).not.toContain("Foreign B");

    const logsForA = projectLiveExecutionLogs(sysA, foreignRunB);
    expect(logsForA.every((l) => l.status === "queued")).toBe(true);
    expect(logsForA.some((l) => l.jsonOutput.includes("leakedFromB"))).toBe(false);

    const buildA: BuildAggregate = {
      id: "build_A",
      systemId: sysA.id,
      status: "ready",
      lastSequence: 0,
      appliedEventIds: [],
      system: sysA,
    };
    const buildHtml = renderToStaticMarkup(
      createElement(BuildWorkspace, {
        build: buildA,
        selectedNodeId: null,
        saving: false,
        running: false,
        hasUnsavedChanges: false,
        latestRun: foreignRunB,
        runs: [foreignRunB.run],
        improvements: [{ id: "imp_B", title: "Foreign B upgrade", rationale: "B only" }],
        onGenerate: () => {},
        onSelectNode: () => {},
        onEditNode: () => {},
        onSuggestNodeEdit: () => null,
        onMoveNode: () => {},
        onSave: () => {},
        onRun: () => {},
        onOpenActivity: () => {},
      }),
    );
    expect(buildHtml).not.toContain("Foreign B upgrade");
    expect(buildHtml).not.toContain("leakedFromB");

    // D3 fix: SystemsWorkspace must also strictly scope latestRun and improvements to selectedSystem.id
    const systemsHtml = renderToStaticMarkup(
      createElement(SystemsWorkspace, {
        systems: [sysA, sysB],
        selectedSystemId: sysA.id,
        latestRun: foreignRunB,
        schedulesBySystemId: {},
        runningSystemId: null,
        chatBySystemId: {},
        chatBusy: false,
        improvements: [{ id: "imp_B", title: "Foreign B upgrade", rationale: "B only" }],
        analyzingImprovements: false,
        onSelectSystem: () => {},
        onRunNow: () => {},
        onToggleKeepRunning: () => {},
        onStopSystem: () => {},
        onOpenInBuild: () => {},
        onSendChat: () => {},
        onSuggestUpgrades: () => {},
        onApplyUpgrade: () => {},
      }),
    );
    expect(systemsHtml).not.toContain("WAITING");
    expect(systemsHtml).not.toContain("Foreign B upgrade");
    expect(systemsHtml).toContain("No run output yet.");
  });

  it("supports replacing node config on Advanced JSON edits (D5 fix) and aligns 2-node rank metadata (D6 fix)", () => {
    const sys = makeReadySystem();
    const rankNode = sys.workflow.nodes[3]; // has config.limit = 10
    expect(rankNode.config.limit).toBe(10);

    // D5: replaceConfig: true allows deleting keys via Advanced JSON
    const replaced = patchSystemNode(sys, rankNode.id, {
      config: { prioritize: ["python"], chatModel: "GPT-4o", maxIterations: 10, memoryLimit: "50k tokens" },
      replaceConfig: true,
    });
    expect(replaced.workflow.nodes[3].config.limit).toBeUndefined();

    // Default patchSystemNode without replaceConfig continues to merge for scoped AI patches
    const merged = patchSystemNode(sys, rankNode.id, { config: { chatModel: "GPT-4o" } });
    expect(merged.workflow.nodes[3].config.limit).toBe(10);
    expect(merged.workflow.nodes[3].config.chatModel).toBe("GPT-4o");

    // D6: 2-node workflow rank node resolves to "action" and produces no starter tools when allNodes is passed
    const searchNode = makeNode("n_s", "source-search");
    const twoNodeRank = makeNode("n_r", "rank");
    const briefNode = makeNode("n_b", "prepare-brief");
    expect(resolveNodeVisualRole(twoNodeRank, [searchNode, twoNodeRank])).toBe("action");
    expect(readNodeEditorMetadata(twoNodeRank, undefined, [searchNode, twoNodeRank]).agentTools).toEqual([]);
    expect(resolveNodeVisualRole(twoNodeRank, [searchNode, twoNodeRank, briefNode])).toBe("agent");
    expect(readNodeEditorMetadata(twoNodeRank, undefined, [searchNode, twoNodeRank, briefNode]).agentTools.length).toBeGreaterThan(0);
  });

  it("renders AppShell with schedules section and empty BuildWorkspace (0 nodes) cleanly", () => {
    const emptySys = makeReadySystem({
      status: "draft",
      workflow: { id: "wf_empty", name: "Empty", status: "draft", nodes: [], connections: [] },
    });
    const emptyBuild: BuildAggregate = {
      id: "b_empty",
      systemId: emptySys.id,
      status: "draft",
      lastSequence: 0,
      appliedEventIds: [],
      system: emptySys,
    };

    const buildEmptyHtml = renderToStaticMarkup(
      createElement(BuildWorkspace, {
        build: emptyBuild,
        selectedNodeId: null,
        saving: false,
        running: false,
        hasUnsavedChanges: true,
        onGenerate: () => {},
        onSelectNode: () => {},
        onEditNode: () => {},
        onSuggestNodeEdit: () => null,
        onMoveNode: () => {},
        onSave: () => {},
        onRun: () => {},
        onOpenActivity: () => {},
      }),
    );
    expect(buildEmptyHtml).toContain("Your workflow will appear here.");
    expect(buildEmptyHtml).toContain("Workflow step logs will appear here");

    const shellHtml = renderToStaticMarkup(
      createElement(
        AppShell,
        {
          section: "schedules",
          systemName: "Test",
          systemStatus: "READY",
          savedSystems: [],
          chatHistoryOpen: false,
          chatThreads: [],
          activeChatThreadId: null,
          activeScheduleCount: 2,
          onSectionChange: () => {},
          onOpenSettings: () => {},
          onSelectSystem: () => {},
          onCloseChatHistory: () => {},
          onNewChat: () => {},
          onSelectChat: () => {},
          children: createElement("div", null, "Schedules content"),
        },
      ),
    );
    expect(shellHtml).toContain("Schedules");
    expect(shellHtml).toContain("2 active schedules");
    expect(shellHtml).toContain("New workflow");
  });
});
