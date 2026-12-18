import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  Approval,
  Artifact,
  BuildAggregate,
  ISODateTime,
  Run,
  RunAggregate,
  RunEvent,
  Schedule,
  System,
  SystemVersion,
} from "../../domain/contracts";
import type { ScheduleRepository } from "../../persistence/schedules";
import { AppShell } from "../../shell/AppShell";
import { ActivityPanel } from "../activity/ActivityPanel";
import { BuildWorkspace } from "../build/BuildWorkspace";
import { ChatHistoryPanel } from "../chat/ChatHistoryPanel";
import { ChatScreen } from "../chat/ChatScreen";
import type { ChatThread, ChatThreadSummary } from "../chat/chat-history";
import type { RunImprovementSuggestion } from "../opencode/workflow-modifier";
import { SchedulePanel } from "../schedules/SchedulePanel";
import { SettingsScreen } from "../settings/SettingsScreen";
import { DEFAULT_PROVIDER_PREFERENCES } from "../settings/provider-settings";
import { SystemsWorkspace } from "../systems/SystemsWorkspace";

const NOW: ISODateTime = "2026-12-17T18:00:00.000Z";

function createTestSystem(): System {
  return {
    id: "sys_demo",
    schemaVersion: 1,
    version: 3,
    name: "Internship Radar",
    goal: "Find remote Python internships",
    status: "ready",
    agents: [
      {
        id: "agent_ops",
        role: "operator",
        name: "Operator",
        purpose: "Coordinates search and ranking.",
        instructionSummary: "Stay read-only unless approved.",
      },
    ],
    workflow: {
      id: "wf_demo",
      name: "Internship Pipeline",
      status: "ready",
      nodes: [
        {
          id: "node_trigger",
          kind: "source-search",
          title: "Collect opportunities",
          purpose: "Loads matching remote listings.",
          status: "complete",
          agentId: "agent_ops",
          config: { source: "remotive", query: "python" },
          inputs: [],
          outputs: [{ id: "node_trigger-out", label: "Opportunities", dataType: "opportunity-list" }],
          permissionIds: [],
          position: { x: 40, y: 120 },
        },
        {
          id: "node_agent",
          kind: "rank",
          title: "AI Agent",
          purpose: "AI orchestration node",
          status: "running",
          agentId: "agent_ops",
          config: {
            nodeRole: "agent",
            chatModel: "opencode/big-pickle",
            maxIterations: 10,
            memoryLimit: "50k tokens",
            agentTools: [
              { id: "tool_1", label: "CRM lookup", kind: "lookup" },
              { id: "tool_2", label: "Web search", kind: "search" },
            ],
          },
          inputs: [{ id: "node_agent-in", label: "Opportunities", dataType: "opportunity-list" }],
          outputs: [{ id: "node_agent-out", label: "Ranked", dataType: "opportunity-list" }],
          permissionIds: [],
          position: { x: 340, y: 100 },
        },
        {
          id: "node_action",
          kind: "prepare-brief",
          title: "Notify admin",
          purpose: "Creates a reviewable brief.",
          status: "needs-approval",
          agentId: "agent_ops",
          config: { format: "markdown" },
          inputs: [{ id: "node_action-in", label: "Ranked", dataType: "opportunity-list" }],
          outputs: [{ id: "node_action-out", label: "Review brief", dataType: "brief" }],
          permissionIds: ["perm_notify"],
          position: { x: 680, y: 120 },
        },
      ],
      connections: [
        {
          id: "conn_1",
          sourceNodeId: "node_trigger",
          sourcePortId: "node_trigger-out",
          targetNodeId: "node_agent",
          targetPortId: "node_agent-in",
        },
        {
          id: "conn_2",
          sourceNodeId: "node_agent",
          sourcePortId: "node_agent-out",
          targetNodeId: "node_action",
          targetPortId: "node_action-in",
        },
      ],
    },
    permissions: [
      {
        id: "perm_notify",
        systemId: "sys_demo",
        nodeId: "node_action",
        capabilityId: "notify",
        resourceScope: "admin-channel",
        operation: "submit",
        purpose: "Send review summary to admin channel.",
        state: "requested",
      },
    ],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function createTestRunAggregate(system: System): RunAggregate {
  const run: Run = {
    id: "run_demo",
    systemId: system.id,
    systemVersion: system.version,
    status: "waiting",
    startedAt: NOW,
    lastSequence: 3,
    artifactIds: ["art_1"],
  };
  const events: RunEvent[] = [
    {
      eventId: "ev_1",
      aggregateId: run.id,
      sequence: 1,
      occurredAt: NOW,
      type: "run.started",
      payload: { systemId: system.id, systemVersion: system.version },
    },
    {
      eventId: "ev_2",
      aggregateId: run.id,
      sequence: 2,
      occurredAt: NOW,
      type: "node.completed",
      payload: {
        nodeId: "node_trigger",
        attempt: 1,
        artifactIds: ["art_1"],
        summary: "Fetched 4 candidate internships.",
      },
    },
    {
      eventId: "ev_3",
      aggregateId: run.id,
      sequence: 3,
      occurredAt: NOW,
      type: "node.started",
      payload: { nodeId: "node_agent", attempt: 1 },
    },
  ];
  const artifacts: Artifact[] = [
    {
      id: "art_1",
      runId: run.id,
      nodeId: "node_trigger",
      kind: "research-brief",
      title: "Opportunity Digest",
      summary: "Top remote Python internships ranked for review.",
      content: {
        markdown: "## Top Matches\n- **Civic AI Intern** — Remote",
        count: 4,
      },
      sources: [
        {
          id: "src_1",
          title: "Remotive Public Feed",
          url: "https://remotive.com",
          sourceKind: "external",
          accessedAt: NOW,
        },
      ],
      createdAt: NOW,
    },
  ];
  return { run, system, events, artifacts };
}

function createStubScheduleRepo(schedules: Schedule[]): ScheduleRepository {
  return {
    createForVersion: vi.fn(),
    listForSystem: vi.fn().mockResolvedValue(schedules),
    listDue: vi.fn().mockResolvedValue([]),
    pause: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
    recordRunStarted: vi.fn(),
  };
}

describe("UI SSR rendering across all 7 Magtar workspaces", () => {
  it("renders AppShell with all 6 navigation routes, active schedule badge, provider card, and + New workflow CTA", () => {
    const threads: ChatThreadSummary[] = [
      {
        id: "chat_1",
        title: "Remote AI internships",
        preview: "Build a workflow for remote internships",
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];
    const html = renderToStaticMarkup(
      <AppShell
        section="build"
        systemName="Internship Radar"
        systemStatus="ready"
        savedSystems={[{ id: "sys_demo", name: "Internship Radar", status: "ready", version: 3 }]}
        selectedSystemId="sys_demo"
        chatHistoryOpen={false}
        chatThreads={threads}
        activeChatThreadId="chat_1"
        selectedProvider="opencode-acp"
        openCodeConnected
        openCodeLabel="opencode/big-pickle"
        activeScheduleCount={2}
        onSectionChange={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectSystem={vi.fn()}
        onCloseChatHistory={vi.fn()}
        onNewChat={vi.fn()}
        onSelectChat={vi.fn()}
        onNewWorkflow={vi.fn()}
      >
        <div>Workspace body</div>
      </AppShell>,
    );

    expect(html).toContain("Magtar");
    expect(html).toContain("Chat");
    expect(html).toContain("Build");
    expect(html).toContain("Systems");
    expect(html).toContain("Activity");
    expect(html).toContain("Schedules");
    expect(html).toContain("Settings");
    expect(html).toContain('aria-label="2 active schedules"');
    expect(html).toContain("ACP · big-pickle");
    expect(html).toContain("New workflow");
    expect(html).toContain("WORKFLOWS / SYSTEMS");
  });

  it("renders ChatHistoryPanel and ChatScreen with Build this system CTA, permission preview pill, and composer", () => {
    const thread: ChatThread = {
      id: "chat_1",
      title: "Build internship radar",
      preview: "Build a workflow to send internship updates",
      createdAt: NOW,
      updatedAt: NOW,
      messages: [
        {
          id: "m_user",
          role: "user",
          content: "Build a workflow to send remote AI internship updates",
          createdAt: NOW,
          status: "complete",
        },
        {
          id: "m_assistant",
          role: "assistant",
          content: "Here is a 3-step workflow plan you can inspect in Build workspace.",
          createdAt: NOW,
          status: "complete",
        },
      ],
    };

    const historyHtml = renderToStaticMarkup(
      createElement(ChatHistoryPanel, {
        threads: [thread],
        activeThreadId: thread.id,
        onNewChat: vi.fn(),
        onSelectThread: vi.fn(),
        onDeleteThread: vi.fn(),
      }),
    );
    expect(historyHtml).toContain("New chat");
    expect(historyHtml).toContain("Recent chats");
    expect(historyHtml).toContain("Build internship radar");

    const chatHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        thread,
        busy: false,
        selectedProvider: "opencode-acp",
        openCodeConnected: true,
        openCodeLabel: "opencode/big-pickle",
        onSubmitMessage: vi.fn(),
        onOpenBuild: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );
    expect(chatHtml).toContain("Build this system");
    expect(chatHtml).toContain("Requires your permission review before running");
    expect(chatHtml).toContain('placeholder="Message Magtar"');
    expect(chatHtml).toContain("Send message");
  });

  it("renders BuildWorkspace top bar, segmented tabs, canvas nodes/tools, Properties panel, bottom split dock, and fail-closed approval card", () => {
    const system = createTestSystem();
    const runAgg = createTestRunAggregate(system);
    const build: BuildAggregate = {
      id: "build_demo",
      systemId: system.id,
      status: "ready",
      lastSequence: 0,
      appliedEventIds: [],
      system,
    };
    const pendingApproval: Approval = {
      id: "appr_1",
      runId: runAgg.run.id,
      systemId: system.id,
      systemVersion: system.version,
      nodeId: "node_action",
      actionDigest: "submit:admin-channel",
      userVisibleSummary: "Approve sending summary to admin channel.",
      state: "pending",
    };
    const improvements: RunImprovementSuggestion[] = [
      {
        id: "imp_1",
        title: "Add deadline filter",
        rationale: "Ensure at least 14 days remain before deadline.",
        targetNodeId: "node_agent",
      },
    ];

    const html = renderToStaticMarkup(
      createElement(BuildWorkspace, {
        build,
        selectedNodeId: "node_agent",
        saving: false,
        running: false,
        hasUnsavedChanges: true,
        pendingApproval,
        versions: [{ systemId: system.id, version: 3, savedAt: NOW, snapshot: system }],
        hasSavedVersion: true,
        executionMode: "fixture",
        latestRun: runAgg,
        runs: [runAgg.run],
        improvements,
        defaultModelLabel: "opencode/big-pickle",
        workflowActive: true,
        onToggleActive: vi.fn(),
        onGenerate: vi.fn(),
        onModifyWorkflow: vi.fn(),
        onSelectNode: vi.fn(),
        onEditNode: vi.fn(),
        onSuggestNodeEdit: vi.fn(),
        onMoveNode: vi.fn(),
        onSave: vi.fn(),
        onRun: vi.fn(),
        onOpenActivity: vi.fn(),
        onApprovePermission: vi.fn(),
        onDenyPermission: vi.fn(),
      }),
    );

    // Top workspace bar
    expect(html).toContain("Workflows");
    expect(html).toContain("Internship Radar");
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("Active");
    expect(html).toContain("Share");
    expect(html).toContain("Save");
    expect(html).toContain("More workflow actions");

    // Segmented view tabs
    expect(html).toContain('role="tablist"');
    expect(html).toContain(">Editor<");
    expect(html).toContain(">Executions");
    expect(html).toContain(">Test");

    // Fail-closed permission gate banner
    expect(html).toContain("ACTION PERMISSION");
    expect(html).toContain("Approve sending summary to admin channel.");
    expect(html).toContain("Approve for this run");
    expect(html).toContain("Deny");

    // Properties panel
    expect(html).toContain("Properties");
    expect(html).toContain("ID: node_agent");
    expect(html).toContain("NODE NAME");
    expect(html).toContain("DESCRIPTION");
    expect(html).toContain("CHAT MODEL");
    expect(html).toContain("Max Iterations");
    expect(html).toContain("Memory limit");

    // Bottom split dock: AI collaboration chat + Live execution logs
    expect(html).toContain("AI collaboration chat");
    expect(html).toContain("Update graph");
    expect(html).toContain("New graph");
    expect(html).toContain("Live execution logs");
    expect(html).toContain("Processing node:");
    expect(html).toContain("status: waiting");
    expect(html).toContain("v3");

    // ReactFlow canvas + custom MagtarNode variants (Trigger, Nested AI Agent, Action)
    expect(html).toContain("react-flow");
    expect(html).toContain("TRIGGER");
    expect(html).toContain("Collect opportunities");
    expect(html).toContain("MAIN");
    expect(html).toContain("AI AGENT TOOLS");
    expect(html).toContain("Tool #1: CRM lookup");
    expect(html).toContain("Tool #2: Web search");
    expect(html).toContain("+ Add tool");
    expect(html).toContain("ACTION");
    expect(html).toContain("Notify admin");
    expect(html).toContain('aria-label="Fit view"');
    expect(html).toContain('aria-label="Undo"');
    expect(html).toContain('aria-label="Delete selected"');
  });

  it("enforces cross-system isolation in BuildWorkspace and renders empty standby states cleanly", () => {
    const activeSystem = createTestSystem();
    const foreignSystem: System = { ...createTestSystem(), id: "sys_other", name: "Other System" };
    const foreignRun = createTestRunAggregate(foreignSystem);
    foreignRun.run.id = "run_foreign";
    foreignRun.run.status = "failed";
    foreignRun.artifacts = [
      {
        id: "art_foreign",
        runId: "run_foreign",
        nodeId: "node_trigger",
        kind: "summary",
        title: "Foreign Secret Output",
        summary: "Leaked summary",
        content: { leakedFromForeignSystem: true },
        sources: [],
        createdAt: NOW,
      },
    ];

    const isolatedHtml = renderToStaticMarkup(
      <BuildWorkspace
        build={{
          id: "build_iso",
          systemId: activeSystem.id,
          status: "ready",
          lastSequence: 0,
          appliedEventIds: [],
          system: activeSystem,
        }}
        selectedNodeId={null}
        saving={false}
        running={false}
        hasUnsavedChanges={false}
        latestRun={foreignRun}
        runs={[foreignRun.run]}
        onGenerate={vi.fn()}
        onSelectNode={vi.fn()}
        onEditNode={vi.fn()}
        onSuggestNodeEdit={vi.fn()}
        onMoveNode={vi.fn()}
        onSave={vi.fn()}
        onRun={vi.fn()}
        onOpenActivity={vi.fn()}
      />,
    );
    expect(isolatedHtml).not.toContain("leakedFromForeignSystem");
    expect(isolatedHtml).toContain("Select a node");
    expect(isolatedHtml).toContain("status: ready");
    expect(isolatedHtml).not.toContain("build-view-tab__count");

    const emptyBuildHtml = renderToStaticMarkup(
      <BuildWorkspace
        build={{
          id: "build_empty",
          systemId: "sys_empty",
          status: "draft",
          lastSequence: 0,
          appliedEventIds: [],
          system: {
            ...activeSystem,
            id: "sys_empty",
            status: "draft",
            permissions: [],
            workflow: { id: "wf_empty", name: "Empty", status: "draft", nodes: [], connections: [] },
          },
        }}
        selectedNodeId={null}
        saving={false}
        running={false}
        hasUnsavedChanges
        onGenerate={vi.fn()}
        onSelectNode={vi.fn()}
        onEditNode={vi.fn()}
        onSuggestNodeEdit={vi.fn()}
        onMoveNode={vi.fn()}
        onSave={vi.fn()}
        onRun={vi.fn()}
        onOpenActivity={vi.fn()}
      />,
    );
    expect(emptyBuildHtml).toContain("SYSTEM MAP / STANDBY");
    expect(emptyBuildHtml).toContain("Your workflow will appear here.");
  });

  it("renders AppShell chat drawer context, ChatScreen empty state, and local provider settings", () => {
    const shellChatHtml = renderToStaticMarkup(
      <AppShell
        section="chat"
        systemName="New system"
        systemStatus="draft"
        savedSystems={[]}
        chatHistoryOpen
        chatThreads={[]}
        activeChatThreadId={null}
        selectedProvider="openai-compatible"
        localModelLabel="qwen2.5-coder:14b"
        onSectionChange={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelectSystem={vi.fn()}
        onCloseChatHistory={vi.fn()}
        onNewChat={vi.fn()}
        onSelectChat={vi.fn()}
      >
        <ChatScreen
          thread={null}
          busy={false}
          selectedProvider="opencode-acp"
          openCodeConnected={false}
          onConnectOpenCode={vi.fn()}
          onSubmitMessage={vi.fn()}
          onOpenBuild={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      </AppShell>,
    );
    expect(shellChatHtml).toContain("Local · qwen2.5-coder:14b");
    expect(shellChatHtml).toContain("Recent chats");
    expect(shellChatHtml).toContain("Connect OpenCode in 1 click");
    expect(shellChatHtml).toContain("What would you like to work through?");
  });

  it("renders SystemsWorkspace, ActivityPanel, SchedulePanel, and SettingsScreen cleanly", () => {
    const system = createTestSystem();
    const runAgg = createTestRunAggregate(system);
    const systemVersion: SystemVersion = {
      systemId: system.id,
      version: system.version,
      savedAt: NOW,
      snapshot: system,
    };
    const schedule: Schedule = {
      id: "sched_1",
      systemId: system.id,
      state: "active",
      cadence: { kind: "daily", timeOfDay: "09:00" },
      timezone: "UTC",
      runtimeGuarantee: "app-open-only",
      systemVersionPolicy: { kind: "pinned", version: 3 },
      nextRunAt: NOW,
    };

    const systemsHtml = renderToStaticMarkup(
      createElement(SystemsWorkspace, {
        systems: [system],
        selectedSystemId: system.id,
        latestRun: runAgg,
        schedulesBySystemId: { [system.id]: schedule },
        runningSystemId: null,
        chatBySystemId: {},
        chatBusy: false,
        improvements: [{ id: "imp_1", title: "Tighten criteria", rationale: "Filter out expired roles." }],
        analyzingImprovements: false,
        onSelectSystem: vi.fn(),
        onRunNow: vi.fn(),
        onToggleKeepRunning: vi.fn(),
        onStopSystem: vi.fn(),
        onOpenInBuild: vi.fn(),
        onSendChat: vi.fn(),
        onSuggestUpgrades: vi.fn(),
        onApplyUpgrade: vi.fn(),
      }),
    );
    expect(systemsHtml).toContain("Systems");
    expect(systemsHtml).toContain("Internship Radar");
    expect(systemsHtml).toContain("Run now");
    expect(systemsHtml).toContain("Keeping running");
    expect(systemsHtml).toContain("Latest output");
    expect(systemsHtml).toContain("SYSTEM CHAT");

    const activityHtml = renderToStaticMarkup(
      createElement(ActivityPanel, {
        runs: [runAgg.run],
        selectedRun: runAgg,
        improvements: [{ id: "imp_1", title: "Tighten criteria", rationale: "Filter out expired roles.", targetNodeId: "node_agent" }],
        onSelectRun: vi.fn(),
        onAnalyzeRun: vi.fn(),
        onApplyImprovement: vi.fn(),
      }),
    );
    expect(activityHtml).toContain("Activity");
    expect(activityHtml).toContain("RUN HISTORY");
    expect(activityHtml).toContain("Run events");
    expect(activityHtml).toContain("Opportunity Digest");
    expect(activityHtml).toContain("Remotive Public Feed");

    const scheduleHtml = renderToStaticMarkup(
      createElement(SchedulePanel, {
        systemVersion,
        repository: createStubScheduleRepo([schedule]),
        onChanged: vi.fn(),
      }),
    );
    expect(scheduleHtml).toContain("Schedule Internship Radar");
    expect(scheduleHtml).toContain("APP OPEN ONLY");
    expect(scheduleHtml).toContain("I understand Magtar must be open for this run.");

    const settingsHtml = renderToStaticMarkup(
      createElement(SettingsScreen, {
        selectedProvider: "opencode-acp",
        compatibleSettings: DEFAULT_PROVIDER_PREFERENCES.openaiCompatible,
        apiKeyConfigured: false,
        desktopCredentialStore: false,
        openCodeConnected: true,
        openCodeBusy: false,
        openCodeLabel: "opencode/big-pickle",
        openCodeNotice: "Connected",
        onBack: vi.fn(),
        onSelectProvider: vi.fn(),
        onSaveCompatibleSettings: vi.fn(),
        onSaveApiKey: vi.fn(),
        onRemoveApiKey: vi.fn(),
        onTestCompatible: vi.fn(),
        onConnectOpenCode: vi.fn(),
        onDisconnectOpenCode: vi.fn(),
      }),
    );
    expect(settingsHtml).toContain("Settings");
    expect(settingsHtml).toContain("OpenCode ACP");
    expect(settingsHtml).toContain("OpenAI-compatible model");
    expect(settingsHtml).toContain("Ollama (11434)");
  });
});
