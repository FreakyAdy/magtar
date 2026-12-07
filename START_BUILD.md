# Start Magtar Build

Copy the prompt below into a new chat attached to this project.

```text
Start building Magtar from this repository.

Before changing anything, read:

- SPEC.md
- DESIGN.md
- codex.md
- agents.md
- BUILD_PLAN.md
- SKILLS_PLAN.md
- docs/README.md

Inspect the repository, git status, available tools, available Codex skills, and the current project state. Treat the repository Markdown files as the project source of truth. Preserve existing files and uncommitted changes. Do not commit or push unless I explicitly ask.

Follow BUILD_PLAN.md. Do not return only another plan: research, document decisions, implement the build, and verify the vertical slice.

First spawn the independent research agents in parallel:

1. Tauri 2 versus Electron desktop framework comparison.
2. Workflow canvas and live graph event comparison.
3. Chat, Build, and Chat-to-Build UX flows.
4. MAGI inspired command interface visual system.
5. Trust, permissions, persistence, and scheduling.
6. Available Codex skills and recommended skills for this build.

Every research agent must return evidence, tradeoffs, recommendation, files changed, verification, risks, and open questions. Read each selected skill's SKILL.md before using that skill. If a required skill is missing, research it and record the recommendation in SKILLS_PLAN.md before installing or using it.

After research, create the shared domain and event contracts. Then spawn implementation agents in parallel for the desktop shell, Chat and Operator, Build canvas, domain and mock orchestration, persistence and activity, and visual system.

Build this first vertical slice:

Chat → open Build → describe a system → watch the AI construct the graph live → inspect and edit a node → run a deterministic mock workflow → view activity and results → save and reopen the system.

Use deterministic mocks and local fixtures before adding production providers. Create required research, architecture, UX, decision, and implementation Markdown files as work progresses. Keep the documentation synchronized with the code and verify the result against SPEC.md, DESIGN.md, and BUILD_PLAN.md.
```
