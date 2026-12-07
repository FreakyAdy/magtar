import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { ChatScreen } from "./features/chat/ChatScreen";
import type {
  Artifact,
  BuildAggregate,
  BuildEvent,
  EntityId,
  JsonValue,
  Run,
  RunAggregate,
  RunEvent,
  System,
  SystemVersion,
  WorkflowNode,
} from "./domain/contracts";
import { createEntityId } from "./domain/ids";
import { runMockWorkflow } from "./domain/orchestrator";
import { createBuildAggregate, createDemoSystem, createWorkflowNodesFromPlan, deriveSystemName, isOpportunityFixtureGoal, streamBuildEvents } from "./domain/planner";
import type { WorkflowPlanStep } from "./domain/planner";
import { OpenCodeAcpClient } from "./features/opencode/OpenCodeAcpClient";
import { createOpenCodeChatPrompt, MAGTAR_CHAT_SYSTEM_PROMPT } from "./features/opencode/chat-prompt";
import { createOpenCodeWorkflowPrompt, parseOpenCodeWorkflowPlan, parseOpenCodeWorkflowPlanProgress } from "./features/opencode/workflow-plan";
import type { ChatMessage, ChatThread, OpenBuildRequest } from "./features/chat/chat-history";
import { getChatThreadTitle } from "./features/chat/chat-history";
import { SettingsScreen } from "./features/settings/SettingsScreen";
import {
  DEFAULT_PROVIDER_PREFERENCES,
  completeOpenAICompatible,
  isApiKeyConfigured,
  loadProviderPreferences,
  removeApiKey,
  saveProviderPreferences,
  storeApiKey,
  testOpenAICompatible,
  validateEndpoint,
  isLoopbackEndpoint,
  type OpenAICompatibleSettings,
  type ProviderChoice,
} from "./features/settings/provider-settings";
import { generateCompatibleWorkflowPlan } from "./features/settings/openai-compatible-planner";
import { moveSystemNode, patchSystemNode, reduceBuildEvent } from "./domain/reducer";
import { suggestNodeEdit } from "./domain/suggestions";
import { validateSystem } from "./domain/validator";
import { createRepositories, type Repositories } from "./persistence/repositories";
import { createChatHistoryRepository, type ChatHistoryRepository } from "./persistence/chat-history";
import { AppShell, type AppSection } from "./shell/AppShell";
import "./app.css";

const BuildWorkspace = lazy(() => import("./features/build/BuildWorkspace").then((module) => ({ default: module.BuildWorkspace })));
const ActivityPanel = lazy(() => import("./features/activity/ActivityPanel").then((module) => ({ default: module.ActivityPanel })));

