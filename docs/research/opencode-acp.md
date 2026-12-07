# OpenCode ACP integration research

**Researched:** 2026-12-07  
**Status:** Implemented and exercised in the browser preview

## Outcome

Magtar connects to OpenCode through its local ACP subprocess and explicitly selects `opencode/big-pickle` for the current session. The selected model is used for Chat replies and structured workflow plans. Magtar still executes only its deterministic, read-only opportunity fixtures.

No local inference runtime or model was installed because ACP connected and Big Pickle produced a usable workflow plan. If ACP stops working, first diagnose OpenCode installation/authentication; only then assess a local model for this laptop.

## Evidence

- Local CLI: `opencode --version` returned `1.19.6`.
- Local model catalog: `opencode models` listed `opencode/big-pickle`.
- Browser preview connected through `opencode acp`, selected the Big Pickle model config option, and returned a real Chat response.
- Big Pickle returned a valid workflow plan for internship and hackathon discovery; Magtar parsed it and incrementally rendered five nodes and four connections.
- The generated graph then ran through Magtar's local fixture runner and produced 12 ordered run events and five artifacts, including three fixture matches in the final brief.
- The ACP session requested tools during testing. Magtar rejected ACP permission requests; the provider status surfaced that tool use was blocked.

## Protocol and model selection

OpenCode documents `opencode acp` as a child process using newline-delimited JSON-RPC over stdin/stdout with ACP protocol version 1. The implementation initializes protocol v1, opens a session with an absolute workspace path, selects a planning mode when available, and sets the session `model` option to the exact `opencode/big-pickle` catalog ID. OpenCode's ACP session config options expose enabled models as `provider/model`; selecting one changes the current session and does not rewrite OpenCode's persistent configuration. See [OpenCode ACP](https://opencode.ai/docs/cli/acp/) and [OpenCode model selection](https://opencode.ai/docs/models/).

The ACP process runs locally on the computer. The model itself is provided by the provider configured in OpenCode, so ACP does not mean inference is local. Users should treat prompts as going through OpenCode to its selected Big Pickle service.

## Trust boundary

- Tool permission requests are rejected. Magtar does not grant filesystem, shell, web, or other tool access during this planning flow.
- The plan prompt asks for JSON with 3–5 nodes from a fixed allowlist: local fixture search, normalize, eligibility filter, rank, and prepare brief. The parser checks JSON shape, node kinds, count, and start/final node kinds before graph construction.
- Workflow execution is a separate deterministic local path. ACP does not run nodes or fetch opportunities.
- The Tauri transport launches OpenCode in Magtar's application-data `acp-workspace`.
- The Vite development transport launches OpenCode in a separate Magtar app-data directory and accepts ACP bridge events only from same-origin loopback HMR clients. It does not use the repository as the ACP working directory.
- OpenCode may use its own configured model provider credentials. Magtar does not read or change OpenCode's global config or auth store.
- The browser preview uses localStorage for saved mock systems/runs. It does not persist API keys.

## Options and tradeoffs

| Option | Outcome | Tradeoff |
| --- | --- | --- |
| Direct provider SDK in the app | Deferred | Requires a separate credential, request, streaming, error, and cost-control path. |
| OpenCode ACP subprocess | Chosen for the first model-backed test | Reuses OpenCode's configured provider/model and a standard agent protocol; requires OpenCode installed and authenticated. |
| Local model runtime | Deferred while ACP works | Avoids a large download and device-specific model selection; can be revisited if ACP cannot be used. |
| Deterministic fixture planner/runner | Kept as fallback/demo executor | Repeatable and offline, but not a substitute for live external data or general-purpose execution. |

## Risks and open questions

- OpenCode model/provider availability depends on the user's OpenCode account/configuration. Magtar verifies the selected model is exposed by the current ACP session and fails clearly otherwise.
- Some models may request tools even when instructed not to. The app rejects tool permissions and must keep doing so until an explicit Magtar tool gateway exists.
- The executor only understands local opportunity fixtures. A model-generated graph for another data domain must not be presented as an accurate real run; broader executor contracts are future work.
- Native Tauri process code has not been compiled in this environment because Rust/Cargo are unavailable.
- Local model fallback should be considered only after an ACP connection or model selection failure. Do not download a model while the requested ACP path works.

## Files changed and verification

- Added ACP client, Tauri process bridge, and Vite development bridge; selected Big Pickle in the active ACP session.
- Verified `opencode --version`, `opencode models`, a live browser ACP connection, Chat output, and parsed model-generated workflow events.
- Verified mock execution separately with fixture data; no external source or tool action ran.

## Recommendation

Keep OpenCode ACP + Big Pickle as the first real model route. Use Settings for provider connection controls; keep Chat and Build canvases free of raw provider telemetry. Preserve the local fixture runner as an explicitly labeled test path, and add production data/tool adapters only after the permission gateway is designed.
