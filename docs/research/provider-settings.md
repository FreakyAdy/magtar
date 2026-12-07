# Provider settings and credentials

**Research date:** 2026-12-07  
**Recommendation:** Keep OpenCode ACP with Big Pickle as the preferred test provider. Offer an optional OpenAI-compatible endpoint for a local model or HTTPS API, and store any API key in the operating system credential store from the native Tauri process.

## Evidence

- OpenCode documents `opencode acp` as a child process that exchanges newline-delimited JSON-RPC 2.0 on stdin/stdout, using ACP v1. It uses the configured OpenCode provider credentials and lets an ACP client select a model with `session/set_config_option`. [OpenCode ACP](https://opencode.ai/docs/cli/acp/)
- The local OpenCode installation reports version `1.19.6`; `opencode models` includes `opencode/big-pickle`. In the running Magtar development app, ACP initialized, created a session, selected Big Pickle, returned a Chat response, and supplied a valid workflow plan that Magtar rendered into five nodes and four connections.
- OpenCode model selection applies to the current session; selecting a model does not rewrite the OpenCode configuration file. [OpenCode model selection](https://opencode.ai/docs/models/)
- The Rust `keyring` crate's v1 interface uses the platform credential store: Windows Credential Manager, Apple Keychain, and Secret Service on supported Unix systems. It exposes set/get/delete methods without requiring credential values to be part of application settings. [keyring documentation](https://docs.rs/keyring/latest/keyring/v1/index.html), [Entry API](https://docs.rs/keyring/latest/keyring/v1/struct.Entry.html)

## Options and tradeoffs

| Option | Benefits | Costs / limits |
| --- | --- | --- |
| OpenCode ACP | Existing login and model catalog; Big Pickle can be selected for one session; no Magtar API-key form needed for this path. | Requires OpenCode CLI and provider access already configured; the model inference route is controlled by OpenCode and may be remote. The ACP process itself is local. |
| OpenAI-compatible endpoint | Supports local servers such as Ollama or LM Studio and HTTPS APIs through one request shape. | Local runtimes/models need to be installed separately. Browser preview can only call local endpoints without a key; HTTPS remote calls and API keys require Tauri desktop. |
| Plain API key in app settings or localStorage | Simple to prototype. | Rejected: browser storage is not a secret store and would make credential exposure likely. |

## Chosen boundary

- Keep OpenCode ACP as the default provider choice and explicitly select `opencode/big-pickle` in the ACP session. No model download is needed while this route works.
- Store endpoint/model preferences without any secret in `magtar.providers.v1` local settings. The API key travels to a Rust command only when saved and is stored in the OS credential store; the UI can ask only whether a key exists, never retrieve the key.
- Send OpenAI-compatible chat/plan requests from Rust in Tauri builds so the API key does not return to the webview. Restrict plaintext HTTP to loopback model endpoints, allow HTTPS for remote endpoints, disable redirects, and do not send the saved remote API key to loopback services.
- Browser preview may call a loopback endpoint without authentication for development. It must not accept or persist API keys or send requests to remote endpoints.
- The Build executor remains the deterministic opportunity fixture runner. A model can generate the plan; it cannot use tools through Magtar's ACP permission handler, and its plan does not grant access or trigger consequential actions.

## Risks and open questions

- Native Rust compilation and OS credential store behavior could not be verified on this machine because Rust/Cargo are absent. The frontend preferences and endpoint validation have automated unit tests; native API-key operations require a future Tauri build verification on Windows.
- OpenCode ACP is a local subprocess, but Big Pickle inference and provider authentication follow OpenCode's active provider configuration. Do not describe this as local model inference.
- A local endpoint may have CORS restrictions in browser preview. Use the packaged desktop client for local endpoints that reject browser requests.
- The current workflow runner only understands the bundled opportunity fixture domain. A general prompt must not be run against unrelated fixture data; future provider integration should validate plan/data compatibility before enabling Run.
- The model UI will not download or install Ollama, LM Studio, or weights. If ACP stops working, reassess the device's available hardware and local-runtime installation before switching to a local model.

## Verification

- `opencode --version` returned `1.19.6`; `opencode models` listed `opencode/big-pickle`.
- A real ACP Chat response and a valid Big Pickle build plan were observed in the browser. OpenCode tool requests were rejected by Magtar's planner session.
- The mock workflow executed separately and produced an ordered local fixture run; it does not use Big Pickle as an execution provider.
- TypeScript provider settings tests cover non-secret persistence and safe endpoint validation.
