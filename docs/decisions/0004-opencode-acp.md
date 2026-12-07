# Decision 0004: OpenCode ACP for the first live model route

**Status:** Accepted for the first vertical slice  
**Date:** 2026-12-07

## Context

Magtar's mock planner and fixture executor already verify event ordering, graph editing, and local results. The user requested a working local OpenCode connection and explicitly selected Big Pickle, while preferring ACP over downloading a local model.

## Options considered

1. Keep the first slice deterministic only.
2. Add direct provider APIs and credential handling to Magtar.
3. Launch OpenCode's local `opencode acp` subprocess and select Big Pickle per ACP session.
4. Install a local model runtime and download a model immediately.

## Decision

Use OpenCode ACP as Magtar's first live planning/chat route. Select `opencode/big-pickle` in the session using ACP config options, without changing the user's OpenCode global configuration. Retain local deterministic fixtures for workflow execution. Do not install a local model while ACP + Big Pickle connects and returns valid output.

## Reasons and tradeoffs

- ACP is a local subprocess protocol that avoids building a separate provider SDK for the first model-backed test.
- The model is selected explicitly from the session's enabled model options, preventing silent use of a different default.
- OpenCode still controls the provider endpoint and credentials; the local ACP process does not imply local inference or zero network use.
- Chat/plan prompts can call the model, but tool permission requests are rejected and no external tools are available in Magtar's planning flow.
- The mock runner remains reproducible and does not pretend to fetch live data.

## Consequences

- The user must have OpenCode installed and configured with access to Big Pickle.
- Tauri and Vite development use separate transports, both scoped to an app-data workspace.
- Provider controls belong in Settings. Provider labels and mock transport diagnostics stay out of the main Chat/Build chrome.
- If ACP fails in future testing, diagnose installation, auth, and model availability first; evaluate a local runtime only then.
- General data sources and consequential actions remain blocked until Magtar has a permission-aware tool gateway.

## Evidence

- [OpenCode ACP research](../research/opencode-acp.md)
- [OpenCode ACP documentation](https://opencode.ai/docs/cli/acp/)
- [OpenCode model documentation](https://opencode.ai/docs/models/)
