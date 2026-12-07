# Magtar vertical slice implementation

**Status:** Integrated; final browser walkthrough in progress  
**Updated:** 2026-12-07

## Target flow

```text
Chat → open Build → describe a supported system → watch ACP steps appear live
→ inspect/edit → run deterministic fixtures → review Activity → save/reopen
```

The first runnable system is internship, hackathon, and fellowship opportunity discovery. The current executor does not support arbitrary workflows or live external research.

## Connected implementation

- **Chat and history:** ChatGPT-style centered conversation with a bottom composer, readable Markdown, persistent threads, new-chat navigation, and desktop/mobile history access.
- **Chat-to-Build:** The handoff carries the original request and thread context. Build creates a fresh draft and asks OpenCode ACP for a structured workflow.
- **OpenCode ACP:** Magtar starts the local `opencode acp` process in an app-data workspace, selects `opencode/big-pickle` per ACP session, blocks tool permission requests, and uses separate sessions with the selected thread transcript. ACP streams complete JSON steps into ordered build events while the graph is being generated.
- **Build canvas:** React Flow projects the versioned domain graph. Node selection, scoped field edits, quick edit proposals, and internal Inspector/step scrolling are wired to the app state.
- **Run and Activity:** `runMockWorkflow` uses deterministic bundled opportunity fixtures only. Scope is visible before run; unsupported goals are rejected at Build and again in the domain runner. Ordered run events and artifacts persist and reopen in Activity.
- **Save/reopen:** Systems and immutable versions use repository interfaces. Browser preview uses local storage. The Tauri adapter uses SQLite; native execution remains unverified until Rust is available.
- **Settings:** OpenCode connection state and Big Pickle selection are visible in Settings. An optional OpenAI-compatible endpoint can be configured/tested; browser preview only sends unauthenticated loopback requests. Tauri commands store API keys in the operating-system credential store and send compatible requests natively.

## Product boundaries

- ACP is a local subprocess protocol. Big Pickle uses the provider configured in OpenCode and is not claimed to run inference locally.
- No local model runtime or model weights were installed because ACP connected successfully.
- Local fixture outputs are sample data, not web results or production opportunity listings.
- The current UI fails closed for pending permissions; a complete user approval/resume flow and external tool adapters are not implemented.
- Scheduling, cross-device sync, and app-closed execution remain deferred.

## Verification

Final verification is being recorded after the integrated browser walkthrough. Automated checks currently pass:

- `npm run typecheck`
- `npm test` — 32 tests across domain, provider, ACP parsing, and persistence suites.
- `npm run build` — rerun after the latest live-step changes before delivery.

Browser walkthrough must confirm ACP Chat, thread isolation/reopen, incremental graph creation, node edit, fixture run, Activity outputs, save/reopen, Settings state, and no console errors. Rust/Cargo/MSVC are unavailable, so a native Tauri build and OS credential-store check cannot be reported as passed.

## Documents

- [OpenCode ACP research](../research/opencode-acp.md) and [provider settings](../research/provider-settings.md)
- [Domain model](../architecture/domain-model.md), [events](../architecture/events.md), and [UI contracts](../architecture/ui-contracts.md)
- [Product audit](../ux/product-audit.md)
- Decisions: [Tauri](../decisions/0001-desktop-shell.md), [trust and persistence](../decisions/0002-trust-persistence.md), [OpenCode ACP](../decisions/0004-opencode-acp.md), and [provider settings](../decisions/0005-provider-settings.md)
