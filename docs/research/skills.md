# Codex skills assessment

**Research date:** 2026-12-07
**Scope:** Skills available in this Codex session that could support Magtar's vertical slice.
**Project requirements consulted:** `SPEC.md`, `DESIGN.md`, `codex.md`, `agents.md`, `BUILD_PLAN.md`, `SKILLS_PLAN.md`, and `docs/README.md`.

## Recommendation

Use the **`playwright`** skill for manual browser-based verification of the browser-compatible frontend. Its complete `SKILL.md` has been read before use. The skill recommends the Playwright CLI and wrapper, with snapshots before using element references; it says not to switch to Playwright test specs unless test files are explicitly requested.

No other skill is needed for the current code-native UI and mock-first implementation. Do not install skills: the session catalog already contains the relevant browser automation skill, and the other available options are either for optional native-app checks or different artifact types.

## Catalog review

| Skill | Decision | Reason / phase |
|---|---|---|
| `playwright` | **Selected; instructions read** | Use the CLI for the Chat → Build → generate → inspect/edit → run → save/reopen browser flow once the frontend can run in dev mode. The `npx` prerequisite is present at `C:\Program Files\nodejs\npx.ps1`. Capture repository artifacts under `output/playwright/` only when useful. |
| `computer-use:computer-use` | Defer | Could inspect a packaged Tauri window and native dialogs after Rust and desktop packaging work. Browser testing covers the current UI flow; the skill is not needed for implementation now. Read its instructions before using it later. |
| `visualize:visualize` | Not selected | The requested workflow is a product interface, built with native frontend components. The architecture and event contracts can be documented in Markdown without a separate conversational visualization. |
| `imagegen` | Not selected | DESIGN.md calls for an original geometric, report-like interface; CSS, typography, and graph components can implement it without bitmap assets. |
| `skill-installer` | Not selected | No required skill is missing. Installing additional skills is unnecessary for this build. |

The wider session catalog also includes document, spreadsheet, presentation, LinkedIn, Notion, pet, and plugin-management skills; none maps to the requested mock-first desktop workflow implementation. No OpenAI API/model integration is part of this slice, so an API documentation skill is also unnecessary.

## Playwright use notes

- The complete skill file is available at `C:\Users\FreakyAdy\.codex\skills\playwright\SKILL.md`.
- Use the bundled `playwright_cli.sh` wrapper rather than adding a project dependency solely for browser inspection.
- Take a fresh snapshot after navigation or substantial UI changes; use element references from the latest snapshot.
- Prefer explicit CLI actions over `eval`/`run-code`.
- Use headed mode for visual checks; save screenshots or other artifacts under `output/playwright/`.
- Browser checks validate the frontend interaction path, not the Tauri native command boundary, installers, or cross-platform WebView behavior.

## Evidence and tradeoffs

- `SPEC.md` and `BUILD_PLAN.md` require a browser-compatible frontend path, visible live generation, inspect/edit/run, persistence, and verification; the Playwright skill directly supports checking those user-visible flows.
- `DESIGN.md` requires an original interface, accessible state labels, and reduced-motion behavior. These are better implemented in the existing CSS/component system than by adding bitmap generation or a visualization artifact.
- The shell research recommends Tauri 2, but this machine currently has Node/npm/pnpm and `npx` and does not have `rustc` or `cargo`. Playwright can still verify the frontend while desktop-native packaging is handled separately.
- CLI-first inspection avoids coupling the application to an additional automated test framework. Domain and serialization tests can use the app's chosen unit-test setup independently.

## Handoff

### Outcome

Selected Playwright for browser-based UI verification; deferred native desktop automation and excluded unrelated asset/document skills.

### Files changed

- Added `docs/research/skills.md`.
- Updated `SKILLS_PLAN.md` with the selected skill, usage phase, instructions-read status, and deferred options.

### Verification

- Read the complete seven project source documents listed above.
- Read the complete `playwright` `SKILL.md`.
- Confirmed `npx` is available and the Playwright wrapper exists at the user skill path.
- No application code, dependencies, or skill installations were changed.

### Risks and open questions

- Playwright browser verification does not establish correctness of native Tauri commands or packaging.
- If native window behavior must be checked, inspect the `computer-use` skill and its complete `SKILL.md` before use.
- The Playwright wrapper is a shell script; confirm the available shell invocation on Windows when running it.

### Recommendation for the next agent

Use Playwright CLI after the dev server is available, and pair it with domain tests for validation, event ordering, permissions, mock orchestration, and serialization. Read the computer-use instructions only if a packaged native window requires a separate manual check.
