import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { ChatScreen } from "./features/chat/ChatScreen";
import type {
  Agent,
  Approval,
  Artifact,
  BuildAggregate,
  BuildEvent,
  EntityId,
  JsonValue,
  NodeKind,
  PermissionGrant,
  Run,
  RunAggregate,
  RunEvent,
  Schedule,
  System,
  SystemVersion,
  WorkflowNode,
} from "./domain/contracts";
import { createEntityId } from "./domain/ids";
import { runLiveWorkflow, type LiveSourceFetchParams, type LiveSourceFetchResult } from "./domain/live-runner";
import { runMockWorkflow } from "./domain/orchestrator";
import {
  createBuildAggregate,
  createDemoSystem,
  createWorkflowNodesFromPlan,
  deriveSystemName,
  isOpportunityFixtureGoal,
  streamBuildEvents,
} from "./domain/planner";
import type { WorkflowPlanStep } from "./domain/planner";
import { DEFAULT_OPENCODE_MODEL, OpenCodeAcpClient } from "./features/opencode/OpenCodeAcpClient";
import { createOpenCodeChatPrompt, MAGTAR_CHAT_SYSTEM_PROMPT } from "./features/opencode/chat-prompt";
import {
  analyzeRunForImprovements,
  applyWorkflowEditProposal,
  proposeWorkflowEditWithAi,
  type RunImprovementSuggestion,
} from "./features/opencode/workflow-modifier";
import {
  createOpenCodeGeneralWorkflowPrompt,
  createOpenCodeWorkflowPrompt,
  parseOpenCodeWorkflowPlan,
  parseOpenCodeWorkflowPlanProgress,
  parseWorkflowJsonInput,
  serializeSystemToJson,
  type ParsedWorkflowJson,
} from "./features/opencode/workflow-plan";
import type { ChatMessage, ChatThread, OpenBuildRequest } from "./features/chat/chat-history";
import { getChatThreadTitle } from "./features/chat/chat-history";
import { SettingsScreen } from "./features/settings/SettingsScreen";
import {
  DEFAULT_PROVIDER_PREFERENCES,
  completeOpenAICompatible,
  isApiKeyConfigured,
  isCredentialStoreAvailable,
  isLoopbackEndpoint,
  loadProviderPreferences,
  removeApiKey,
  saveProviderPreferences,
  storeApiKey,
  testOpenAICompatible,
  validateEndpoint,
  type OpenAICompatibleSettings,
  type ProviderChoice,
} from "./features/settings/provider-settings";
import {
  addSystemNode,
  connectSystemNodes,
  disconnectSystemNodes,
  moveSystemNode,
  patchSystemNode,
  reduceBuildEvent,
  removeSystemNode,
  updateSystemAgents,
} from "./domain/reducer";
import { suggestNodeEdit } from "./domain/suggestions";
import { validateSystem } from "./domain/validator";
import { createRepositories, type Repositories } from "./persistence/repositories";
import { createChatHistoryRepository, type ChatHistoryRepository } from "./persistence/chat-history";
import { createScheduleRepository, type ScheduleRepository } from "./persistence/schedules";
import type { KeepRunningCadence, SystemChatEntry } from "./features/systems/SystemsWorkspace";
import { SchedulePanel } from "./features/schedules/SchedulePanel";
import { AppShell, type AppSection } from "./shell/AppShell";
import type { WorkflowModifyResult } from "./features/build/BuildWorkspace";
import "./app.css";

const BuildWorkspace = lazy(() => import("./features/build/BuildWorkspace").then((module) => ({ default: module.BuildWorkspace })));
const ActivityPanel = lazy(() => import("./features/activity/ActivityPanel").then((module) => ({ default: module.ActivityPanel })));
const SystemsWorkspace = lazy(() => import("./features/systems/SystemsWorkspace").then((module) => ({ default: module.SystemsWorkspace })));

