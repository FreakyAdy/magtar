# Codex Instructions for Magtar

Magtar is a desktop-first implementation of the Living AI Systems concept. Work from `SPEC.md` as the source of product truth. Treat the original product concept as context and hypothesis, not as permission to expand scope.

## Working rules

- Read `SPEC.md` and `agents.md` before making architectural or product changes.
- For a fresh build, also read `DESIGN.md`, `BUILD_PLAN.md`, `SKILLS_PLAN.md`, and `docs/README.md` before changing files.
- Prefer a small vertical slice over broad scaffolding.
- Keep Chat and Build as distinct product modes: Chat is the approachable conversation surface; Build is the live AI visual-system workspace.
- Build generation must stream visible structured events so the canvas updates while the AI works.
- Keep model providers, tool adapters, persistence, and the desktop UI behind replaceable interfaces.
- Never add hidden autonomy, credentials, or consequential actions without an explicit permission design.
- Keep generated systems serializable, versioned, inspectable, and diffable.
- Use mocks for local development and tests so the app is deterministic and inexpensive.
- Record important choices in `docs/decisions/` with the problem, options, decision, and consequences.
- Discover relevant skills before implementation, read each selected skill's `SKILL.md`, and record skill use in `SKILLS_PLAN.md`.
- Create durable research, architecture, UX, design, and decision Markdown files when new knowledge affects the build.
- Preserve existing user changes. Do not reset, delete, or overwrite unrelated work.

## Agent workflow

Agents should work in focused tracks:

1. **Product/research:** investigate one decision and return evidence, tradeoffs, and a recommendation.
2. **UX/design:** define flows, states, empty states, permission moments, and desktop layout behavior.
3. **Architecture:** define domain contracts, event schemas, boundaries, and threat considerations.
4. **Implementation:** build one vertical slice against the current contracts.
5. **Verification:** run tests, exercise the happy path and failure paths, and report evidence.

Every agent handoff must state:

- What was changed or learned.
- Which files were touched.
- How it was verified.
- Open questions and risks.
- Whether the work is ready to merge.

## Quality bar

Do not treat a green build as product validation. The app must make system structure, execution state, and permissions understandable to a non-technical user. Prefer explicit failure states over fake success.
