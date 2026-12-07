# Magtar Skills Plan

This file records which Codex skills agents should inspect and use during the build.

## Required discovery

Before implementation, the skills research agent must inspect the available skill catalog and read the complete `SKILL.md` for every skill selected for the task. The agent must record the exact skill name, why it applies, and which phase uses it.

## Discovery results — 2026-12-07

The full assessment is in [`docs/research/skills.md`](docs/research/skills.md). **Selected:** `playwright` for browser-based UI verification after the frontend is runnable. Its complete `SKILL.md` has been read. `npx` and the bundled wrapper are available; use the CLI workflow and do not add Playwright test specs solely for browser verification.

**Deferred or not selected:** `computer-use:computer-use` may help with a packaged native-window check; read its skill file before any later use. `visualize:visualize` is unnecessary for the code-native product UI and Markdown contracts. `imagegen` is unnecessary because the interface can use CSS and graph geometry. `skill-installer` is unnecessary because no required skill is missing. No skill installation is planned.

## Likely relevant skills

- **Playwright (`playwright`): selected.** Use during Phase 1 verification for the browser-compatible UI flow. Full instructions read; `npx` prerequisite checked.
- **Computer use (`computer-use:computer-use`): deferred.** Reassess for native Tauri-window verification; read its full instructions first.
- **Visualize (`visualize:visualize`): not selected.** Reassess only if an interactive architecture explanation is needed outside the product UI.
- **Image generation (`imagegen`): not selected.** Reassess only if the product needs original bitmap assets.
- **Skill installer (`skill-installer`): not selected.** Use only if a required skill is missing and its installation is authorized.

Agents must not invoke a skill solely because its name sounds related. They must read its instructions and confirm that it applies to the current task.

## Skill outputs

The skills research agent creates:

- `docs/research/skills.md` with the discovery results.
- Updates to this file with selected skills and phases.
- Any required skill specific configuration notes in `docs/decisions/`.

## Build rule

Skills support the build; they do not replace the repository specification. Product decisions remain governed by `SPEC.md`, `DESIGN.md`, and the accepted decision records.
