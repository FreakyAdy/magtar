# Desktop shell comparison: Tauri 2 and Electron

**Research date:** 2026-12-07  
**Scope:** Magtar's first desktop client and likely cross-platform distribution path.  
**Repository state during research:** product/design documentation only; no app scaffold exists.

## Recommendation

Use **Tauri 2** for the desktop shell, with the shared application domain and orchestration contracts kept in TypeScript and the Rust side limited to narrow native capabilities (app-data persistence, secure credential storage, dialogs, and other explicitly approved operations).

This is a product-fit decision: Magtar's differentiator depends on visible permissions and local-first control. Tauri's per-window capability model and path scopes make the native boundary explicit in configuration. That advantage is useful only if commands stay narrow and every scope is reviewed. Tauri does not make an unsafe Rust command safe, and its system WebView means rendering must be checked on each supported operating system.

Electron remains the fallback if the project later finds that Rust maintenance or platform WebView differences slow delivery more than the explicit capability boundary helps. For the current mock-first slice, the UI can still be built and previewed as a normal web frontend; native-only integration should remain behind an adapter.

## Evidence and comparison

| Area | Tauri 2 | Electron | Magtar impact |
|---|---|---|---|
| Packaging | Bundler supports platform installers and store flows: Windows installers/Store, macOS app/DMG/App Store, and Linux DEB, RPM, Snap, AppImage, Flatpak, and AUR. Signing is required on most targets; direct macOS distribution also needs notarization. | Electron Forge separates package, make, and publish. Makers produce platform distributables such as DMG/MSI/ZIP; Forge can handle signing/notarization when configured. The default package output targets the host platform and architecture. | Both can ship the target desktop systems. CI should build and sign on the relevant OS/architecture rather than assuming one universal artifact. |
| Security boundary | Frontend access to Tauri commands/plugins is controlled by capabilities assigned to windows/webviews; filesystem plugin scopes can allow or deny particular path patterns. The boundary reduces frontend authority but explicitly does not protect against malicious Rust, overbroad scopes, or WebView vulnerabilities. | Chromium renderer processes are separate from the main process. Electron recommends context isolation, renderer sandboxing, no Node integration for remote content, restrictive CSP, sender validation for IPC, and current releases. A carefully designed preload can offer narrow APIs, but the app team has to implement the IPC surface and validation. | Tauri makes least-authority configuration easier to inspect. In either shell, domain permissions and user confirmation remain separate from native API permissions. Never treat shell isolation as approval to submit, send, spend, or delete. |
| Auto-update | The official updater plugin creates signed update artifacts and verifies signatures; signature verification cannot be disabled. Production endpoints require TLS. The plugin's platform/architecture routing includes Linux, Windows, and macOS targets. | Built-in `autoUpdater` supports macOS and Windows; there is no built-in Linux updater, where Electron recommends the package manager. Forge documents using GitHub Publisher with `update-electron-app` for a straightforward setup. | Tauri provides one signed updater path across the desktop targets, while Electron's Linux update story depends on distribution channel or an additional updater. Either way, publishing infrastructure and signing-key handling still need setup. |
| Local files | The FS plugin is available to the frontend and Rust. Frontend operations need enabled commands and allowed scopes; scopes can use app-data and other base-directory aliases. Rust filesystem code can access more, so commands need their own path checks. | The renderer should not receive Node filesystem access directly. Main-process code can use Node APIs and expose small allowlisted operations via preload/IPC; validate caller/sender and every path. Electron's `app.getPath('userData')` is the standard per-user application data location. | Keep system definitions and activity in app-specific data storage. Do not grant broad home-directory access for the MVP. Import/export should use a user-selected file dialog and a narrow command. |
| Runtime and cross-platform support | Uses WebView2 on Windows and OS WebKit on macOS/Linux; the WebView is not bundled. Windows 10+ normally includes WebView2 and Tauri's installer can ensure it on older supported Windows. Linux builds depend on WebKitGTK and native system packages. Tauri also documents mobile targets, though Magtar's build plan is desktop-first. | Bundles Chromium and Node.js with the app, giving a more uniform renderer across operating systems at the cost of a larger runtime and keeping that bundled stack current. Electron's target is desktop. | Electron reduces browser-version variation for a graph-heavy UI. Tauri keeps the desktop payload leaner and offers a wider documented client target range, but React/canvas behavior needs verification on each OS WebView. |
| Developer experience and debugging | Frontend uses familiar web tooling; the native core is Rust. Web Inspector handles the WebView and GDB/LLDB handles Rust. Windows setup requires Microsoft C++ Build Tools and WebView2; all targets require Rust. Linux additionally needs distribution-specific system packages. | The renderer uses standard HTML/CSS/JS tooling and Chromium DevTools. Main-process JS can be inspected through the V8 inspector. One JS/TS stack and a mature npm ecosystem make prototyping and package integration straightforward. | Tauri adds a second language/toolchain even if the MVP uses mocks. Electron is easier for a web-first team to debug end-to-end. Tauri's official plugin ecosystem is active, but smaller and younger than Electron's broad npm ecosystem. |

### Source-backed notes

