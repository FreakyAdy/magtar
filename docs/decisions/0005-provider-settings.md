# Decision 0005: Provider settings and API key storage

**Status:** Accepted for the first desktop provider settings pass  
**Date:** 2026-12-07

## Context

Magtar needs a real provider setup path. The current preferred test route is OpenCode ACP using Big Pickle. Users may also want an OpenAI-compatible local model or HTTPS endpoint. The UI must never imply that ACP means local inference, and API keys must not be stored in browser `localStorage` or system definitions.

## Options considered

1. Continue with a mock-only provider and add no settings.
2. Put API keys into browser storage and call all model endpoints from React.
3. Keep OpenCode ACP as the default, add an OpenAI-compatible adapter, put endpoint/model preferences in local settings, and keep the API key in the OS credential store behind native commands.

## Decision

Choose option 3.

- ACP remains the default and selects `opencode/big-pickle` for the current ACP session without changing the user's OpenCode default configuration.
- Non-secret provider preferences (endpoint, model name, selected provider) are saved locally.
- The native Tauri process stores and reads an optional API key through the OS credential store. The API key is never returned to the webview and is not written to local browser storage.
- Tauri builds send OpenAI-compatible prompts through a native Rust request command. Browser preview supports loopback HTTP endpoints without a key, for development only.
- Remote endpoints require HTTPS. Loopback HTTP endpoints are allowed for local model servers. The native request disables redirects and does not send the remote API key to a loopback server.
- No runtime or local-model weights are installed as part of this decision. ACP is working, so Big Pickle remains the current test provider.

## Consequences

- Settings can configure and test an OpenAI-compatible local endpoint even when the local model runtime is not installed yet.
- API-key save/remove and authenticated remote model calls require a packaged Tauri app with an available OS credential store.
- Rust code and platform keyring behavior remain unverified until a Rust/Cargo and Windows toolchain are available.
- The deterministic workflow executor still runs bundled opportunity fixtures. General model-generated plans require a future capability/data compatibility check before execution.

## References

- [Provider settings research](../research/provider-settings.md)
- [OpenCode ACP documentation](https://opencode.ai/docs/cli/acp/)
- [OpenCode model selection](https://opencode.ai/docs/models/)
- [Rust keyring v1 API](https://docs.rs/keyring/latest/keyring/v1/index.html)