export default function App() {
  const [section, setSection] = useState<AppSection>("chat");
  const previousMainSectionRef = useRef<AppSection>("chat");
  const [chatHistoryOpen, setChatHistoryOpen] = useState(false);
  const [repositories, setRepositories] = useState<Repositories | null>(null);
  const [chatRepository, setChatRepository] = useState<ChatHistoryRepository | null>(null);
  const [chatThreads, setChatThreads] = useState<ChatThread[]>([]);
  const [activeChatThreadId, setActiveChatThreadId] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [buildChatContext, setBuildChatContext] = useState<ChatMessage[]>([]);
  const [systems, setSystems] = useState<System[]>([]);
  const [build, setBuild] = useState<BuildAggregate | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [activeSystemVersion, setActiveSystemVersion] = useState<SystemVersion | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<EntityId | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [selectedRun, setSelectedRun] = useState<RunAggregate>();
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [providerConnected, setProviderConnected] = useState(false);
  const [openCodeManuallyDisconnected, setOpenCodeManuallyDisconnected] = useState(false);
  const [providerBusy, setProviderBusy] = useState(false);
  const [providerLabel, setProviderLabel] = useState("Big Pickle");
  const [providerNotice, setProviderNotice] = useState("");
  const [providerPreferences, setProviderPreferences] = useState(DEFAULT_PROVIDER_PREFERENCES);
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [desktopCredentialStore, setDesktopCredentialStore] = useState(false);
  const [booting, setBooting] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const buildRef = useRef<BuildAggregate | null>(null);
  const openCodeRef = useRef<OpenCodeAcpClient | null>(null);

  const assignBuild = (next: BuildAggregate | null) => {
    buildRef.current = next;
    setBuild(next);
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const opened = await getRepositories();
        const openedChat = await createChatHistoryRepository();
        const [saved, history] = await Promise.all([
          opened.systemRepository.listSystems(),
          openedChat.listThreads(),
        ]);
        const apiKeySaved = await isApiKeyConfigured().catch(() => false);
        if (!active) return;
        setRepositories(opened);
        setSystems(saved);
        setChatRepository(openedChat);
        setChatThreads(history);
        setProviderPreferences(loadProviderPreferences());
        setApiKeyConfigured(apiKeySaved);
        setDesktopCredentialStore(isTauri());
      } catch (error) {
        if (active) setErrorMessage(`Local workspace could not open: ${errorText(error)}`);
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => () => {
    void openCodeRef.current?.disconnect();
    openCodeRef.current = null;
  }, []);

  const handleConnectOpenCode = async () => {
    if (providerBusy || providerConnected) return;
    setProviderBusy(true);
    setProviderLabel("CONNECTING OPENCODE ACP…");
    setProviderNotice("");
    let client: OpenCodeAcpClient;
    client = new OpenCodeAcpClient({
      onToolBlocked: () => setProviderNotice("OpenCode tool requests are blocked in Magtar's planning session."),
      onExit: (message) => {
        if (openCodeRef.current !== client) return;
        openCodeRef.current = null;
        setProviderConnected(false);
        setProviderLabel("Big Pickle");
        setProviderNotice(`OpenCode ACP stopped: ${message}`);
      },
    });
    try {
      const info = await client.connect();
      openCodeRef.current = client;
      setProviderConnected(true);
      setOpenCodeManuallyDisconnected(false);
      setProviderLabel(info.modelLabel);
      setProviderNotice(`Connected in ${info.modeLabel}. OpenCode uses its selected model; Magtar runs only local fixtures.`);
    } catch (error) {
      setProviderConnected(false);
      setProviderLabel("Big Pickle");
      setProviderNotice(`Could not connect to OpenCode ACP: ${errorText(error)}`);
      throw error;
    } finally {
      setProviderBusy(false);
    }
  };

  const handleDisconnectOpenCode = async () => {
    if (providerBusy) return;
    setProviderBusy(true);
    const client = openCodeRef.current;
    openCodeRef.current = null;
    setProviderConnected(false);
    setOpenCodeManuallyDisconnected(true);
    setProviderLabel("Big Pickle");
    setProviderNotice("Disconnected from OpenCode ACP.");
    try {
      await client?.disconnect();
    } finally {
      setProviderBusy(false);
    }
  };

  const ensureOpenCodeConnected = async (): Promise<OpenCodeAcpClient> => {
    if (!openCodeRef.current) {
      if (openCodeManuallyDisconnected) throw new Error("OpenCode ACP is disconnected. Reconnect Big Pickle in Settings before sending this request.");
      await handleConnectOpenCode();
    }
    const client = openCodeRef.current;
    if (!client) throw new Error("OpenCode ACP is not connected. Open Settings to connect Big Pickle.");
    return client;
  };

  const handleNewChat = () => {
    setActiveChatThreadId(null);
    setChatHistoryOpen(false);
    setSection("chat");
  };

  const handleSelectChat = (threadId: string) => {
    setActiveChatThreadId(threadId);
    setChatHistoryOpen(false);
    setSection("chat");
  };

  const handleChatSubmit = async (prompt: string, requestedThreadId: string | null) => {
    if (!chatRepository) throw new Error("Chat history is still opening. Try again in a moment.");
    const existing = requestedThreadId ? chatThreads.find((thread) => thread.id === requestedThreadId) : undefined;
    const now = new Date().toISOString();
    const userMessage: ChatMessage = {
      id: createEntityId("message"),
      role: "user",
      content: prompt,
      createdAt: now,
      status: "complete",
    };
    const initialThread: ChatThread = existing
      ? { ...existing, updatedAt: now, preview: prompt, messages: [...existing.messages, userMessage] }
      : {
          id: createEntityId("chat"),
          title: getChatThreadTitle(prompt),
          preview: prompt,
          createdAt: now,
          updatedAt: now,
          messages: [userMessage],
        };
    setActiveChatThreadId(initialThread.id);
    setChatBusy(true);
    setErrorMessage("");
    setChatThreads((current) => [initialThread, ...current.filter((thread) => thread.id !== initialThread.id)]);

    try {
      try {
        await chatRepository.saveThread(initialThread);
      } catch (error) {
        setChatThreads((current) => existing
          ? [existing, ...current.filter((thread) => thread.id !== existing.id)]
          : current.filter((thread) => thread.id !== initialThread.id));
        setActiveChatThreadId(existing?.id ?? null);
        throw new Error(`Chat history could not be saved: ${errorText(error)}`);
      }

      setProviderBusy(true);
      let response: string;
      try {
        if (providerPreferences.selectedProvider === "opencode-acp") {
          const openCode = await ensureOpenCodeConnected();
          await openCode.resetSession();
          response = await openCode.prompt(createOpenCodeChatPrompt(initialThread.messages));
        } else {
          response = await completeOpenAICompatible(
            providerPreferences.openaiCompatible,
            [
              {
                role: "system",
                content: MAGTAR_CHAT_SYSTEM_PROMPT,
              },
              ...initialThread.messages
                .filter((message) => message.status !== "error")
                .slice(-24)
                .map(({ role, content }) => ({ role, content })),
            ],
          );
        }
      } catch (error) {
        const assistantMessage: ChatMessage = {
          id: createEntityId("message"),
          role: "assistant",
          content: `I couldn't reach the selected model. ${errorText(error)}`,
          createdAt: new Date().toISOString(),
          status: "error",
        };
        const failedThread: ChatThread = {
          ...initialThread,
          preview: "Model connection needs attention",
          updatedAt: assistantMessage.createdAt,
          messages: [...initialThread.messages, assistantMessage],
        };
        setChatThreads((current) => [failedThread, ...current.filter((thread) => thread.id !== failedThread.id)]);
        try {
          await chatRepository.saveThread(failedThread);
        } catch (saveError) {
          setErrorMessage(`The model could not reply, and Chat history could not be saved: ${errorText(saveError)}`);
        }
        return;
      }
      const assistantMessage: ChatMessage = {
        id: createEntityId("message"),
        role: "assistant",
        content: response,
        createdAt: new Date().toISOString(),
        status: "complete",
      };
      const completedThread: ChatThread = {
        ...initialThread,
        preview: response.slice(0, 140),
        updatedAt: assistantMessage.createdAt,
        messages: [...initialThread.messages, assistantMessage],
      };
      setChatThreads((current) => [completedThread, ...current.filter((thread) => thread.id !== completedThread.id)]);
      try {
        await chatRepository.saveThread(completedThread);
      } catch (error) {
        setErrorMessage(`The reply is visible, but Chat history could not be updated: ${errorText(error)}`);
      }
    } finally {
      setProviderBusy(false);
      setChatBusy(false);
    }
  };

  const handleSelectProvider = async (provider: ProviderChoice) => {
    if (provider === "opencode-acp" && !providerConnected) await handleConnectOpenCode();
    if (provider === "openai-compatible") {
      const endpoint = validateEndpoint(providerPreferences.openaiCompatible.endpoint);
      if (!providerPreferences.openaiCompatible.model.trim()) throw new Error("Set a model name before selecting this provider.");
      if (new URL(endpoint).protocol === "https:" && !isLoopbackEndpoint(endpoint) && !apiKeyConfigured) {
        throw new Error("Save an API key in the desktop credential store before selecting a remote endpoint.");
      }
    }
    const nextPreferences = { ...providerPreferences, selectedProvider: provider };
    saveProviderPreferences(nextPreferences);
    setProviderPreferences(nextPreferences);
  };

  const handleSaveCompatibleSettings = async (settings: OpenAICompatibleSettings) => {
    const nextSettings = { endpoint: validateEndpoint(settings.endpoint), model: settings.model.trim() };
    const nextPreferences = { ...providerPreferences, openaiCompatible: nextSettings };
    saveProviderPreferences(nextPreferences);
    setProviderPreferences(nextPreferences);
  };

  const handleOpenBuildFromChat = (request: OpenBuildRequest) => {
    setChatHistoryOpen(false);
    setActiveChatThreadId(request.threadId);
    startDraft(request.prompt, request.messages);
  };

  const refreshSystems = async (repos = repositories) => {
    if (!repos) return;
    try {
      setSystems(await repos.systemRepository.listSystems());
    } catch (error) {
      setErrorMessage(`Saved systems could not be refreshed: ${errorText(error)}`);
    }
  };

  const refreshRuns = async (systemId = buildRef.current?.system.id, repos = repositories) => {
    if (!repos || !systemId) {
      setRuns([]);
      return;
    }
    try {
      setRuns(await repos.runRepository.listRuns(systemId));
    } catch (error) {
      setErrorMessage(`Activity history could not be refreshed: ${errorText(error)}`);
    }
  };

  const startDraft = (goal: string, chatContext: ChatMessage[] = []) => {
    const system = createDemoSystem(goal);
    assignBuild(createBuildAggregate(system));
    setBuildChatContext(chatContext);
    setHasUnsavedChanges(true);
    setActiveSystemVersion(null);
    setSelectedNodeId(null);
    setSelectedRun(undefined);
    setRuns([]);
    setErrorMessage("");
    setSection("build");
  };

  const handleSectionChange = (nextSection: AppSection) => {
    setChatHistoryOpen(false);
    if (nextSection !== "settings") previousMainSectionRef.current = nextSection;
    if (nextSection === "build" && !buildRef.current) startDraft("");
    setSection(nextSection);
    if (nextSection === "activity") void refreshRuns();
  };

  const handleOpenSettings = () => {
    setChatHistoryOpen(false);
    setSection("settings");
  };

  const handleCloseSettings = () => setSection(previousMainSectionRef.current);

  const handleSelectSystem = async (systemId: string) => {
    setChatHistoryOpen(false);
    if (!repositories) return;
    try {
      const savedSystem = await repositories.systemRepository.getSystem(systemId);
      if (!savedSystem) return;
      const aggregate = createBuildAggregate(savedSystem);
      assignBuild({ ...aggregate, status: savedSystem.status === "ready" ? "ready" : "draft" });
      setSelectedNodeId(null);
      setHasUnsavedChanges(false);
      const version = await repositories.systemRepository.loadVersion(savedSystem.id, savedSystem.version);
      setActiveSystemVersion(version ?? {
        systemId: savedSystem.id,
        version: savedSystem.version,
        savedAt: savedSystem.updatedAt,
        snapshot: savedSystem,
      });
      const savedRuns = await repositories.runRepository.listRuns(savedSystem.id);
      setRuns(savedRuns);
      setSelectedRun(savedRuns[0] ? await repositories.runRepository.loadRun(savedRuns[0].id) : undefined);
      setErrorMessage("");
      setSection("build");
    } catch (error) {
      setErrorMessage(`System could not be reopened: ${errorText(error)}`);
    }
  };

  const handleGenerate = async (goal: string) => {
    const current = buildRef.current;
    if (!isOpportunityFixtureGoal(goal)) {
      const baseSystem = current?.system ?? createDemoSystem(goal);
      const system: System = {
        ...baseSystem,
        name: deriveSystemName(goal),
        goal: goal.trim(),
        status: "failed",
        updatedAt: new Date().toISOString(),
        permissions: [],
        workflow: {
          ...baseSystem.workflow,
          status: "failed",
          nodes: [],
          connections: [],
        },
      };
      const message = "This test build can run internship, hackathon, or fellowship opportunity discovery using bundled sample data. It cannot execute other system types yet.";
      assignBuild({
        id: current?.id ?? createEntityId("build"),
        systemId: system.id,
        status: "failed",
        lastSequence: current?.lastSequence ?? 0,
        appliedEventIds: current?.appliedEventIds ?? [],
        system,
        error: { code: "UNSUPPORTED_FIXTURE_SCOPE", message, retryable: false, entityId: system.workflow.id },
      });
      setHasUnsavedChanges(false);
      setActiveSystemVersion(null);
      setSelectedNodeId(null);
      setErrorMessage("");
      return;
    }
    const baseSystem = current?.system ?? createDemoSystem(goal);
    const system: System = {
      ...baseSystem,
      name: deriveSystemName(goal),
      goal: goal.trim(),
      status: "draft",
      updatedAt: new Date().toISOString(),
      workflow: {
        ...baseSystem.workflow,
        status: "draft",
        nodes: [],
        connections: [],
      },
    };
    const fresh = createBuildAggregate(system, createEntityId("build"));
    const building: BuildAggregate = {
      ...fresh,
      status: "building",
      system: { ...fresh.system, status: "draft", workflow: { ...fresh.system.workflow, status: "building" } },
    };
    assignBuild(building);
    setHasUnsavedChanges(true);
    setSelectedNodeId(null);
    setErrorMessage("");

    try {
      setProviderBusy(true);
      const context = buildChatContext
        .filter((message) => message.status !== "error")
        .slice(-12)
        .map(({ role, content }) => ({ role, content }));
      if (providerPreferences.selectedProvider === "opencode-acp") {
        const openCode = await ensureOpenCodeConnected();
        await openCode.resetSession();
        let streamedText = "";
        let processedStepCount = 0;
        const plannedNodes: WorkflowNode[] = [];
        let progressQueue = Promise.resolve();
        const emit = (event: BuildEvent) => {
          const latest = buildRef.current;
          if (!latest || latest.id !== building.id || latest.status !== "building") return;
          assignBuild(reduceBuildEvent(latest, event));
        };
        const scheduleSteps = (steps: WorkflowPlanStep[]) => {
          for (const step of steps.slice(processedStepCount)) {
            const index = processedStepCount++;
            progressQueue = progressQueue.then(async () => {
              const node = createWorkflowNodesFromPlan(building.system, [step], createEntityId, index)[0];
              const latest = buildRef.current;
              if (!latest || latest.id !== building.id || latest.status !== "building") return;
              emit(createBuildEvent(latest, "component.proposed", { node: { ...node, status: "proposed" } }));
              await delay(110);
              const afterProposal = buildRef.current;
              if (!afterProposal || afterProposal.id !== building.id || afterProposal.status !== "building") return;
              emit(createBuildEvent(afterProposal, "component.created", { node: { ...node, status: "building" } }));
              plannedNodes[index] = node;
              if (index > 0) {
                const source = plannedNodes[index - 1];
                const connection = {
                  id: createEntityId("connection"),
                  sourceNodeId: source.id,
                  sourcePortId: source.outputs[0].id,
                  targetNodeId: node.id,
                  targetPortId: node.inputs[0].id,
                  label: index === 4 ? "ranked matches" : "opportunity records",
                };
                const afterCreation = buildRef.current;
                if (afterCreation?.id === building.id && afterCreation.status === "building") {
                  emit(createBuildEvent(afterCreation, "connection.created", { connection }));
                }
              }
              await delay(90);
            });
          }
        };

        const initial = buildRef.current ?? building;
        emit(createBuildEvent(initial, "plan.created", {
          goal,
          summary: "Big Pickle is drafting a workflow for the bundled opportunity sample data.",
          components: [],
        }));

        let response: string;
        try {
          response = await openCode.prompt(createOpenCodeWorkflowPrompt(goal, context), (chunk) => {
            streamedText += chunk;
            scheduleSteps(parseOpenCodeWorkflowPlanProgress(streamedText));
          });
        } catch (error) {
          await progressQueue.catch(() => undefined);
          throw error;
        }

        let finalSteps: WorkflowPlanStep[];
        try {
          finalSteps = parseOpenCodeWorkflowPlan(response);
        } catch (error) {
          await progressQueue.catch(() => undefined);
          throw error;
        }
        scheduleSteps(finalSteps);
        await progressQueue;
        const latest = buildRef.current;
        if (!latest || latest.id !== building.id || latest.status !== "building") return;
        const validation = validateSystem(latest.system);
        if (!validation.valid) throw new Error(validation.errors[0]?.message ?? "The generated graph did not validate.");
        emit(createBuildEvent(latest, "build.completed", {
          summary: "Big Pickle completed the fixture-compatible workflow graph.",
          validation: { valid: true, errors: [] },
        }));
      } else {
        const steps = await generateCompatibleWorkflowPlan(providerPreferences.openaiCompatible, goal, context);
        const planNodes = createWorkflowNodesFromPlan(building.system, steps);
        setProviderBusy(false);
        for await (const event of streamBuildEvents(building.system, building.id, { nodes: planNodes, intervalMs: 150 })) {
          const latest = buildRef.current;
          if (!latest || latest.id !== building.id) break;
          assignBuild(reduceBuildEvent(latest, event));
        }
      }
      setProviderBusy(false);
      if (buildRef.current?.id !== building.id) return;
      setHasUnsavedChanges(true);
    } catch (error) {
      const latest = buildRef.current;
      if (latest && latest.status === "building") {
        const failure: BuildEvent = {
          eventId: createEntityId("event"),
          aggregateId: latest.id,
          sequence: latest.lastSequence + 1,
          occurredAt: new Date().toISOString(),
          type: "build.failed",
          payload: {
            error: {
              code: "BUILD_GENERATION_FAILED",
              message: `Construction stopped: ${errorText(error)}`,
              retryable: true,
            },
          },
        };
        try {
          assignBuild(reduceBuildEvent(latest, failure));
        } catch {
          setErrorMessage(`Construction stopped: ${errorText(error)}`);
        }
      }
      setHasUnsavedChanges(true);
    } finally {
      setProviderBusy(false);
    }
  };

  const handleEditNode = (
    nodeId: EntityId,
    patch: { title?: string; purpose?: string; config?: Record<string, JsonValue> },
  ) => {
    const current = buildRef.current;
    if (!current || running) return;
    try {
      const system = patchSystemNode(current.system, nodeId, patch);
      const validation = validateSystem(system);
      assignBuild({
        ...current,
        status: validation.valid ? "ready" : "failed",
        system,
        error: validation.errors[0],
      });
      setHasUnsavedChanges(true);
    } catch (error) {
      setErrorMessage(`This change could not be applied: ${errorText(error)}`);
    }
  };

  const handleMoveNode = (nodeId: EntityId, position: { x: number; y: number }) => {
    const current = buildRef.current;
    if (!current || running) return;
    assignBuild({ ...current, system: moveSystemNode(current.system, nodeId, position) });
    setHasUnsavedChanges(true);
  };

  const handleSave = async (): Promise<SystemVersion | undefined> => {
    const current = buildRef.current;
    if (!repositories || !current || current.status !== "ready") return undefined;
    if (!hasUnsavedChanges && activeSystemVersion?.systemId === current.system.id && activeSystemVersion.version === current.system.version) {
      return activeSystemVersion;
    }
    const validation = validateSystem(current.system);
    if (!validation.valid) {
      assignBuild({ ...current, status: "failed", error: validation.errors[0] });
      setErrorMessage(validation.errors[0]?.message ?? "The workflow needs another review before it can be saved.");
      return undefined;
    }

    setSaving(true);
    setErrorMessage("");
    try {
      const savedDefinition: System = {
        ...current.system,
        status: "ready",
        updatedAt: new Date().toISOString(),
        workflow: {
          ...current.system.workflow,
          status: "ready",
          nodes: current.system.workflow.nodes.map((node) => ({ ...node, status: "ready" })),
        },
      };
      const version = await repositories.systemRepository.saveSystem(savedDefinition);
      const latest = buildRef.current;
      if (latest?.system.id === version.systemId) {
        assignBuild({ ...latest, status: "ready", system: version.snapshot, error: undefined });
      }
      setActiveSystemVersion(version);
      setHasUnsavedChanges(false);
      await refreshSystems(repositories);
      return version;
    } catch (error) {
      setErrorMessage(`Save failed. Your in-memory draft is still available: ${errorText(error)}`);
      return undefined;
    } finally {
      setSaving(false);
    }
  };

  const handleRun = async () => {
    if (!repositories || running) return;
    const current = buildRef.current;
    if (!current || current.status !== "ready") return;
    if (!isOpportunityFixtureGoal(current.system.goal)) {
      setErrorMessage("This test runner only supports internship, hackathon, and fellowship opportunity discovery with bundled sample data.");
      return;
    }

    let version = activeSystemVersion;
    if (hasUnsavedChanges || !version || version.systemId !== current.system.id || version.version !== current.system.version) {
      version = await handleSave() ?? null;
    }
    if (!version) return;

    const run: Run = {
      id: createEntityId("run"),
      systemId: version.systemId,
      systemVersion: version.version,
      status: "queued",
      startedAt: new Date().toISOString(),
      lastSequence: 0,
      artifactIds: [],
    };
    const initialAggregate: RunAggregate = { run, system: version.snapshot, events: [], artifacts: [] };
    try {
      await repositories.runRepository.saveRun(run, version);
    } catch (error) {
      setErrorMessage(`Run could not be stored: ${errorText(error)}`);
      return;
    }

    setRunning(true);
    setSection("build");
    setSelectedRun(initialAggregate);
    setRuns((existing) => [run, ...existing.filter((item) => item.id !== run.id)]);
    let aggregate = initialAggregate;

    try {
      for await (const emission of runMockWorkflow(version.snapshot, {
        runId: run.id,
        intervalMs: 330,
      })) {
        await repositories.runRepository.appendRunEmission(emission.event, emission.artifact);
        aggregate = applyRunEvent(aggregate, emission.event, emission.artifact);
        setSelectedRun(aggregate);
        setRuns((existing) => [aggregate.run, ...existing.filter((item) => item.id !== aggregate.run.id)]);
        updateNodeRunState(emission.event, emission.artifact);
      }
      const refreshed = await repositories.runRepository.loadRun(run.id);
      if (refreshed) setSelectedRun(refreshed);
    } catch (error) {
      setErrorMessage(`Run stopped: ${errorText(error)}`);
    } finally {
      setRunning(false);
      await refreshRuns(current.system.id, repositories);
    }
  };

  const updateNodeRunState = (event: RunEvent, artifact?: Artifact) => {
    const current = buildRef.current;
    if (!current) return;
    if (event.type !== "node.started" && event.type !== "node.completed" && event.type !== "node.failed") return;
    const nodeId = event.payload.nodeId;
    const status = event.type === "node.started" ? "running" : event.type === "node.completed" ? "complete" : "failed";
    const system: System = {
      ...current.system,
      workflow: {
        ...current.system.workflow,
        nodes: current.system.workflow.nodes.map((node) => node.id === nodeId
          ? { ...node, status, latestArtifactId: artifact?.id ?? node.latestArtifactId }
          : node),
      },
    };
    assignBuild({ ...current, system });
  };

  const handleSelectRun = async (runId: EntityId) => {
    if (!repositories) return;
    try {
      const aggregate = await repositories.runRepository.loadRun(runId);
      if (aggregate) setSelectedRun(aggregate);
    } catch (error) {
      setErrorMessage(`Activity could not be opened: ${errorText(error)}`);
    }
  };

  const handleSuggestNodeEdit = (nodeId: EntityId, request: string) => {
    const node = buildRef.current?.system.workflow.nodes.find((item) => item.id === nodeId);
    return node ? suggestNodeEdit(node, request) : null;
  };

  const savedSystems = systems.map((system) => ({
    id: system.id,
    name: system.name,
    status: system.status,
    version: system.version,
  }));
  const chatThreadSummaries = chatThreads.map(({ id, title, preview, createdAt, updatedAt }) => ({ id, title, preview, createdAt, updatedAt }));
  const activeChatThread = chatThreads.find((thread) => thread.id === activeChatThreadId) ?? null;
  const systemName = build?.system.name ?? "New system";
  const systemStatus = build?.system.status.toUpperCase() ?? "STANDBY";

  return (
    <AppShell
      section={section}
      systemName={systemName}
      systemStatus={systemStatus}
      savedSystems={savedSystems}
      selectedSystemId={build?.system.id}
      chatHistoryOpen={chatHistoryOpen}
      onCloseChatHistory={() => setChatHistoryOpen(false)}
      chatThreads={chatThreadSummaries}
      activeChatThreadId={activeChatThreadId}
      onSectionChange={handleSectionChange}
      onOpenSettings={handleOpenSettings}
      onSelectSystem={handleSelectSystem}
      onNewChat={handleNewChat}
      onSelectChat={handleSelectChat}
    >
      {booting ? (
        <section className="boot-state" role="status">
          <p className="eyebrow">LOCAL WORKSPACE / CONNECTING</p>
          <h1>Opening Magtar.</h1>
        </section>
      ) : errorMessage && !repositories ? (
        <section className="boot-state" role="alert">
          <p className="eyebrow">LOCAL WORKSPACE / UNAVAILABLE</p>
          <h1>Local data could not be opened.</h1>
          <p>{errorMessage}</p>
        </section>
      ) : (
        <>
          {errorMessage && (
            <div className="app-error" role="alert">
              <span>{errorMessage}</span>
              <button type="button" onClick={() => setErrorMessage("")}>Dismiss</button>
            </div>
          )}
          <div hidden={section !== "chat"}>
            <ChatScreen
              key={activeChatThreadId ?? "new-chat"}
              thread={activeChatThread}
              busy={chatBusy || providerBusy}
              onSubmitMessage={handleChatSubmit}
              onOpenBuild={handleOpenBuildFromChat}
              onBackToHistory={() => setChatHistoryOpen((open) => !open)}
            />
          </div>
          {build && (
            <div hidden={section !== "build"} className="build-route">
              <Suspense fallback={<RouteLoading label="Loading Build workspace…" />}>
                <BuildWorkspace
                  build={build}
                  selectedNodeId={selectedNodeId}
                  saving={saving}
                  running={running}
                  hasUnsavedChanges={hasUnsavedChanges}
                  onGenerate={handleGenerate}
                  onSelectNode={setSelectedNodeId}
                  onEditNode={handleEditNode}
                  onSuggestNodeEdit={handleSuggestNodeEdit}
                  onMoveNode={handleMoveNode}
                  onSave={() => { void handleSave(); }}
                  onRun={() => { void handleRun(); }}
                  onOpenActivity={() => handleSectionChange("activity")}
                />
              </Suspense>
            </div>
          )}
          <div hidden={section !== "activity"}>
            <Suspense fallback={<RouteLoading label="Loading Activity…" />}>
              <ActivityPanel
                runs={runs}
                selectedRun={selectedRun}
                onSelectRun={(runId) => { void handleSelectRun(runId); }}
              />
            </Suspense>
          </div>
          <div hidden={section !== "settings"}>
            <SettingsScreen
              selectedProvider={providerPreferences.selectedProvider}
              compatibleSettings={providerPreferences.openaiCompatible}
              apiKeyConfigured={apiKeyConfigured}
              desktopCredentialStore={desktopCredentialStore}
              openCodeConnected={providerConnected}
              openCodeBusy={providerBusy}
              openCodeLabel={providerLabel}
              openCodeNotice={providerNotice}
              onBack={handleCloseSettings}
              onSelectProvider={handleSelectProvider}
              onSaveCompatibleSettings={handleSaveCompatibleSettings}
              onSaveApiKey={async (apiKey) => { await storeApiKey(apiKey); setApiKeyConfigured(true); }}
              onRemoveApiKey={async () => { await removeApiKey(); setApiKeyConfigured(false); }}
              onTestCompatible={(settings) => testOpenAICompatible(settings)}
              onConnectOpenCode={handleConnectOpenCode}
              onDisconnectOpenCode={handleDisconnectOpenCode}
            />
          </div>
        </>
      )}
    </AppShell>
  );
}

