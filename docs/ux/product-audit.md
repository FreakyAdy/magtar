# Magtar product audit

**Date:** 2026-12-07  
**Scope:** Current browser-preview app, repository contracts, Build workspace, and the supplied ChatGPT references.

## Summary

The repository already contains the main Build slice: incremental graph events, a selectable canvas, scoped direct edits, deterministic execution, Activity, and versioned system persistence. OpenCode ACP is connected through the app, but provider setup and chat-history navigation are not yet centralized or persistent. The current mock runner supports opportunity fixtures only, so it must not be presented as a general-purpose executor.

The app should treat Chat as the central conversation area, keep history and Settings in the workspace sidebar, and use Settings as the single place to connect OpenCode, configure a local endpoint, or manage credentials. Build should keep the graph prominent, explain run access before the Run action, and hide diagnostics under the sidebars or disclosures.

## Evidence and findings

| Area | Evidence in current code | Finding |
| --- | --- | --- |
| Chat history | `ChatScreen` owns a short-lived conversation view; `App.tsx` has no conversation repository or history model. | Conversations cannot be reopened after leaving Chat or restarting the app. Add saved threads, new-chat, and back navigation. |
| Chat output | Chat renders response strings as plain text. | Headings, lists, tables, and code need structured Markdown rendering and consistent message alignment. |
| Centering | The app shell owns the main content width and navigation placement. | Center Chat within its usable conversation area after accounting for the sidebar; do not center it relative to the full window. |
| Provider controls | Connect/disconnect controls existed in Chat and the Build composer; the shell footer also names the active provider/mock. | Duplicated provider state makes the app feel like a demo. Keep provider controls in Settings, with one shared status source. The Build composer control has been removed. |
| Build starter state | `BuildWorkspace` starts with an empty system and no preloaded sample graph. | Keep this blank outcome-first start. The collapsed Build plan is generated from the current request, not a sample template, so it remains useful. |
| Mock execution scope | `runMockWorkflow` reads the bundled opportunity fixture dataset; planner node kinds are limited to search, normalize, filter, rank, and brief. | Label this as local sample data. Do not imply live web research, arbitrary file access, or generic workflow execution. |
| Permission checks | Nodes reference permissions through `permissionIds`; the mock runner halts and records an approval event for ungranted access and consequential operations. The current opportunity graph declares no permissions. | Show the actual requested/granted state before a run. Do not show invented Council verdicts or approval buttons unless backed by an approval callback. |
| Approval completion | `runMockWorkflow` can emit `approval.required`; the current app has no complete grant/approve/retry UI. | The runner fails closed, but a user cannot resolve the checkpoint yet. Add an explicit permission decision and resume path before enabling external tools. |
| Natural-language node edits | `suggestNodeEdit` is a deterministic helper with a small supported rule set. | The Inspector now calls this a “Quick edit” and reports unsupported requests plainly. A provider-backed edit action remains follow-up work. |
| Settings and credentials | There is no Settings route. The browser repository uses localStorage for workspace data; the secret-store stub rejects writes. | Add only provider and privacy controls needed for the first slice. Never save an API key in localStorage or a system definition. |
| Navigation labels | The shell exposes `LOCAL / 01`, a provider-status footer, and Activity, but no Settings/history navigation. | Remove unexplained local/build codes and redundant provider footer text; provide clear Chat, Build, Activity, Settings, and conversation navigation. |
| Scheduling | No schedule controls or scheduler repository are implemented. | Keep scheduling visibly deferred until run-once, permission handling, and an app-open/OS runtime guarantee are implemented. |

## Build changes in this audit

- Removed the OpenCode connect/disconnect widget and provider label from the Build composer. Its status now describes build progress only.
- Removed “Review checks · local mock,” which implied a real independent review service. The Build sidebar now has a collapsed **Run access** panel backed by the actual workflow permissions.
- The no-permission state says the current runner reads bundled opportunity samples and does not contact outside sources or take external actions. Declared grants show their real operation, scope, purpose, and state.
- Renamed the generated outline to **Build plan** to distinguish it from a sample template.
- Reworded Inspector’s deterministic node-rule helper to **Quick edit** so it is not mistaken for a model-backed Operator action.
- Removed “local mock” wording from node access details and empty-state progress copy.

## Next implementation steps

1. Persist chat threads through the same repository boundary as systems and runs; add new-chat, select-thread, and back navigation.
2. Add a focused Settings screen that uses the existing ACP connection with `opencode/big-pickle`; store provider status centrally and expose it only in Settings.
3. Configure a local OpenAI-compatible endpoint as an optional provider. Store API credentials only through a native OS credential store; do not silently install a model while ACP works.
4. Route assistant messages and supported Build plans through the selected provider. Keep workflow execution on explicit, labeled fixtures until real tool adapters are implemented.
5. Implement a permission decision record and a visible approve/deny checkpoint before adding external reads or consequential operations.
6. Verify Chat history, settings persistence, ACP connection/disconnection, Build permission states, Inspector scrolling, and the run/activity/save/reopen flow at laptop and narrow widths.

## Risks and open questions

- Native Tauri commands have not been compiled in this environment because Rust/Cargo are unavailable; browser preview alone cannot verify OS credential storage or process lifecycle.
- OpenCode ACP is a local process protocol, but the selected OpenCode model may use the account's configured remote provider. The interface must not label Big Pickle as local inference.
- The opportunity fixture runner does not execute arbitrary generated node semantics. Either restrict runnable systems to supported fixtures or add real adapters before claiming broader execution.
- Permission events currently stop execution but lack a complete user decision/resume flow.
- Scheduling controls and execution while the app is closed remain unimplemented.

## Verification basis

- Code inspection of `src/features/build/BuildWorkspace.tsx`, `src/domain/planner.ts`, `src/domain/orchestrator.ts`, `src/App.tsx`, and `src/persistence/repositories.ts`.
- The repository’s current implementation record and domain tests provide the existing run, permission-gate, and persistence behavior.
- The full website audit requires another integrated browser pass after Chat and Settings agents finish their changes.