- Tauri's capability documentation describes permissions per window/webview, command exposure, and filesystem scopes; it also lists the boundary's limits, including unsafe native code and WebView zero-days. [Capabilities](https://v2.tauri.app/security/capabilities/) and [filesystem plugin](https://v2.tauri.app/plugin/file-system/).
- Tauri's platform prerequisites list Rust and platform-specific dependencies, including Microsoft C++ Build Tools/WebView2 on Windows and WebKitGTK packages on Linux. [Prerequisites](https://v2.tauri.app/start/prerequisites/).
- Tauri's renderer choice is OS-provided: WebView2 on Windows and WebKit on macOS/Linux; WebView updates and baselines therefore vary. [WebView versions](https://v2.tauri.app/reference/webview-versions/).
- Tauri documents target-specific installers, signing, and notarization. Its official ecosystem release tracker shows active core and plugin releases through Nov 2026, including FS, SQL, updater, and secure storage plugins. [Distribution](https://v2.tauri.app/distribute/) and [ecosystem releases](https://v2.tauri.app/release/).
- Tauri updater signatures are mandatory and TLS is enforced for production endpoints. [Updater](https://v2.tauri.app/plugin/updater/).
- Electron's official security guidance calls for context isolation, sandboxing, CSP, validating IPC senders, and keeping Electron current; the process model separates renderer and main-process capabilities. [Security](https://www.electronjs.org/docs/latest/tutorial/security) and [process model](https://www.electronjs.org/docs/latest/tutorial/process-model).
- Electron's native updater has no built-in Linux support. [autoUpdater API](https://www.electronjs.org/docs/latest/api/auto-updater/).
- Electron Forge documents package → make → publish, host-target packaging by default, and maker outputs. [Build lifecycle](https://www.electronforge.io/core-concepts/build-lifecycle).
- Electron renderer debugging uses Chromium DevTools; main-process debugging uses the V8 inspector. [Debugging main process](https://www.electronjs.org/docs/latest/tutorial/debugging-main-process/).

All documentation links were checked on 2026-12-07. Product requirements used for the recommendation: desktop-first with later device-independent domain contracts; local-first persistence; explicit permissions; deterministic mocks; no production providers in the initial slice (`SPEC.md`, `BUILD_PLAN.md`).

## Tradeoffs

### Why Tauri 2

- Its capability and scope configuration aligns with Magtar's least-authority goal and can make the frontend-to-native access boundary reviewable.
- It has official file-system, SQL, store, logging, secure-storage, and updater plugins needed for likely desktop concerns; the release tracker shows active 2.x maintenance as of this research date.
- It supports the requested desktop platforms and documents mobile targets for a later client, without forcing the domain model into native code.
- The secure updater path is part of the official ecosystem and requires signed artifacts.

### Costs and risks of Tauri 2

- Developers need Rust plus platform toolchains and dependencies. Linux package requirements differ by distribution.
- The UI depends on OS WebViews. macOS/Linux can lag or differ in WebKit features; cross-platform graph rendering and accessibility need actual target testing.
- Native app code must still enforce validation and permissions. Capabilities are not a substitute for authorization checks in commands.
- Debugging spans JavaScript/WebView tools and Rust tools.

### Why Electron remains viable

- One JavaScript/TypeScript toolchain is a lower-friction path for a web-first team. Chromium DevTools, V8 debugging, and the large npm ecosystem make the first slice straightforward.
- Bundled Chromium produces a more consistent renderer across operating systems.
- Electron's process isolation is a strong foundation when configured as documented, but every preload/IPC operation becomes a security-critical API surface that must be reviewed.
- Linux updates require a package-manager distribution path or an additional updater service/library.

## Implementation constraints if accepted

1. Keep all application domain types, validation, planner fixtures, and mock orchestration in TypeScript modules independent of Tauri APIs.
2. Begin with the app-owned data directory only. Avoid `$HOME`/Documents-wide filesystem scopes.
3. Expose typed commands for specific operations; do not expose arbitrary shell execution, generic path access, or general-purpose filesystem calls.
4. Keep production model/tool adapters out of the desktop core. The domain permission checks must run before commands that can touch external systems.
5. Keep the frontend browser-previewable for local development; test the Tauri wrapper separately once the vertical slice runs.
6. Pin supported OS and WebView baselines and include at least Windows, macOS, and Linux UI checks before claiming broad desktop support.
7. Keep signing keys and update credentials out of source control. Defer enabling update delivery until release artifacts and signing are configured.

## Handoff

### Outcome

Tauri 2 is the recommended shell for Magtar because its configurable native capabilities fit the product's explicit permission model, with a clear development-tooling and WebView compatibility cost.

### Files changed

- `docs/research/desktop-stack.md`
- `docs/decisions/0001-desktop-shell.md`

### Verification

- Read the repository's source-of-truth documents before researching.
- Checked official Tauri, Electron, and Electron Forge documentation on 2026-12-07; linked each source at the point it supports the comparison.
- Confirmed the repository initially contained no desktop scaffold; no application code was changed.

### Risks and open questions

- Is Rust accepted as a maintained project language for the native boundary?
- Which minimum versions of Windows, macOS, and Linux distributions will Magtar support?
- Will Linux be a first-class packaged target or a later preview target? This determines WebKitGTK and update-distribution work.
- Which team will own signing keys and the updater endpoint when releases begin?
- No hands-on Tauri/Electron spike was run because this research track is documentation-only and the repository has no scaffold yet.

### Recommendation for the next agent

Use Tauri 2 with app-data-only access and typed, narrow native commands if the team accepts the Rust toolchain. Keep the UI/domain in TypeScript so Electron remains a viable swap if WebView or Rust costs become a blocker.
