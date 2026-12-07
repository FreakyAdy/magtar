# Vertical slice UI contracts

**Status:** Shared implementation interface

`App` owns provider calls, repositories, current drafts/runs, and navigation. Feature screens render current domain state and emit user intent; they do not create domain IDs or call storage directly.

## Chat and history

Chat receives one persistent thread at a time. It returns the submitted text with the current thread ID; `App` saves the user message, sends the selected thread transcript to a clean ACP session or the compatible endpoint, then persists the assistant reply. Build handoff contains the original request and the full visible thread context.

```ts
interface ChatScreenProps {
  thread: ChatThread | null;
  busy: boolean;
  onSubmitMessage(prompt: string, threadId: string | null): void | Promise<void>;
  onOpenBuild(request: { prompt: string; threadId: string; messages: ChatMessage[] }): void;
  onBackToHistory?(): void;
}
```

`ChatHistoryRepository` supports list/get/save and uses SQLite in Tauri or local browser storage in preview. Thread data contains conversation text only, not credentials.

## Build workspace

`BuildWorkspace` projects canonical `build.system.workflow` data into React Flow and emits user intents. Construction and provider output are separate: a model plan is parsed into ordered `BuildEvent`s before the reducer updates the aggregate. ACP emits complete step objects as they arrive; compatible endpoints currently return a complete plan and use the same event reducer afterward.

```ts
interface BuildWorkspaceProps {
  build: BuildAggregate;
  selectedNodeId: EntityId | null;
  saving: boolean;
  running: boolean;
  hasUnsavedChanges: boolean;
  onGenerate(goal: string): void;
  onSelectNode(nodeId: EntityId | null): void;
  onEditNode(nodeId: EntityId, patch: NodePatch): void;
  onSuggestNodeEdit(nodeId: EntityId, request: string): NodeEditProposal | null;
  onMoveNode(nodeId: EntityId, position: CanvasPosition): void;
  onSave(): void;
  onRun(): void;
  onOpenActivity(): void;
}
```

Direct node edits preserve IDs, unrelated configuration, and positions. Run saves an immutable system version first. The initial executor only accepts opportunity-discovery goals and runs bundled local fixtures.

## Settings and providers

Settings owns the OpenCode ACP connection actions, OpenAI-compatible endpoint/model preferences, and API-key UX. Provider preferences contain no secrets. Native key commands store the key in the OS credential store; browser preview refuses remote/API-key requests and supports loopback endpoints for development.

```ts
interface ProviderPreferences {
  selectedProvider: "opencode-acp" | "openai-compatible";
  openaiCompatible: { endpoint: string; model: string };
}
```

OpenCode ACP explicitly selects `opencode/big-pickle` in each new conversation session and rejects ACP tool permissions. ACP runs locally, but the configured model service may be remote.

## Activity and persistence

`ActivityPanel` receives persisted run summaries and a selected aggregate. Selecting a run exposes the ordered events, per-node outputs, fixture sources, and safe errors without rewriting history.

```ts
interface ActivityPanelProps {
  runs: Run[];
  selectedRun?: RunAggregate;
  onSelectRun(runId: EntityId): void;
}
```

Saving creates a version snapshot. A run pins that version. Activity, artifacts, and saved systems remain available after reopening through their repositories.

## Permission boundary

The first generated workflow uses bundled opportunity fixtures and requests no external capabilities. Run Access displays that scope before execution. If any future workflow requests an ungranted or consequential capability, the orchestrator fails closed; a complete approve/deny/resume UI must be implemented before external tools are enabled.