function RouteLoading({ label }: { label: string }) {
  return <section className="route-loading" role="status"><p className="telemetry">{label}</p></section>;
}

function applyRunEvent(current: RunAggregate, event: RunEvent, artifact?: Artifact): RunAggregate {
  let status: Run["status"] = "running";
  let completedAt: string | undefined;
  let artifactIds = current.run.artifactIds;
  if (event.type === "run.completed") {
    status = "completed";
    completedAt = event.occurredAt;
    artifactIds = event.payload.artifactIds;
  } else if (event.type === "run.failed") {
    status = "failed";
    completedAt = event.occurredAt;
    artifactIds = event.payload.artifactIds;
  } else if (event.type === "run.cancelled") {
    status = "cancelled";
    completedAt = event.occurredAt;
  } else if (event.type === "run.interrupted") {
    status = "interrupted";
    completedAt = event.occurredAt;
    artifactIds = event.payload.artifactIds;
  } else if (event.type === "approval.required") {
    status = "waiting";
  }
  return {
    ...current,
    run: {
      ...current.run,
      status,
      completedAt,
      lastSequence: event.sequence,
      artifactIds: artifactIds.length ? artifactIds : artifact ? [...artifactIds, artifact.id] : artifactIds,
    },
    events: [...current.events, event],
    artifacts: artifact ? [...current.artifacts, artifact] : current.artifacts,
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createBuildEvent<T extends BuildEvent["type"]>(
  aggregate: BuildAggregate,
  type: T,
  payload: Extract<BuildEvent, { type: T }>["payload"],
): Extract<BuildEvent, { type: T }> {
  return {
    eventId: createEntityId("event"),
    aggregateId: aggregate.id,
    sequence: aggregate.lastSequence + 1,
    occurredAt: new Date().toISOString(),
    type,
    payload,
  } as Extract<BuildEvent, { type: T }>;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

let repositoryPromise: Promise<Repositories> | undefined;

function getRepositories(): Promise<Repositories> {
  if (!repositoryPromise) {
    repositoryPromise = createRepositories().catch((error: unknown) => {
      repositoryPromise = undefined;
      throw error;
    });
  }
  return repositoryPromise;
}