export default function App() {
  const [section, setSection] = useState<AppSection>("chat");
  const previousMainSectionRef = useRef<AppSection>("chat");
  const [chatHistoryOpen, setChatHistoryOpen] = useState(false);
  const [repositories, setRepositories] = useState<Repositories | null>(null);
  const [chatRepository, setChatRepository] = useState<ChatHistoryRepository | null>(null);
  const [scheduleRepository, setScheduleRepository] = useState<ScheduleRepository | null>(null);
  const [chatThreads, setChatThreads] = useState<ChatThread[]>([]);
  const [activeChatThreadId, setActiveChatThreadId] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [buildChatContext, setBuildChatContext] = useState<ChatMessage[]>([]);
  const [systems, setSystems] = useState<System[]>([]);
  const [build, setBuild] = useState<BuildAggregate | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [activeSystemVersion, setActiveSystemVersion] = useState<SystemVersion | null>(null);
  const [versions, setVersions] = useState<SystemVersion[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<EntityId | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [selectedRun, setSelectedRun] = useState<RunAggregate>();
  const [pendingApproval, setPendingApproval] = useState<Approval | null>(null);
  const [approvedActionDigests, setApprovedActionDigests] = useState<string[]>([]);
  const [executionMode, setExecutionMode] = useState<"live" | "fixture">(() => (import.meta.hot || import.meta.env.DEV ? "live" : "fixture"));
  const [runImprovements, setRunImprovements] = useState<RunImprovementSuggestion[]>([]);
  const [analyzingImprovements, setAnalyzingImprovements] = useState(false);
  const [selectedLiveSystemId, setSelectedLiveSystemId] = useState<string | null>(null);
  const [allSchedules, setAllSchedules] = useState<Schedule[]>([]);
  const [schedulesBySystemId, setSchedulesBySystemId] = useState<Record<string, Schedule | undefined>>({});
  const [selectedScheduleSystemId, setSelectedScheduleSystemId] = useState<string | null>(null);
  const [selectedScheduleVersion, setSelectedScheduleVersion] = useState<SystemVersion | null>(null);
  const [systemChats, setSystemChats] = useState<Record<string, SystemChatEntry[]>>(() => {
    try {
      const raw = localStorage.getItem("magtar.systemChats.v1");
      return raw ? JSON.parse(raw) as Record<string, SystemChatEntry[]> : {};
    } catch {
      return {};
    }
  });
  const [systemChatBusy, setSystemChatBusy] = useState(false);
  const [systemThreadMap, setSystemThreadMap] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem("magtar.systemThreadMap.v1");
      return raw ? JSON.parse(raw) as Record<string, string> : {};
    } catch {
      return {};
    }
  });
  const keepRunningTimersRef = useRef<Map<string, number>>(new Map());
  const buildThreadIdRef = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [providerConnected, setProviderConnected] = useState(false);
  const [openCodeManuallyDisconnected, setOpenCodeManuallyDisconnected] = useState(false);
  const [providerBusy, setProviderBusy] = useState(false);
  const [providerLabel, setProviderLabel] = useState("Big Pickle");
  const [providerNotice, setProviderNotice] = useState("");
  const [openCodeModels, setOpenCodeModels] = useState<string[]>([DEFAULT_OPENCODE_MODEL]);
  const [providerPreferences, setProviderPreferences] = useState(DEFAULT_PROVIDER_PREFERENCES);
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [desktopCredentialStore, setDesktopCredentialStore] = useState(false);
  const [booting, setBooting] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");

  const buildRef = useRef<BuildAggregate | null>(null);
  const openCodeRef = useRef<OpenCodeAcpClient | null>(null);
  const runAbortRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const buildCancelledRef = useRef(false);
  const inFlightScheduleIdsRef = useRef<Set<string>>(new Set());
  const sectionRef = useRef<AppSection>("chat");
  const runningRef = useRef(false);
  const runningSystemIdRef = useRef<string | null>(null);
  const [runningSystemId, setRunningSystemId] = useState<string | null>(null);

  useEffect(() => {
    sectionRef.current = section;
  }, [section]);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  const assignBuild = (next: BuildAggregate | null) => {
    buildRef.current = next;
    setBuild(next);
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const opened = await getRepositories();
        const [openedChat, openedSchedules] = await Promise.all([
          createChatHistoryRepository(),
          createScheduleRepository({ systems: opened.systemRepository }),
        ]);
        const [saved, history] = await Promise.all([
          opened.systemRepository.listSystems(),
          openedChat.listThreads(),
        ]);
        const perSystemSchedules = await Promise.all(
          saved.map((sys) => openedSchedules.listForSystem(sys.id).catch(() => [] as Schedule[])),
        );
        const persistedSchedules = perSystemSchedules.flat();
        const initialSchedulesBySystem: Record<string, Schedule | undefined> = {};
        for (const sys of saved) {
          const list = persistedSchedules.filter((item) => item.systemId === sys.id);
          initialSchedulesBySystem[sys.id] = list.find((item) => item.state === "active") ?? list.find((item) => item.state === "paused");
        }
        const [apiKeySaved, credentialAvailable, localModel] = await Promise.all([
          isApiKeyConfigured().catch(() => false),
          isCredentialStoreAvailable().catch(() => isTauri()),
          detectRunningLocalModelServer(),
        ]);
        if (!active) return;
        let resolvedPrefs = loadProviderPreferences();
        if (localModel) {
          const shouldAutoSelect = !localStorage.getItem("magtar.localOllamaAutoWired.v1");
          const currentModel = resolvedPrefs.openaiCompatible.model.trim();
          const sameLocalEndpoint = resolvedPrefs.openaiCompatible.endpoint.trim().replace(/\/+$/, "") === localModel.endpoint;
          const staleLocalModel = sameLocalEndpoint && Boolean(currentModel) && !localModel.availableModels.includes(currentModel);
          const shouldFillModel = !currentModel || staleLocalModel;
          if (shouldAutoSelect || shouldFillModel) {
            resolvedPrefs = {
              ...resolvedPrefs,
              selectedProvider: shouldAutoSelect ? "openai-compatible" : resolvedPrefs.selectedProvider,
              openaiCompatible: shouldFillModel ? { endpoint: localModel.endpoint, model: localModel.model } : resolvedPrefs.openaiCompatible,
            };
            saveProviderPreferences(resolvedPrefs);
            localStorage.setItem("magtar.localOllamaAutoWired.v1", "1");
          }
        }
        setRepositories(opened);
        setScheduleRepository(openedSchedules);
        setSystems(saved);
        setAllSchedules(persistedSchedules);
        setSchedulesBySystemId(initialSchedulesBySystem);
        setChatRepository(openedChat);
        setChatThreads(history);
        setProviderPreferences(resolvedPrefs);
        setApiKeyConfigured(apiKeySaved);
        setDesktopCredentialStore(credentialAvailable);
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
    runAbortRef.current?.abort();
    for (const timer of keepRunningTimersRef.current.values()) {
      window.clearInterval(timer);
    }
    keepRunningTimersRef.current.clear();
    void openCodeRef.current?.disconnect();
    openCodeRef.current = null;
  }, []);

  const refreshSystems = useCallback(async (repos = repositories) => {
    if (!repos) return [];
    try {
      const next = await repos.systemRepository.listSystems();
      setSystems(next);
      return next;
    } catch (error) {
      setErrorMessage(`Saved systems could not be refreshed: ${errorText(error)}`);
      return [];
    }
  }, [repositories]);

  const refreshSchedules = useCallback(async (
    systemsList = systems,
    repo = scheduleRepository,
  ) => {
    if (!repo) return;
    try {
      const perSystem = await Promise.all(
        systemsList.map((sys) => repo.listForSystem(sys.id).catch(() => [] as Schedule[])),
      );
      const flattened = perSystem.flat();
      setAllSchedules(flattened);
      setSchedulesBySystemId((prev) => {
        const next: Record<string, Schedule | undefined> = {};
        for (const sys of systemsList) {
          const list = flattened.filter((item) => item.systemId === sys.id);
          const activePersisted = list.find((item) => item.state === "active");
          const pausedPersisted = list.find((item) => item.state === "paused");
          if (activePersisted) {
            next[sys.id] = activePersisted;
          } else if (keepRunningTimersRef.current.has(sys.id) && prev[sys.id]?.state === "active") {
            next[sys.id] = prev[sys.id];
          } else if (pausedPersisted) {
            next[sys.id] = pausedPersisted;
          } else if (prev[sys.id]?.state === "paused") {
            next[sys.id] = prev[sys.id];
          }
        }
        return next;
      });
    } catch {
      // Non-fatal; schedules remain readable on next refresh.
    }
  }, [scheduleRepository, systems]);

  const refreshVersions = useCallback(async (systemId = buildRef.current?.system.id, repos = repositories) => {
    if (!repos || !systemId) {
      setVersions([]);
      return;
    }
    try {
      setVersions(await repos.systemRepository.listVersions(systemId));
    } catch {
      setVersions([]);
    }
  }, [repositories]);

  const refreshRuns = useCallback(async (
    systemId?: string | null,
    repos = repositories,
    systemsList = systems,
  ) => {
    if (!repos) return;
    try {
      let nextRuns: Run[];
      if (systemId) {
        nextRuns = await repos.runRepository.listRuns(systemId);
      } else {
        const lists = await Promise.all(systemsList.map((item) => repos.runRepository.listRuns(item.id)));
        nextRuns = lists.flat().sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      }
      setRuns(nextRuns);
      if (nextRuns.length === 0) {
        setSelectedRun(undefined);
      } else {
        setSelectedRun((current) => (current && nextRuns.some((item) => item.id === current.run.id) ? current : undefined));
        const newest = nextRuns[0];
        if (newest) {
          const aggregate = await repos.runRepository.loadRun(newest.id);
          if (aggregate) {
            setSelectedRun((current) => current ?? aggregate);
          }
        }
      }
    } catch (error) {
      setErrorMessage(`Activity history could not be refreshed: ${errorText(error)}`);
    }
  }, [repositories, systems]);

  const handleConnectOpenCode = async () => {
    if (providerBusy || providerConnected) return;
    setProviderBusy(true);
    setProviderLabel("Connecting…");
    setProviderNotice("");
    const preferredModel = providerPreferences.openCodeModel?.trim() || DEFAULT_OPENCODE_MODEL;
    let client: OpenCodeAcpClient;
    client = new OpenCodeAcpClient({
      preferredModel,
      onToolBlocked: () => {
        const notice = "OpenCode tool requests are blocked in Magtar's planning session.";
        setProviderNotice(notice);
      },
      onExit: (message) => {
        if (openCodeRef.current !== client) return;
        openCodeRef.current = null;
        setProviderConnected(false);
        setProviderLabel("Big Pickle");
        const exitNotice = `OpenCode ACP stopped: ${message}`;
        setProviderNotice(exitNotice);
        if (sectionRef.current !== "settings") {
          setErrorMessage(exitNotice);
        }
      },
    });
    try {
      const info = await client.connect();
      openCodeRef.current = client;
      setProviderConnected(true);
      setOpenCodeManuallyDisconnected(false);
      setProviderLabel(info.modelLabel);
      setOpenCodeModels(info.availableModels.length ? info.availableModels : [info.modelId]);
      setProviderNotice(`Connected in ${info.modeLabel}. Magtar runs local sample fixtures only unless adapters are approved.`);
    } catch (error) {
      setProviderConnected(false);
      setProviderLabel("Big Pickle");
      setProviderNotice(`Could not connect to OpenCode ACP: ${errorText(error)}`);
      throw error;
    } finally {
      setProviderBusy(false);
    }
  };

  const handleQuickConnectOpenCode = async () => {
    if (providerBusy || providerConnected) return;
    setErrorMessage("");
    try {
      await handleConnectOpenCode();
      const latestPrefs = loadProviderPreferences();
      if (latestPrefs.selectedProvider !== "opencode-acp") {
        const nextPreferences = { ...latestPrefs, selectedProvider: "opencode-acp" as const };
        saveProviderPreferences(nextPreferences);
        setProviderPreferences(nextPreferences);
      }
    } catch (error) {
      setErrorMessage(`Could not connect to OpenCode ACP: ${errorText(error)}`);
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

  const handleChangeOpenCodeModel = (model: string) => {
    const normalized = model.trim() || DEFAULT_OPENCODE_MODEL;
    openCodeRef.current?.setPreferredModel(normalized);
    const nextPreferences = { ...providerPreferences, openCodeModel: normalized };
    saveProviderPreferences(nextPreferences);
    setProviderPreferences(nextPreferences);
    if (providerConnected) {
      setProviderLabel(normalized);
    }
  };

  const runProviderCompletion = useCallback(async (prompt: string, systemPrompt?: string): Promise<string> => {
    setProviderBusy(true);
    try {
      if (providerPreferences.selectedProvider === "opencode-acp") {
        const openCode = await ensureOpenCodeConnected();
        await openCode.resetSession();
        const combined = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt;
        return await openCode.prompt(combined);
      }
      const messages = systemPrompt
        ? [{ role: "system" as const, content: systemPrompt }, { role: "user" as const, content: prompt }]
        : [{ role: "user" as const, content: prompt }];
      return await completeOpenAICompatible(providerPreferences.openaiCompatible, messages);
    } finally {
      setProviderBusy(false);
    }
  }, [providerPreferences]);

  const fetchLiveSources = useCallback(async (params: LiveSourceFetchParams): Promise<LiveSourceFetchResult> => {
    if (!import.meta.hot && !import.meta.env.DEV) {
      throw new Error("Live public source fetching requires Magtar's local dev runtime or desktop shell. Switch execution mode to Sample data for offline fixtures.");
    }
    const mapSourceType = (raw?: string): string => {
      switch (raw) {
        case "arxiv":
        case "ai-research":
          return "papers";
        case "github":
          return "repos";
        case "remote-jobs":
          return "opportunities";
        case "url":
          return "url";
        case "opportunities":
        case "papers":
        case "repos":
        case "news":
        case "auto":
          return raw;
        default:
          return "auto";
      }
    };
    const response = await fetch("/__magtar/fetch-sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: params.query,
        sourceType: mapSourceType(params.sourceType),
        url: params.url,
        limit: params.limit,
      }),
    });
    const payload = await response.json().catch(() => ({})) as {
      error?: string;
      fetchedAt?: string;
      warnings?: string[];
      items?: Array<{
        id?: string;
        title?: string;
        summary?: string;
        url?: string;
        sourceName?: string;
        publishedAt?: string;
        tags?: string[];
        location?: string;
      }>;
    };
    if (!response.ok) {
      throw new Error(payload.error || `Source fetch failed with HTTP ${response.status}.`);
    }
    return {
      fetchedAt: payload.fetchedAt || new Date().toISOString(),
      warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
      items: (payload.items ?? []).map((item, index) => ({
        id: item.id || `live-${index + 1}`,
        title: item.title || "Untitled result",
        url: item.url || "",
        summary: item.summary,
        sourceLabel: item.sourceName || "Web source",
        publishedAt: item.publishedAt,
        tags: item.tags,
        location: item.location,
      })),
    };
  }, []);

  const ensureOpenCodeConnected = async (): Promise<OpenCodeAcpClient> => {
    if (!openCodeRef.current) {
      if (openCodeManuallyDisconnected) {
        throw new Error("OpenCode ACP is disconnected. Reconnect it in Settings before sending this request.");
      }
      await handleConnectOpenCode();
    }
    const client = openCodeRef.current;
    if (!client) throw new Error("OpenCode ACP is not connected. Open Settings to connect.");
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

  const handleDeleteChat = async (threadId: string) => {
    if (!chatRepository) return;
    try {
      await chatRepository.deleteThread(threadId);
      setChatThreads((current) => current.filter((thread) => thread.id !== threadId));
      if (activeChatThreadId === threadId) {
        setActiveChatThreadId(null);
      }
    } catch (error) {
      setErrorMessage(`Chat could not be deleted: ${errorText(error)}`);
    }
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
              { role: "system", content: MAGTAR_CHAT_SYSTEM_PROMPT },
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
      const latestPrefs = loadProviderPreferences();
      const endpoint = validateEndpoint(latestPrefs.openaiCompatible.endpoint);
      if (!latestPrefs.openaiCompatible.model.trim()) {
        throw new Error("Set a model name before selecting this provider.");
      }
      if (new URL(endpoint).protocol === "https:" && !isLoopbackEndpoint(endpoint) && !apiKeyConfigured) {
        throw new Error("Save an API key in the desktop credential store before selecting a remote endpoint.");
      }
      const nextPreferences = { ...latestPrefs, selectedProvider: provider };
      saveProviderPreferences(nextPreferences);
      setProviderPreferences(nextPreferences);
      return;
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

  const startDraft = (goal: string, chatContext: ChatMessage[] = []) => {
    const system = createDemoSystem(goal);
    assignBuild(createBuildAggregate(system));
    setBuildChatContext(chatContext);
    setHasUnsavedChanges(true);
    setActiveSystemVersion(null);
    setVersions([]);
    setSelectedNodeId(null);
    setSelectedRun(undefined);
    setPendingApproval(null);
    setApprovedActionDigests([]);
    setRuns([]);
    setErrorMessage("");
    setSection("build");
  };

  const handleOpenBuildFromChat = (request: OpenBuildRequest) => {
    if (running || buildRef.current?.status === "building") {
      setErrorMessage("Pause the active build or cancel the running workflow before starting another draft.");
      setSection("build");
      return;
    }
    setChatHistoryOpen(false);
    setActiveChatThreadId(request.threadId);
    buildThreadIdRef.current = request.threadId;
    startDraft(request.prompt, request.messages);
    void handleGenerate(request.prompt, request.messages);
  };

  const handleNewWorkflow = () => {
    if (running || buildRef.current?.status === "building") {
      setErrorMessage("Pause the active build or cancel the running workflow before starting another draft.");
      setSection("build");
      return;
    }
    startDraft("");
  };

  const handleSectionChange = (nextSection: AppSection) => {
    setChatHistoryOpen(false);
    if (nextSection !== "settings") previousMainSectionRef.current = nextSection;
    if (nextSection === "build") {
      if (!buildRef.current) {
        startDraft("");
      } else {
        void refreshRuns(buildRef.current.system.id);
      }
    }
    setSection(nextSection);
    if (nextSection === "activity") void refreshRuns(undefined);
    if (nextSection === "systems") {
      const liveSystemId = (systems.find((item) => item.id === selectedLiveSystemId) ?? systems[0])?.id ?? null;
      void refreshRuns(liveSystemId);
    }
    if (nextSection === "schedules") void refreshSchedules();
  };

  const handleOpenSettings = () => {
    setChatHistoryOpen(false);
    setSection("settings");
  };

  const handleCloseSettings = () => setSection(previousMainSectionRef.current);

  const handleSelectSystem = async (systemId: string) => {
    setChatHistoryOpen(false);
    if (!repositories) return;
    if (running || buildRef.current?.status === "building") {
      setErrorMessage("Pause the active build or cancel the running workflow before switching systems.");
      return;
    }
    try {
      const savedSystem = await repositories.systemRepository.getSystem(systemId);
      if (!savedSystem) return;
      const aggregate = createBuildAggregate(savedSystem);
      assignBuild({ ...aggregate, status: savedSystem.status === "ready" ? "ready" : "draft" });
      setBuildChatContext([]);
      setSelectedNodeId(null);
      setHasUnsavedChanges(false);
      setPendingApproval(null);
      setApprovedActionDigests([]);
      const [version, systemVersions, savedRuns] = await Promise.all([
        repositories.systemRepository.loadVersion(savedSystem.id, savedSystem.version),
        repositories.systemRepository.listVersions(savedSystem.id),
        repositories.runRepository.listRuns(savedSystem.id),
      ]);
      setActiveSystemVersion(version ?? {
        systemId: savedSystem.id,
        version: savedSystem.version,
        savedAt: savedSystem.updatedAt,
        snapshot: savedSystem,
      });
      setVersions(systemVersions);
      setRuns(savedRuns);
      setSelectedRun(savedRuns[0] ? await repositories.runRepository.loadRun(savedRuns[0].id) : undefined);
      setErrorMessage("");
      setSection("build");
    } catch (error) {
      setErrorMessage(`System could not be reopened: ${errorText(error)}`);
    }
  };

  const streamParsedPlanToCanvas = async (
    building: BuildAggregate,
    parsed: ParsedWorkflowJson,
    summaryText: string,
  ) => {
    const stepNodes = createWorkflowNodesFromPlan(building.system, parsed.steps, createEntityId, 0)
      .map((node, index) => {
        const customConfig = parsed.steps[index]?.config;
        return customConfig ? { ...node, config: { ...node.config, ...customConfig } } : node;
      });

    const permissionGrants: PermissionGrant[] = (parsed.permissions ?? []).map((item) => {
      const targetNode = typeof item.stepIndex === "number" ? stepNodes[item.stepIndex] : stepNodes.at(-1);
      const grant: PermissionGrant = {
        id: createEntityId("permission"),
        systemId: building.system.id,
        nodeId: targetNode?.id,
        capabilityId: item.capabilityId,
        resourceScope: item.resourceScope,
        operation: item.operation,
        purpose: item.purpose,
        state: "requested",
      };
      if (targetNode) {
        targetNode.permissionIds = [...targetNode.permissionIds, grant.id];
      }
      return grant;
    });

    const emit = (event: BuildEvent) => {
      const latest = buildRef.current;
      if (!latest || latest.id !== building.id || latest.status !== "building") return;
      assignBuild(reduceBuildEvent(latest, event));
    };

    const initial = buildRef.current ?? building;
    if (!initial.plan) {
      emit(createBuildEvent(initial, "plan.created", {
        goal: building.system.goal,
        summary: summaryText,
        components: stepNodes.map(({ id, kind, title, purpose }) => ({ id, kind, title, purpose })),
      }));
    }

    for (let index = 0; index < stepNodes.length; index += 1) {
      if (buildCancelledRef.current) return;
      const node = stepNodes[index];
      const beforePropose = buildRef.current;
      if (!beforePropose || beforePropose.id !== building.id || beforePropose.status !== "building") return;
      emit(createBuildEvent(beforePropose, "component.proposed", { node: { ...node, status: "proposed" } }));
      await delay(90);
      if (buildCancelledRef.current) return;

      const beforeCreate = buildRef.current;
      if (!beforeCreate || beforeCreate.id !== building.id || beforeCreate.status !== "building") return;
      emit(createBuildEvent(beforeCreate, "component.created", { node: { ...node, status: "building" } }));

      if (index > 0) {
        const source = stepNodes[index - 1];
        const sourcePort = source.outputs[0];
        const targetPort = node.inputs[0];
        if (sourcePort && targetPort) {
          const connection = {
            id: createEntityId("connection"),
            sourceNodeId: source.id,
            sourcePortId: sourcePort.id,
            targetNodeId: node.id,
            targetPortId: targetPort.id,
            label: index === stepNodes.length - 1 ? "ranked matches" : "records",
          };
          const beforeConnect = buildRef.current;
          if (beforeConnect?.id === building.id && beforeConnect.status === "building") {
            emit(createBuildEvent(beforeConnect, "connection.created", { connection }));
          }
        }
      }
      await delay(70);
    }

    for (const permission of permissionGrants) {
      if (buildCancelledRef.current) return;
      const latest = buildRef.current;
      if (!latest || latest.id !== building.id || latest.status !== "building") return;
      emit(createBuildEvent(latest, "permission.required", { permission }));
    }

    if (buildCancelledRef.current) return;
    const finalState = buildRef.current;
    if (!finalState || finalState.id !== building.id || finalState.status !== "building") return;
    const validation = validateSystem(finalState.system);
    if (!validation.valid) throw new Error(validation.errors[0]?.message ?? "The generated workflow did not validate.");
    emit(createBuildEvent(finalState, "build.completed", {
      summary: summaryText,
      validation: { valid: true, errors: [] },
    }));
  };

  const handlePauseBuild = () => {
    const current = buildRef.current;
    if (!current || current.status !== "building") return;
    buildCancelledRef.current = true;
    void openCodeRef.current?.cancelPrompt();
    const paused = reduceBuildEvent(current, createBuildEvent(current, "build.paused", {
      reason: "Paused by user. Review or edit the partial graph below.",
    }));
    assignBuild(paused);
    setProviderBusy(false);
    setHasUnsavedChanges(true);
  };

  const handleGenerate = async (goal: string, overrideContext?: ChatMessage[]) => {
    const current = buildRef.current;
    const baseSystem = current?.system ?? createDemoSystem(goal);
    const system: System = {
      ...baseSystem,
      name: deriveSystemName(goal),
      goal: goal.trim(),
      status: "draft",
      updatedAt: new Date().toISOString(),
      permissions: [],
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
    buildCancelledRef.current = false;
    assignBuild(building);
    setHasUnsavedChanges(true);
    setSelectedNodeId(null);
    setPendingApproval(null);
    setApprovedActionDigests([]);
    setErrorMessage("");

    const fixtureCompatible = isOpportunityFixtureGoal(goal);
    const context = (overrideContext ?? buildChatContext)
      .filter((message) => message.status !== "error")
      .slice(-12)
      .map(({ role, content }) => ({ role, content }));

    try {
      setProviderBusy(true);
      if (providerPreferences.selectedProvider === "opencode-acp") {
        const openCode = await ensureOpenCodeConnected();
        if (buildCancelledRef.current) return;
        await openCode.resetSession();
        if (buildCancelledRef.current) return;

        if (fixtureCompatible) {
          let streamedText = "";
          let processedStepCount = 0;
          const plannedNodes: WorkflowNode[] = [];
          let progressQueue = Promise.resolve();
          const emit = (event: BuildEvent) => {
            const latest = buildRef.current;
            if (!latest || latest.id !== building.id || latest.status !== "building" || buildCancelledRef.current) return;
            assignBuild(reduceBuildEvent(latest, event));
          };
          const scheduleSteps = (steps: WorkflowPlanStep[]) => {
            for (const step of steps.slice(processedStepCount)) {
              const index = processedStepCount++;
              progressQueue = progressQueue.then(async () => {
                if (buildCancelledRef.current) return;
                const node = createWorkflowNodesFromPlan(building.system, [step], createEntityId, index)[0];
                const latest = buildRef.current;
                if (!latest || latest.id !== building.id || latest.status !== "building") return;
                emit(createBuildEvent(latest, "component.proposed", { node: { ...node, status: "proposed" } }));
                await delay(100);
                if (buildCancelledRef.current) return;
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
                await delay(80);
              });
            }
          };

          const initial = buildRef.current ?? building;
          emit(createBuildEvent(initial, "plan.created", {
            goal,
            summary: "Drafting workflow for local sample opportunity data.",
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
            if (buildCancelledRef.current) return;
            throw error;
          }

          if (buildCancelledRef.current) return;
          let finalSteps: WorkflowPlanStep[];
          try {
            finalSteps = parseOpenCodeWorkflowPlan(response);
          } catch (error) {
            await progressQueue.catch(() => undefined);
            throw error;
          }
          scheduleSteps(finalSteps);
          await progressQueue;
          if (buildCancelledRef.current) return;
          const latest = buildRef.current;
          if (!latest || latest.id !== building.id || latest.status !== "building") return;
          const validation = validateSystem(latest.system);
          if (!validation.valid) throw new Error(validation.errors[0]?.message ?? "The generated graph did not validate.");
          emit(createBuildEvent(latest, "build.completed", {
            summary: "Completed the opportunity workflow graph.",
            validation: { valid: true, errors: [] },
          }));
        } else {
          const response = await openCode.prompt(createOpenCodeGeneralWorkflowPrompt(goal, context));
          if (buildCancelledRef.current) return;
          const parsed = parseWorkflowJsonInput(response);
          await streamParsedPlanToCanvas(
            building,
            parsed,
            "Drafted visual workflow JSON. External tool adapters are required before this workflow can execute.",
          );
        }
      } else {
        const prompt = fixtureCompatible
          ? createOpenCodeWorkflowPrompt(goal, context)
          : createOpenCodeGeneralWorkflowPrompt(goal, context);
        const response = await completeOpenAICompatible(
          providerPreferences.openaiCompatible,
          [{ role: "user", content: prompt }],
          { jsonMode: true },
        );
        if (buildCancelledRef.current) return;
        const parsed = parseWorkflowJsonInput(response);
        if (fixtureCompatible && !parsed.permissions?.length) {
          const planNodes = createWorkflowNodesFromPlan(building.system, parsed.steps);
          setProviderBusy(false);
          for await (const event of streamBuildEvents(building.system, building.id, { nodes: planNodes, intervalMs: 120 })) {
            if (buildCancelledRef.current) break;
            const latest = buildRef.current;
            if (!latest || latest.id !== building.id || latest.status !== "building") break;
            assignBuild(reduceBuildEvent(latest, event));
          }
        } else {
          await streamParsedPlanToCanvas(
            building,
            parsed,
            fixtureCompatible
              ? "Completed the opportunity workflow graph."
              : "Drafted visual workflow JSON. External tool adapters are required before this workflow can execute.",
          );
        }
      }

      if (buildRef.current?.id === building.id) {
        setHasUnsavedChanges(true);
      }
    } catch (error) {
      if (buildCancelledRef.current) return;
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

  const handleImportJson = async (rawJson: string) => {
    if (running || buildRef.current?.status === "building") {
      throw new Error("Pause the active build or cancel the running workflow before importing JSON.");
    }
    const parsed = parseWorkflowJsonInput(rawJson);
    const goal = parsed.goal ?? buildRef.current?.system.goal ?? "Imported workflow";
    const baseSystem = createDemoSystem(goal);
    const system: System = {
      ...baseSystem,
      name: parsed.name ?? deriveSystemName(goal),
      goal,
      status: "draft",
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
    buildCancelledRef.current = false;
    assignBuild(building);
    setHasUnsavedChanges(true);
    setSelectedNodeId(null);
    setPendingApproval(null);
    setApprovedActionDigests([]);
    setErrorMessage("");
    setSection("build");

    await streamParsedPlanToCanvas(
      building,
      parsed,
      "Converted workflow JSON into the visual system map.",
    );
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

  const handleToggleNodePermission = (nodeId: EntityId) => {
    const current = buildRef.current;
    if (!current || running || current.status === "building") return;
    const node = current.system.workflow.nodes.find((item) => item.id === nodeId);
    if (!node) return;

    const existingGateIds = new Set(
      current.system.permissions
        .filter((permission) =>
          (permission.nodeId === nodeId || node.permissionIds.includes(permission.id))
          && (permission.state === "requested" || ["write", "submit", "spend", "delete"].includes(permission.operation)),
        )
        .map((permission) => permission.id),
    );

    let nextPermissions: PermissionGrant[];
    let nextNodePermissionIds: EntityId[];

    if (existingGateIds.size > 0) {
      nextPermissions = current.system.permissions.filter((permission) => !existingGateIds.has(permission.id));
      nextNodePermissionIds = node.permissionIds.filter((id) => !existingGateIds.has(id));
    } else {
      const permission: PermissionGrant = {
        id: createEntityId("permission"),
        systemId: current.system.id,
        nodeId,
        capabilityId: `${node.kind}-action-gate`,
        resourceScope: `${node.title} action`,
        operation: "submit",
        purpose: `Require explicit user approval before running "${node.title}".`,
        state: "requested",
      };
      nextPermissions = [...current.system.permissions, permission];
      nextNodePermissionIds = [...node.permissionIds, permission.id];
    }

    const nextSystem: System = {
      ...current.system,
      status: "draft",
      updatedAt: new Date().toISOString(),
      permissions: nextPermissions,
      workflow: {
        ...current.system.workflow,
        nodes: current.system.workflow.nodes.map((item) =>
          item.id === nodeId
            ? {
              ...item,
              permissionIds: nextNodePermissionIds,
              status: existingGateIds.size > 0 ? "ready" : "needs-approval",
            }
            : item,
        ),
      },
    };
    assignBuild({
      ...current,
      status: validateSystem(nextSystem).valid ? "ready" : "failed",
      system: nextSystem,
    });
    setHasUnsavedChanges(true);
  };

  const handleMoveNode = (nodeId: EntityId, position: { x: number; y: number }) => {
    const current = buildRef.current;
    if (!current || running) return;
    const existing = current.system.workflow.nodes.find((item) => item.id === nodeId);
    if (existing && Math.abs(existing.position.x - position.x) < 0.5 && Math.abs(existing.position.y - position.y) < 0.5) {
      return;
    }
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
      if (buildThreadIdRef.current) {
        const linkedThreadId = buildThreadIdRef.current;
        setSystemThreadMap((prev) => {
          const next = { ...prev, [version.systemId]: linkedThreadId };
          try { localStorage.setItem("magtar.systemThreadMap.v1", JSON.stringify(next)); } catch { /* ignore */ }
          return next;
        });
      }
      const latest = buildRef.current;
      if (latest?.system.id === version.systemId) {
        assignBuild({ ...latest, status: "ready", system: version.snapshot, error: undefined });
      }
      setActiveSystemVersion(version);
      setHasUnsavedChanges(false);
      const nextSystems = await refreshSystems(repositories);
      await Promise.all([
        refreshVersions(version.systemId, repositories),
        refreshSchedules(nextSystems),
      ]);
      return version;
    } catch (error) {
      setErrorMessage(`Save failed. Your in-memory draft is still available: ${errorText(error)}`);
      return undefined;
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicateSystem = async (targetSystemId?: string) => {
    if (!repositories || saving || running || buildRef.current?.status === "building") return;
    let source: System | undefined;
    if (targetSystemId) {
      source = await repositories.systemRepository.getSystem(targetSystemId);
    } else {
      source = buildRef.current?.system;
    }
    if (!source || source.workflow.nodes.length === 0) return;

    setSaving(true);
    setErrorMessage("");
    try {
      const now = new Date().toISOString();
      const newSystemId = createEntityId("system");
      const duplicate: System = {
        ...structuredClone(source),
        id: newSystemId,
        version: 1,
        name: deriveSystemName(`${source.name} (Copy)`),
        status: "ready",
        scheduleId: undefined,
        createdAt: now,
        updatedAt: now,
        permissions: source.permissions.map((permission) => ({ ...permission, systemId: newSystemId })),
      };
      const version = await repositories.systemRepository.saveSystem(duplicate);
      const aggregate = createBuildAggregate(version.snapshot);
      assignBuild({ ...aggregate, status: "ready" });
      setActiveSystemVersion(version);
      setHasUnsavedChanges(false);
      setSelectedNodeId(null);
      setPendingApproval(null);
      setApprovedActionDigests([]);
      setRuns([]);
      setSelectedRun(undefined);
      const nextSystems = await refreshSystems(repositories);
      await Promise.all([
        refreshVersions(version.systemId, repositories),
        refreshSchedules(nextSystems),
      ]);
      setSection("build");
    } catch (error) {
      setErrorMessage(`System could not be duplicated: ${errorText(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreVersion = async (versionNumber: number) => {
    if (!repositories || !buildRef.current || running || buildRef.current.status === "building") return;
    try {
      const restored = await repositories.systemRepository.loadVersion(buildRef.current.system.id, versionNumber);
      if (!restored) return;
      const aggregate = createBuildAggregate(restored.snapshot);
      assignBuild({ ...aggregate, status: "ready" });
      setHasUnsavedChanges(true);
      setSelectedNodeId(null);
      setPendingApproval(null);
      setApprovedActionDigests([]);
    } catch (error) {
      setErrorMessage(`Version ${versionNumber} could not be restored: ${errorText(error)}`);
    }
  };

  const updateNodeRunState = (runId: string, event: RunEvent, artifact?: Artifact) => {
    if (activeRunIdRef.current !== runId) return;
    const current = buildRef.current;
    if (!current) return;

    if (event.type === "approval.required") {
      const nodeId = event.payload.approval.nodeId;
      const system: System = {
        ...current.system,
        workflow: {
          ...current.system.workflow,
          nodes: current.system.workflow.nodes.map((node) =>
            node.id === nodeId ? { ...node, status: "needs-approval" } : node,
          ),
        },
      };
      assignBuild({ ...current, system });
      return;
    }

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

  const executeRunForSystemVersion = useCallback(async (
    version: SystemVersion,
    options: {
      approvedDigests?: string[];
      deniedDigests?: string[];
      focusBuildSection?: boolean;
      scheduledId?: string;
      modeOverride?: "live" | "fixture";
    } = {},
  ): Promise<boolean> => {
    if (!repositories) return false;
      const desiredMode = options.modeOverride ?? executionMode;
      const useLiveRunner = desiredMode === "live" || !isOpportunityFixtureGoal(version.snapshot.goal);
      if (!useLiveRunner && !isOpportunityFixtureGoal(version.snapshot.goal)) {
        if (options.focusBuildSection !== false) {
          setErrorMessage("Sample data mode supports opportunity discovery only. Switch execution mode to Live AI to run this workflow.");
        }
        return false;
      }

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
        return false;
      }

      if (options.scheduledId && scheduleRepository) {
        await scheduleRepository.recordRunStarted(options.scheduledId, run.startedAt).catch(() => undefined);
      }

      const controller = new AbortController();
      runAbortRef.current = controller;
      activeRunIdRef.current = run.id;
      runningSystemIdRef.current = version.systemId;
      setRunningSystemId(version.systemId);
      setRunning(true);
      setPendingApproval(null);
      if (options.focusBuildSection !== false) {
        setSection("build");
      }

      if (!options.scheduledId || buildRef.current?.system.id === version.systemId) {
        setSelectedRun(initialAggregate);
        setRuns((existing) => [run, ...existing.filter((item) => item.id !== run.id)]);
      }
      let aggregate = initialAggregate;
      const effectiveApprovedDigests = options.approvedDigests ?? [];

      try {
          const stream = useLiveRunner
            ? runLiveWorkflow(
              version.snapshot,
              { completePrompt: runProviderCompletion, fetchSources: fetchLiveSources },
              {
                runId: run.id,
                signal: controller.signal,
                approvedActionDigests: effectiveApprovedDigests,
                deniedActionDigests: options.deniedDigests,
              },
            )
            : runMockWorkflow(version.snapshot, {
              runId: run.id,
              intervalMs: options.scheduledId ? 80 : 280,
              signal: controller.signal,
              approvedActionDigests: effectiveApprovedDigests,
              deniedActionDigests: options.deniedDigests,
            });

          for await (const emission of stream) {
            await repositories.runRepository.appendRunEmission(emission.event, emission.artifact);
            aggregate = applyRunEvent(aggregate, emission.event, emission.artifact);
            if (activeRunIdRef.current === run.id && (!options.scheduledId || buildRef.current?.system.id === version.systemId)) {
              setSelectedRun(aggregate);
              setRuns((existing) => [aggregate.run, ...existing.filter((item) => item.id !== aggregate.run.id)]);
              updateNodeRunState(run.id, emission.event, emission.artifact);
            }
            if (emission.event.type === "approval.required") {
              setPendingApproval(emission.event.payload.approval);
            }
          }
          const refreshed = await repositories.runRepository.loadRun(run.id);
          if (refreshed && activeRunIdRef.current === run.id) setSelectedRun(refreshed);
          return true;
        } catch (error) {
          setErrorMessage(`Run stopped: ${errorText(error)}`);
          return false;
        } finally {
          if (runAbortRef.current === controller) runAbortRef.current = null;
          if (activeRunIdRef.current === run.id) {
            activeRunIdRef.current = null;
            runningSystemIdRef.current = null;
            setRunningSystemId(null);
          }
          if (aggregate.run.status !== "waiting") {
            setApprovedActionDigests([]);
          }
          setRunning(false);
          await refreshRuns(buildRef.current?.system.id ?? version.systemId, repositories);
        }
}, [executionMode, fetchLiveSources, refreshRuns, repositories, runProviderCompletion, scheduleRepository]);

  const handleRun = async (options?: { focusBuildSection?: boolean }): Promise<boolean> => {
    if (!repositories || running) return false;
    const current = buildRef.current;
    if (!current || current.status !== "ready") return false;
    if (executionMode === "fixture" && !isOpportunityFixtureGoal(current.system.goal)) {
      setErrorMessage("Sample data mode supports opportunity discovery only. Switch execution mode to Live AI to run this workflow.");
      return false;
    }

    let version = activeSystemVersion;
    if (hasUnsavedChanges || !version || version.systemId !== current.system.id || version.version !== current.system.version) {
      version = await handleSave() ?? null;
    }
    if (!version) return false;

    setApprovedActionDigests([]);
    return await executeRunForSystemVersion(version, {
      approvedDigests: [],
      focusBuildSection: options?.focusBuildSection ?? true,
    });
  };

  const handleCancelRun = () => {
    runAbortRef.current?.abort();
  };

  const handleApprovePermission = async (approval: Approval) => {
    const current = buildRef.current;
    if (!current || running) return;

    const updatedPermissions = current.system.permissions.map((permission) =>
      permission.nodeId === approval.nodeId && permission.state === "requested"
        ? { ...permission, state: "granted" as const, grantedAt: new Date().toISOString() }
        : permission,
    );
    const updatedSystem: System = {
      ...current.system,
      permissions: updatedPermissions,
      workflow: {
        ...current.system.workflow,
        nodes: current.system.workflow.nodes.map((node) =>
          node.id === approval.nodeId ? { ...node, status: "ready" } : node,
        ),
      },
    };
    assignBuild({ ...current, system: updatedSystem });

    // Draft-level requested permission review before running
    if (approval.runId === current.system.id && approval.systemVersion === 0) {
      setHasUnsavedChanges(true);
      return;
    }

    const nextApproved = Array.from(new Set([...approvedActionDigests, approval.actionDigest]));
    setApprovedActionDigests(nextApproved);
    setPendingApproval(null);

    let version = activeSystemVersion;
    if (!version || version.systemId !== approval.systemId || version.version !== approval.systemVersion) {
      version = await repositories?.systemRepository.loadVersion(approval.systemId, approval.systemVersion) ?? null;
    }
    if (!version) return;

    await executeRunForSystemVersion(version, {
      approvedDigests: nextApproved,
      focusBuildSection: true,
    });
  };

  const handleDenyPermission = async (approval: Approval) => {
    const current = buildRef.current;
    if (!current || running) return;

    if (approval.runId === current.system.id && approval.systemVersion === 0) {
      const updatedPermissions = current.system.permissions.map((permission) =>
        permission.nodeId === approval.nodeId && permission.state === "requested"
          ? { ...permission, state: "denied" as const }
          : permission,
      );
      const nextSystem: System = {
        ...current.system,
        permissions: updatedPermissions,
        workflow: {
          ...current.system.workflow,
          nodes: current.system.workflow.nodes.map((node) =>
            node.id === approval.nodeId ? { ...node, status: "blocked" } : node,
          ),
        },
      };
      assignBuild({ ...current, system: nextSystem });
      setHasUnsavedChanges(true);
      return;
    }

    setPendingApproval(null);
    let version = activeSystemVersion;
    if (!version || version.systemId !== approval.systemId || version.version !== approval.systemVersion) {
      version = await repositories?.systemRepository.loadVersion(approval.systemId, approval.systemVersion) ?? null;
    }
    if (!version) return;

    await executeRunForSystemVersion(version, {
      approvedDigests: approvedActionDigests,
      deniedDigests: [approval.actionDigest],
      focusBuildSection: true,
    });
  };

  // App-open schedule polling loop (runs only while Magtar is open)
  useEffect(() => {
    if (!scheduleRepository || !repositories) return;
    let active = true;

    const tick = async () => {
      if (!active || runningRef.current) return;
      const due = await scheduleRepository.listDue(new Date().toISOString()).catch(() => []);
      for (const schedule of due) {
        if (!active || runningRef.current) break;
        if (inFlightScheduleIdsRef.current.has(schedule.id)) continue;
        inFlightScheduleIdsRef.current.add(schedule.id);
        try {
          const targetVersion = schedule.systemVersionPolicy.kind === "pinned"
            ? await repositories.systemRepository.loadVersion(schedule.systemId, schedule.systemVersionPolicy.version)
            : await repositories.systemRepository.getSystem(schedule.systemId).then((sys) =>
              sys ? repositories.systemRepository.loadVersion(sys.id, sys.version) : undefined,
            );
          if (targetVersion) {
            await executeRunForSystemVersion(targetVersion, {
              focusBuildSection: false,
              scheduledId: schedule.id,
            });
          }
        } finally {
          inFlightScheduleIdsRef.current.delete(schedule.id);
        }
      }
    };

    const timer = window.setInterval(() => {
      void tick();
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [executeRunForSystemVersion, repositories, scheduleRepository]);

  const handleSelectRun = async (runId: EntityId) => {
    if (!repositories) return;
    try {
      const aggregate = await repositories.runRepository.loadRun(runId);
      if (aggregate) {
        setSelectedRun(aggregate);
        setRunImprovements([]);
      }
    } catch (error) {
      setErrorMessage(`Activity could not be opened: ${errorText(error)}`);
    }
  };

  const handleSuggestNodeEdit = (nodeId: EntityId, request: string) => {
    const node = buildRef.current?.system.workflow.nodes.find((item) => item.id === nodeId);
    return node ? suggestNodeEdit(node, request) : null;
  };

  const applyUpdatedSystem = (nextSystem: System, nextSelectedNodeId?: EntityId | null) => {
    const current = buildRef.current;
    if (!current) return;
    const validation = validateSystem(nextSystem);
    assignBuild({
      ...current,
      status: validation.valid ? "ready" : "failed",
      system: nextSystem,
      error: validation.errors[0],
    });
    if (nextSelectedNodeId !== undefined) setSelectedNodeId(nextSelectedNodeId);
    setHasUnsavedChanges(true);
  };

  const handleAddNode = (kind: NodeKind) => {
    const current = buildRef.current;
    if (!current || running || current.status === "building") return;
    const templateNode = createWorkflowNodesFromPlan(
      current.system,
      [{ kind, title: defaultTitleForKind(kind), purpose: defaultPurposeForKind(kind) }],
      createEntityId,
      current.system.workflow.nodes.length,
    )[0];
    const nodes = current.system.workflow.nodes;
    const anchor = (selectedNodeId ? nodes.find((node) => node.id === selectedNodeId) : undefined) ?? nodes.at(-1);
    let candidateX = anchor ? anchor.position.x + 280 : 40;
    let candidateY = anchor ? anchor.position.y : 80;
    const overlapsExisting = (x: number, y: number) =>
      nodes.some((existing) => Math.abs(existing.position.x - x) < 250 && Math.abs(existing.position.y - y) < 150);
    let guard = 0;
    while (overlapsExisting(candidateX, candidateY) && guard < 16) {
      candidateY += 180;
      if (candidateY > 620) {
        candidateY = 80;
        candidateX += 280;
      }
      guard += 1;
    }
    const positionedNode: WorkflowNode = {
      ...templateNode,
      status: "ready",
      inputs: templateNode.inputs.length ? templateNode.inputs : [{ id: `${templateNode.id}-in`, label: "Input", dataType: "opportunity-list" }],
      position: { x: candidateX, y: candidateY },
    };
    const nextSystem = addSystemNode(
      current.system,
      positionedNode,
      anchor && positionedNode.inputs.length && anchor.outputs.length ? anchor.id : undefined,
    );
    applyUpdatedSystem(nextSystem, positionedNode.id);
  };

  const handleDeleteNode = (nodeId: EntityId) => {
    const current = buildRef.current;
    if (!current || running || current.status === "building") return;
    const nextSystem = removeSystemNode(current.system, nodeId);
    applyUpdatedSystem(nextSystem, selectedNodeId === nodeId ? null : selectedNodeId);
  };

  const handleConnectNodes = (
    sourceNodeId: EntityId,
    sourcePortId: string,
    targetNodeId: EntityId,
    targetPortId: string,
  ) => {
    const current = buildRef.current;
    if (!current || running || current.status === "building") return;
    try {
      const nextSystem = connectSystemNodes(current.system, {
        id: createEntityId("connection"),
        sourceNodeId,
        sourcePortId,
        targetNodeId,
        targetPortId,
        label: "records",
      });
      applyUpdatedSystem(nextSystem);
    } catch (error) {
      setErrorMessage(`Connection could not be added: ${errorText(error)}`);
    }
  };

  const handleDisconnectEdge = (connectionId: EntityId) => {
    const current = buildRef.current;
    if (!current || running || current.status === "building") return;
    applyUpdatedSystem(disconnectSystemNodes(current.system, connectionId));
  };

  const handleUpdateAgents = (agents: Agent[]) => {
    const current = buildRef.current;
    if (!current || running || current.status === "building") return;
    applyUpdatedSystem(updateSystemAgents(current.system, agents));
  };

  const handleAssignNodeAgent = (nodeId: EntityId, agentId: EntityId | undefined) => {
    const current = buildRef.current;
    if (!current || running || current.status === "building") return;
    const nextSystem: System = {
      ...current.system,
      status: "draft",
      updatedAt: new Date().toISOString(),
      workflow: {
        ...current.system.workflow,
        nodes: current.system.workflow.nodes.map((node) =>
          node.id === nodeId ? { ...node, agentId } : node,
        ),
      },
    };
    applyUpdatedSystem(nextSystem);
  };

  const handleRenameSystem = async (name: string) => {
    const current = buildRef.current;
    const trimmed = name.trim();
    if (!current || !trimmed || running) return;
    const nextSystem: System = { ...current.system, name: trimmed, updatedAt: new Date().toISOString() };
    assignBuild({ ...current, system: nextSystem });
    if (repositories && activeSystemVersion?.systemId === current.system.id) {
      const renamed = await repositories.systemRepository.renameSystem(current.system.id, trimmed);
      if (renamed) {
        await Promise.all([refreshSystems(repositories), refreshVersions(current.system.id, repositories)]);
      }
    } else {
      setHasUnsavedChanges(true);
    }
  };

  const handleDeleteSystem = async () => {
    const current = buildRef.current;
    if (!current || running || current.status === "building") return;
    const deletedSystemId = current.system.id;
    const timer = keepRunningTimersRef.current.get(deletedSystemId);
    if (timer !== undefined) {
      window.clearInterval(timer);
      keepRunningTimersRef.current.delete(deletedSystemId);
    }
    if (scheduleRepository) {
      const existingSchedules = await scheduleRepository.listForSystem(deletedSystemId).catch(() => [] as Schedule[]);
      const cancellable = existingSchedules.filter((item) => item.state === "active" || item.state === "paused");
      if (cancellable.length > 0) {
        await Promise.all(cancellable.map((item) => scheduleRepository.cancel(item.id).catch(() => undefined)));
      }
    }
    setSchedulesBySystemId((prev) => {
      if (!(deletedSystemId in prev)) return prev;
      const next = { ...prev };
      delete next[deletedSystemId];
      return next;
    });
    if (repositories) {
      await repositories.systemRepository.deleteSystem(deletedSystemId);
      const nextSystems = await refreshSystems(repositories);
      await refreshSchedules(nextSystems);
    }
    if (selectedLiveSystemId === deletedSystemId) {
      setSelectedLiveSystemId(null);
    }
    startDraft("");
  };

  const handleAiSuggestNodeEdit = async (nodeId: EntityId, request: string) => {
    const current = buildRef.current;
    if (!current) return null;
    const node = current.system.workflow.nodes.find((item) => item.id === nodeId);
    const localSuggestion = node ? suggestNodeEdit(node, request) : null;
    if (localSuggestion && !/\b(add|insert|remove|delete|explain|why|replace|step|node)\b/i.test(request)) {
      return {
        action: "update-node",
        explanation: localSuggestion.explanation,
        patch: localSuggestion.patch,
        applyProposal: () => handleEditNode(nodeId, localSuggestion.patch),
      };
    }

    const proposal = await proposeWorkflowEditWithAi({
      system: current.system,
      selectedNodeId: nodeId,
      request,
      completePrompt: (prompt) => runProviderCompletion(prompt),
    });
    return {
      action: proposal.action,
      explanation: proposal.explanation,
      patch: "patch" in proposal ? proposal.patch : proposal,
      applyProposal: () => {
        const latest = buildRef.current;
        if (!latest || proposal.action === "explain") return;
        const nextSystem = applyWorkflowEditProposal(latest.system, proposal, createEntityId);
        applyUpdatedSystem(nextSystem);
      },
    };
  };

  const handleModifyWorkflow = async (request: string): Promise<WorkflowModifyResult> => {
    const current = buildRef.current;
    if (!current || running || current.status === "building") {
      return {
        explanation: "Wait for the current run or build to finish before modifying the workflow.",
        applied: false,
      };
    }
    try {
      const proposal = await proposeWorkflowEditWithAi({
        system: current.system,
        selectedNodeId,
        request,
        completePrompt: (prompt) => runProviderCompletion(prompt),
      });
      if (proposal.action === "explain") {
        return { explanation: proposal.explanation, applied: false };
      }
      const nextSystem = applyWorkflowEditProposal(current.system, proposal, createEntityId);
      const nextSelected = proposal.action === "remove-node" && selectedNodeId === proposal.nodeId
        ? null
        : selectedNodeId;
      applyUpdatedSystem(nextSystem, nextSelected);
      return { explanation: proposal.explanation, applied: true };
    } catch (error) {
      return {
        explanation: `Workflow update could not be applied: ${errorText(error)}`,
        applied: false,
      };
    }
  };

  const handleAnalyzeRun = async (runAggregate: RunAggregate) => {
    setAnalyzingImprovements(true);
    try {
      const canCallAi = providerPreferences.selectedProvider === "openai-compatible"
        ? Boolean(providerPreferences.openaiCompatible.model.trim())
        : !openCodeManuallyDisconnected;
      const suggestions = await analyzeRunForImprovements({
        runAggregate,
        completePrompt: canCallAi ? (prompt) => runProviderCompletion(prompt) : undefined,
      });
      setRunImprovements(suggestions);
    } finally {
      setAnalyzingImprovements(false);
    }
  };

  const handleApplyImprovement = async (improvementId: string) => {
    const suggestion = runImprovements.find((item) => item.id === improvementId);
    if (!suggestion) return;

    if (selectedRun && buildRef.current?.system.id !== selectedRun.system.id && repositories) {
      await handleSelectSystem(selectedRun.system.id);
    }

    const current = buildRef.current;
    if (current && suggestion.targetNodeId && suggestion.patch) {
      const nextSystem = patchSystemNode(current.system, suggestion.targetNodeId, suggestion.patch);
      applyUpdatedSystem(nextSystem, suggestion.targetNodeId);
    } else if (current && suggestion.targetNodeId) {
      setSelectedNodeId(suggestion.targetNodeId);
    }
    setSection("build");
  };

  const saveSystemChatEntries = (systemId: string, entries: SystemChatEntry[]) => {
    setSystemChats((prev) => {
      const next = { ...prev, [systemId]: entries.slice(-40) };
      try { localStorage.setItem("magtar.systemChats.v1", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const handleRunSystemNow = async (systemId: string): Promise<boolean> => {
    if (buildRef.current?.system.id !== systemId) {
      await handleSelectSystem(systemId);
      setSection("systems");
    }
    return await handleRun({ focusBuildSection: false });
  };

  const handleStopSystem = async (systemId: string) => {
    const timer = keepRunningTimersRef.current.get(systemId);
    if (timer !== undefined) {
      window.clearInterval(timer);
      keepRunningTimersRef.current.delete(systemId);
    }
    const activePersisted = allSchedules.filter((item) => item.systemId === systemId && item.state === "active");
    if (scheduleRepository && activePersisted.length > 0) {
      await Promise.all(activePersisted.map((item) => scheduleRepository.pause(item.id).catch(() => undefined)));
      await refreshSchedules();
    }
    setSchedulesBySystemId((prev) => ({
      ...prev,
      [systemId]: prev[systemId] ? { ...prev[systemId], state: "paused" } : undefined,
    }));
    if (runningRef.current && runningSystemIdRef.current === systemId) {
      handleCancelRun();
    }
  };

  const handleToggleKeepRunning = async (systemId: string, cadence: KeepRunningCadence) => {
    await handleStopSystem(systemId);
    const intervalMs = cadence === "15m" ? 15 * 60_000 : cadence === "1h" ? 60 * 60_000 : 24 * 60 * 60_000;
    const nowIso = new Date().toISOString();
    const syntheticSchedule: Schedule = {
      id: createEntityId("schedule"),
      systemId,
      state: "active",
      cadence: { kind: cadence === "daily" ? "daily" : "once" },
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      runtimeGuarantee: "app-open-only",
      systemVersionPolicy: { kind: "latest" },
      nextRunAt: new Date(Date.now() + intervalMs).toISOString(),
      lastRunAt: nowIso,
    };
    setSchedulesBySystemId((prev) => ({ ...prev, [systemId]: syntheticSchedule }));
    const timerId = window.setInterval(() => {
      if (!runningRef.current) {
        void handleRunSystemNow(systemId);
      }
    }, intervalMs);
    keepRunningTimersRef.current.set(systemId, timerId);
    let started = false;
    try {
      started = await handleRunSystemNow(systemId);
    } catch {
      started = false;
    }
    if (!started) {
      if (keepRunningTimersRef.current.get(systemId) === timerId) {
        window.clearInterval(timerId);
        keepRunningTimersRef.current.delete(systemId);
      }
      setSchedulesBySystemId((prev) => ({
        ...prev,
        [systemId]: prev[systemId]?.id === syntheticSchedule.id ? undefined : prev[systemId],
      }));
      await refreshSchedules();
    }
  };

  const handleToggleWorkflowActive = async (active: boolean) => {
    const current = buildRef.current;
    if (!current || running || saving || current.status === "building") return;

    if (!active) {
      await handleStopSystem(current.system.id);
      return;
    }

    const validation = validateSystem(current.system);
    if (!validation.valid) {
      assignBuild({ ...current, status: "failed", error: validation.errors[0] });
      setErrorMessage(validation.errors[0]?.message ?? "Fix validation issues before activating this workflow.");
      return;
    }

    const requiresPermissionReview = current.system.permissions.some(
      (permission) =>
        permission.state !== "granted" ||
        ["write", "submit", "spend", "delete"].includes(permission.operation),
    );
    if (requiresPermissionReview) {
      setErrorMessage("Review and approve required workflow permissions before activating.");
      return;
    }

    if (executionMode === "fixture" && !isOpportunityFixtureGoal(current.system.goal)) {
      setErrorMessage("Sample data mode supports opportunity discovery only. Switch execution mode to Live AI to activate this workflow.");
      return;
    }

    let version = activeSystemVersion;
    if (hasUnsavedChanges || !version || version.systemId !== current.system.id || version.version !== current.system.version) {
      version = await handleSave() ?? null;
    }
    if (!version) return;

    await handleToggleKeepRunning(version.systemId, "1h");
  };

  const handleSystemChatSubmit = async (systemId: string, prompt: string) => {
    const targetSystem = systems.find((s) => s.id === systemId);
    if (!targetSystem) return;
    const existing = systemChats[systemId] ?? [];
    const userEntry: SystemChatEntry = {
      id: createEntityId("sysmsg"),
      role: "user",
      content: prompt,
      createdAt: new Date().toISOString(),
    };
    const nextWithUser = [...existing, userEntry];
    saveSystemChatEntries(systemId, nextWithUser);
    setSystemChatBusy(true);
    try {
      const isModifyIntent = /\b(add|remove|filter|change|update|modify|upgrade|include|exclude)\b/i.test(prompt);
      let replyText = "";
      if (isModifyIntent) {
        const proposal = await proposeWorkflowEditWithAi({
          system: targetSystem,
          selectedNodeId: null,
          request: prompt,
          completePrompt: (p) => runProviderCompletion(p),
        });
        if (proposal && proposal.action !== "explain" && repositories) {
          const updatedSystem = applyWorkflowEditProposal(targetSystem, proposal, createEntityId);
          const savedVersion = await repositories.systemRepository.saveSystem(updatedSystem);
          const saved = savedVersion.snapshot;
          await refreshSystems();
          if (buildRef.current?.system.id === systemId) {
            assignBuild(createBuildAggregate(saved));
          }
          replyText = `Applied upgrade to **${saved.name}** (v${saved.version}): ${proposal.explanation}`;
        } else if (proposal && proposal.action === "explain") {
          replyText = proposal.explanation;
        }
      }
      if (!replyText) {
        const systemRun = selectedRun?.system.id === systemId ? selectedRun : null;
        const briefArt = systemRun?.artifacts.find((a) => a.kind === "research-brief") ?? systemRun?.artifacts[0];
        const rawBrief = briefArt?.content;
        const briefMarkdown = typeof rawBrief === "string"
          ? rawBrief
          : rawBrief && typeof rawBrief === "object" && !Array.isArray(rawBrief) && typeof (rawBrief as { markdown?: unknown }).markdown === "string"
            ? (rawBrief as { markdown: string }).markdown
            : "";
        const richestListArtifact = systemRun?.artifacts
          .filter((a) => Array.isArray(a.content) && a.content.length > 0)
          .sort((a, b) => (Array.isArray(b.content) ? b.content.length : 0) - (Array.isArray(a.content) ? a.content.length : 0))[0];
        const itemRecords = Array.isArray(richestListArtifact?.content)
          ? richestListArtifact.content.slice(0, 10).map((entry) => {
              const obj = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
              return `- ${String(obj.title ?? "Untitled")}${obj.organization ? ` (${String(obj.organization)})` : ""}${obj.url ? ` — ${String(obj.url)}` : ""}${obj.notes ? `: ${String(obj.notes).slice(0, 180)}` : ""}`;
            }).join("\n")
          : "";
        const brief = [briefMarkdown, itemRecords ? `Fetched items (${richestListArtifact?.title ?? "items"}):\n${itemRecords}` : ""]
          .filter(Boolean)
          .join("\n\n");
        const linkedThreadIdForHistory = systemThreadMap[systemId];
        const linkedThreadForHistory = linkedThreadIdForHistory ? chatThreads.find((t) => t.id === linkedThreadIdForHistory) : undefined;
        const sharedMessages = linkedThreadForHistory
          ? [...linkedThreadForHistory.messages, userEntry]
          : nextWithUser;
        const recentHistory = sharedMessages
          .slice(-5)
          .map((m) => `${m.role === "user" ? "User" : "Magtar"}: ${m.content.slice(0, 400)}`)
          .join("\n");
        const contextPrompt = [
          "Answer the user using the orchestration goal, latest run output, and fetched items below. Quote concrete titles, sources, and links present in the data; do not ask the user to supply items if they appear in Fetched items.",
          `System: ${targetSystem.name} (v${targetSystem.version})`,
          `Goal: ${targetSystem.goal}`,
          `Steps: ${targetSystem.workflow.nodes.map((n) => `${n.title} (${n.kind})`).join(", ")}`,
          brief ? `Latest Run Output:\n${brief.slice(0, 3500)}` : "No run output recorded yet.",
          recentHistory ? `Conversation context:\n${recentHistory}` : "",
          `User question: ${prompt}`,
        ].filter(Boolean).join("\n\n");
        replyText = await runProviderCompletion(contextPrompt);
      }
      const finalReply: SystemChatEntry = {
        id: createEntityId("sysmsg"),
        role: "assistant",
        content: replyText,
        createdAt: new Date().toISOString(),
        status: "complete",
      };
      saveSystemChatEntries(systemId, [...nextWithUser, finalReply]);
      const linkedThreadId = systemThreadMap[systemId];
      if (linkedThreadId && chatRepository) {
        const linkedThread = chatThreads.find((t) => t.id === linkedThreadId);
        if (linkedThread) {
          const updatedThread: ChatThread = {
            ...linkedThread,
            preview: replyText.slice(0, 140),
            updatedAt: finalReply.createdAt,
            messages: [
              ...linkedThread.messages,
              { id: userEntry.id, role: "user", content: userEntry.content, createdAt: userEntry.createdAt, status: "complete" },
              { id: finalReply.id, role: "assistant", content: finalReply.content, createdAt: finalReply.createdAt, status: "complete" },
            ],
          };
          setChatThreads((curr) => [updatedThread, ...curr.filter((t) => t.id !== updatedThread.id)]);
          void chatRepository.saveThread(updatedThread);
        }
      }
    } catch (error) {
      saveSystemChatEntries(systemId, [
        ...nextWithUser,
        { id: createEntityId("sysmsg"), role: "assistant", content: `Could not reach model: ${errorText(error)}`, createdAt: new Date().toISOString(), status: "error" },
      ]);
    } finally {
      setSystemChatBusy(false);
    }
  };

  const resolvedScheduleSystemId = (selectedScheduleSystemId && systems.some((item) => item.id === selectedScheduleSystemId))
    ? selectedScheduleSystemId
    : (build?.system.id && systems.some((item) => item.id === build.system.id))
      ? build.system.id
      : (selectedLiveSystemId && systems.some((item) => item.id === selectedLiveSystemId))
        ? selectedLiveSystemId
        : (systems[0]?.id ?? null);

  useEffect(() => {
    let active = true;
    if (!repositories || !resolvedScheduleSystemId) {
      setSelectedScheduleVersion(null);
      return;
    }
    const targetSystem = systems.find((item) => item.id === resolvedScheduleSystemId);
    if (!targetSystem) {
      setSelectedScheduleVersion(null);
      return;
    }
    void repositories.systemRepository.loadVersion(targetSystem.id, targetSystem.version).then((loaded) => {
      if (!active) return;
      setSelectedScheduleVersion(loaded ?? {
        systemId: targetSystem.id,
        version: targetSystem.version,
        savedAt: targetSystem.updatedAt,
        snapshot: targetSystem,
      });
    }).catch(() => {
      if (active) {
        setSelectedScheduleVersion({
          systemId: targetSystem.id,
          version: targetSystem.version,
          savedAt: targetSystem.updatedAt,
          snapshot: targetSystem,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [repositories, resolvedScheduleSystemId, systems]);

  const activeScheduleCount = (() => {
    const activeIds = new Set<string>();
    for (const item of allSchedules) {
      if (item.state === "active") activeIds.add(item.id);
    }
    for (const item of Object.values(schedulesBySystemId)) {
      if (item?.state === "active") activeIds.add(item.id);
    }
    return activeIds.size;
  })();

  const defaultModelLabel = providerPreferences.selectedProvider === "openai-compatible"
    ? (providerPreferences.openaiCompatible.model.trim() || "Local model")
    : (providerConnected ? providerLabel : (providerPreferences.openCodeModel ?? DEFAULT_OPENCODE_MODEL));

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
  const activeLiveSystem = systems.find((item) => item.id === selectedLiveSystemId) ?? systems[0] ?? null;
  const scopedLiveRun = activeLiveSystem && selectedRun?.system.id === activeLiveSystem.id ? selectedRun : undefined;
  const scopedLiveImprovements = scopedLiveRun ? runImprovements : [];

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
      selectedProvider={providerPreferences.selectedProvider}
      localModelLabel={providerPreferences.openaiCompatible.model}
      openCodeConnected={providerConnected}
      openCodeBusy={providerBusy}
      openCodeLabel={providerLabel}
      activeScheduleCount={activeScheduleCount}
      onQuickConnectOpenCode={() => { void handleQuickConnectOpenCode(); }}
      onSelectSystem={handleSelectSystem}
      onDuplicateSystem={(systemId) => { void handleDuplicateSystem(systemId); }}
      onNewWorkflow={handleNewWorkflow}
      onNewChat={handleNewChat}
      onSelectChat={handleSelectChat}
      onDeleteChat={(threadId) => { void handleDeleteChat(threadId); }}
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
          <div className="chat-route" hidden={section !== "chat"}>
            <ChatScreen
              thread={activeChatThread}
              busy={chatBusy || providerBusy}
              selectedProvider={providerPreferences.selectedProvider}
              localModelLabel={providerPreferences.openaiCompatible.model}
              openCodeConnected={providerConnected}
              openCodeBusy={providerBusy}
              openCodeLabel={providerLabel}
              onConnectOpenCode={handleQuickConnectOpenCode}
              onSubmitMessage={handleChatSubmit}
              onOpenBuild={handleOpenBuildFromChat}
              onBackToHistory={() => setChatHistoryOpen((open) => !open)}
              onOpenSettings={handleOpenSettings}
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
                  pendingApproval={pendingApproval?.systemId === build.system.id ? pendingApproval : undefined}
                  versions={versions}
                  hasSavedVersion={Boolean(activeSystemVersion)}
                  executionMode={executionMode}
                  latestRun={selectedRun?.system.id === build.system.id ? selectedRun : undefined}
                  runs={runs}
                  improvements={selectedRun?.system.id === build.system.id ? runImprovements : []}
                  defaultModelLabel={defaultModelLabel}
                  workflowActive={schedulesBySystemId[build.system.id]?.state === "active"}
                  onChangeExecutionMode={setExecutionMode}
                  onRenameSystem={(name) => { void handleRenameSystem(name); }}
                  onDeleteSystem={() => { void handleDeleteSystem(); }}
                  scheduleSlot={activeSystemVersion && scheduleRepository ? (
                    <SchedulePanel
                      systemVersion={activeSystemVersion}
                      repository={scheduleRepository}
                      onChanged={() => { void refreshSchedules(); }}
                    />
                  ) : null}
                  onGenerate={handleGenerate}
                  onModifyWorkflow={handleModifyWorkflow}
                  onSelectNode={setSelectedNodeId}
                  onSelectRun={(runId) => { void handleSelectRun(runId); }}
                  onApplyImprovement={(improvementId) => { void handleApplyImprovement(improvementId); }}
                  onToggleActive={handleToggleWorkflowActive}
                  onAddNode={handleAddNode}
                  onDeleteNode={handleDeleteNode}
                  onConnectNodes={handleConnectNodes}
                  onDisconnectEdge={handleDisconnectEdge}
                  onEditNode={handleEditNode}
                  onSuggestNodeEdit={handleSuggestNodeEdit}
                  onAiSuggestNodeEdit={handleAiSuggestNodeEdit}
                  onMoveNode={handleMoveNode}
                  onUpdateAgents={handleUpdateAgents}
                  onAssignNodeAgent={handleAssignNodeAgent}
                  onSave={() => { void handleSave(); }}
                  onRun={() => { void handleRun(); }}
                  onOpenActivity={() => handleSectionChange("activity")}
                  onBackToChat={() => handleSectionChange("chat")}
                  onPauseBuild={handlePauseBuild}
                  onCancelRun={handleCancelRun}
                  onDuplicate={() => { void handleDuplicateSystem(); }}
                  onApprovePermission={(approval) => { void handleApprovePermission(approval); }}
                  onDenyPermission={(approval) => { void handleDenyPermission(approval); }}
                  onToggleNodePermission={handleToggleNodePermission}
                  onExportJson={() => serializeSystemToJson(build.system)}
                  onImportJson={handleImportJson}
                  onRestoreVersion={(versionNumber) => { void handleRestoreVersion(versionNumber); }}
                />
              </Suspense>
            </div>
          )}
          {section === "systems" && (
            <div className="systems-route" style={{ height: "100%", minHeight: 0 }}>
              <Suspense fallback={<RouteLoading label="Loading Systems…" />}>
                <SystemsWorkspace
                  systems={systems}
                  selectedSystemId={activeLiveSystem?.id ?? null}
                  latestRun={scopedLiveRun}
                  schedulesBySystemId={schedulesBySystemId}
                  runningSystemId={running ? runningSystemId : null}
                  chatBySystemId={Object.fromEntries(
                    systems.map((sys) => {
                      const linkedThreadId = systemThreadMap[sys.id];
                      const linkedThread = linkedThreadId ? chatThreads.find((t) => t.id === linkedThreadId) : undefined;
                      const base = linkedThread
                        ? linkedThread.messages.map((m) => ({
                            id: m.id,
                            role: m.role,
                            content: m.content,
                            createdAt: m.createdAt,
                            status: m.status === "error" ? "error" as const : "complete" as const,
                          }))
                        : (systemChats[sys.id] ?? []);
                      return [sys.id, base];
                    }),
                  )}
                  chatBusy={systemChatBusy}
                  improvements={scopedLiveImprovements}
                  analyzingImprovements={analyzingImprovements}
                  onSelectSystem={(id) => {
                    setSelectedLiveSystemId(id);
                    void refreshRuns(id);
                  }}
                  onRunNow={async (id) => { await handleRunSystemNow(id); }}
                  onToggleKeepRunning={handleToggleKeepRunning}
                  onStopSystem={handleStopSystem}
                  onOpenInBuild={(id) => { void handleSelectSystem(id); }}
                  onSendChat={handleSystemChatSubmit}
                  onSuggestUpgrades={(id) => {
                    if (selectedRun?.system.id === id) void handleAnalyzeRun(selectedRun);
                  }}
                  onApplyUpgrade={(_id, suggestion) => { void handleApplyImprovement(suggestion.id); }}
                />
              </Suspense>
            </div>
          )}
          <div className="activity-route" hidden={section !== "activity"}>
            <Suspense fallback={<RouteLoading label="Loading Activity…" />}>
              <ActivityPanel
                runs={runs}
                selectedRun={selectedRun}
                improvements={runImprovements}
                analyzingImprovements={analyzingImprovements}
                onSelectRun={(runId) => { void handleSelectRun(runId); }}
                onBack={() => handleSectionChange(buildRef.current ? "build" : "chat")}
                onAnalyzeRun={handleAnalyzeRun}
                onApplyImprovement={(improvementId) => { void handleApplyImprovement(improvementId); }}
              />
            </Suspense>
          </div>
          {section === "schedules" && (
            <div className="schedules-route">
              <div className="schedules-route__shell">
                <header className="schedules-route__header">
                  <div className="schedules-route__title-group">
                    <p className="eyebrow">MAGTAR / SCHEDULES</p>
                    <h1>Schedules</h1>
                    <p className="muted">Configure recurring or one-time app-open schedules for your saved workflows.</p>
                  </div>
                  {systems.length > 0 && (
                    <div className="schedules-route__picker">
                      <label htmlFor="schedules-system-select">Workflow</label>
                      <select
                        id="schedules-system-select"
                        value={resolvedScheduleSystemId ?? ""}
                        onChange={(event) => setSelectedScheduleSystemId(event.target.value)}
                      >
                        {systems.map((sys) => (
                          <option key={sys.id} value={sys.id}>
                            {sys.name} (v{sys.version})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </header>
                {selectedScheduleVersion && scheduleRepository ? (
                  <SchedulePanel
                    systemVersion={selectedScheduleVersion}
                    repository={scheduleRepository}
                    onChanged={() => { void refreshSchedules(); }}
                  />
                ) : (
                  <section className="schedules-route__empty">
                    <p className="telemetry">NO SAVED SYSTEMS</p>
                    <h2>Save a workflow before scheduling</h2>
                    <p className="muted">Build and save a ready workflow first, then configure its app-open schedule here.</p>
                    <button
                      type="button"
                      className="primary-action"
                      onClick={() => handleSectionChange("build")}
                    >
                      Open Build workspace
                    </button>
                  </section>
                )}
              </div>
            </div>
          )}
          {section === "settings" && (
            <div className="settings-route">
              <SettingsScreen
                selectedProvider={providerPreferences.selectedProvider}
                compatibleSettings={providerPreferences.openaiCompatible}
                apiKeyConfigured={apiKeyConfigured}
                desktopCredentialStore={desktopCredentialStore}
                credentialStoreNote={
                  isTauri()
                    ? undefined
                    : desktopCredentialStore
                      ? "Saved locally on this device (never in browser localStorage). Remote HTTPS requests run through Magtar's local dev server."
                      : undefined
                }
                openCodeConnected={providerConnected}
                openCodeBusy={providerBusy}
                openCodeLabel={providerLabel}
                openCodeNotice={providerNotice}
                openCodeModel={providerPreferences.openCodeModel ?? DEFAULT_OPENCODE_MODEL}
                openCodeModels={openCodeModels}
                onBack={handleCloseSettings}
                onSelectProvider={handleSelectProvider}
                onSaveCompatibleSettings={handleSaveCompatibleSettings}
                onSaveApiKey={async (apiKey) => { await storeApiKey(apiKey); setApiKeyConfigured(true); }}
                onRemoveApiKey={async () => { await removeApiKey(); setApiKeyConfigured(false); }}
                onTestCompatible={(settings) => testOpenAICompatible(settings)}
                onConnectOpenCode={handleConnectOpenCode}
                onDisconnectOpenCode={handleDisconnectOpenCode}
                onChangeOpenCodeModel={handleChangeOpenCodeModel}
              />
            </div>
          )}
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

function defaultTitleForKind(kind: NodeKind): string {
  switch (kind) {
    case "source-search":
      return "Collect live sources";
    case "normalize":
      return "Normalize records";
    case "eligibility-filter":
      return "Filter by criteria";
    case "rank":
      return "Rank top items";
    case "prepare-brief":
      return "Prepare review brief";
  }
}

function defaultPurposeForKind(kind: NodeKind): string {
  switch (kind) {
    case "source-search":
      return "Gather relevant public items for the system goal.";
    case "normalize":
      return "Deduplicate and standardize incoming records.";
    case "eligibility-filter":
      return "Keep items matching the requested criteria.";
    case "rank":
      return "Prioritize items by relevance and timeliness.";
    case "prepare-brief":
      return "Synthesize a structured Markdown brief with citations.";
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function detectRunningLocalModelServer(): Promise<(OpenAICompatibleSettings & { availableModels: string[] }) | null> {
  for (const endpoint of ["http://127.0.0.1:11434/v1", "http://127.0.0.1:8001/v1"]) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 900);
      const response = await fetch(`${endpoint}/models`, { signal: controller.signal }).finally(() => {
        window.clearTimeout(timer);
      });
      if (!response.ok) continue;
      const payload = await response.json() as { data?: Array<{ id?: unknown }> };
      const availableModels = (payload.data ?? [])
        .map((item) => (typeof item?.id === "string" ? item.id.trim() : ""))
        .filter(Boolean);
      if (availableModels.length > 0) {
        return { endpoint, model: availableModels[0], availableModels };
      }
    } catch {
      // Try next local endpoint.
    }
  }
  return null;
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
