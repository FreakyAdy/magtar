# Decision 0001: desktop shell

**Status:** Recommended; confirm at architecture integration  
**Date:** 2026-12-07  
**Deciders:** Magtar build team  
**Research:** [Desktop shell comparison](../research/desktop-stack.md)

## Context

Magtar is a desktop-first AI system builder. It needs a cross-platform web UI, local-first persistence, inspectable permission boundaries, and a path to packaged updates. The first vertical slice uses deterministic mocks, so the chosen shell should not force the model or workflow domain into platform-specific code. The repository has no application scaffold yet.

## Options considered

### Tauri 2

Uses a system WebView with a Rust native core. Tauri provides per-window capabilities, plugin permissions and filesystem scopes, cross-platform bundle tooling, and a signed updater plugin. It supports desktop and mobile targets. It requires Rust and platform-specific build dependencies; macOS/Linux render through OS WebKit, and Linux distributions need WebKitGTK dependencies.

### Electron

Bundles Chromium and Node.js and separates renderer and main processes. Electron offers familiar JS/TS development, strong renderer isolation when configured correctly, Chromium DevTools, Forge packaging, and built-in macOS/Windows auto-updates. It has no built-in Linux auto-updater and requires the project to maintain a narrow preload/IPC API. Bundling Chromium/Node increases the runtime package.

## Decision

Recommend **Tauri 2** for the initial desktop shell. Keep domain types, mock planning/execution, validation, persistence interfaces, and UI state in TypeScript. Use Rust only for specific native commands behind typed interfaces.

## Reasons and tradeoffs

- Tauri's capabilities and path scopes map naturally to Magtar's least-authority desktop design.
- Official plugins cover expected local needs including file access, SQL, logging, secure storage, and signed updates; the official release tracker showed active project/plugin releases through Nov 2026.
- The shell supports the desktop targets and keeps later clients possible without moving the domain model into Rust.
- This choice adds Rust to developer setup and requires OS-specific verification for WebView behavior. The UI team must retain browser previewability and avoid coupling React components to Tauri APIs.
- Electron may be a better choice if browser consistency and all-JavaScript debugging prove more important than native capability configuration during implementation.

## Consequences and follow-up

1. Add a shell adapter layer so frontend/domain code imports no Tauri APIs directly.
2. Limit filesystem access to Magtar's app data/config locations by default; any user-selected import/export path must be explicit.
3. Make every native command validate arguments and enforce domain-level permission checks; the Tauri capability manifest is an additional boundary, not the only one.
4. Configure and test Tauri on the intended OS targets before promising cross-platform support.
5. Do not enable production auto-update until release signing and key storage are designed.
6. Revisit this decision after the vertical slice if Rust setup or WebView differences materially slow the build.
