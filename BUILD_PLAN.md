# Magtar Build Plan

**Repository:** `FreakyAdy/magtar`  
**Product:** Magtar, a desktop-first Living AI Systems application  
**Current state (2026-12-07):** Research and shared domain/event contracts are complete. The integrated React/Vite slice includes persistent Chat history, context-preserving Chat-to-Build, incremental ACP graph construction with `opencode/big-pickle`, scoped node editing, guarded deterministic fixture runs, Activity, save/reopen, and focused Settings. Final browser verification is in progress; native Tauri packaging/keyring verification remains unavailable because Rust/Cargo/MSVC are not installed.

## 1. Build objective

Build a desktop application with two primary sections:

- **Chat:** a simple conversational surface for asking questions and describing goals.
- **Build:** an AI operated visual workspace where Magtar creates, explains, edits, and runs workflows in real time.

The first complete vertical slice is:

```text
Chat → Build → describe a system → watch the graph appear → inspect/edit → run mock workflow → view activity → save/reopen
```

The first demonstration system is internship and hackathon discovery.

## 2. Source of truth

Agents must read these files before making product or architecture decisions:

1. `SPEC.md` — product requirements and MVP acceptance criteria.
2. `DESIGN.md` — visual language, MAGI inspired command interface, Relay Council, and Operator behavior.
3. `codex.md` — working rules and quality bar.
4. `agents.md` — agent roles, parallelization, and handoff format.
5. `SKILLS_PLAN.md` — required skill discovery and usage rules.
6. `docs/README.md` — documentation map and decision-record conventions.

The original concept document is context only. Repository files and explicit user instructions take precedence.

## 3. Phase 0: parallel research

Spawn these agents in parallel. Each agent works in its own focused track and returns evidence, tradeoffs, a recommendation, files changed, verification, risks, and open questions.

### Desktop framework agent

Compare Tauri 2 and Electron for Magtar. Evaluate packaging, cross-platform support, native APIs, security boundaries, performance, debugging, update strategy, and developer experience. Recommend one and create a decision record in `docs/decisions/`.

### Canvas and event agent

Compare React Flow and viable alternatives for a live workflow graph. Evaluate custom nodes, serialization, keyboard accessibility, zoom/pan, graph updates during generation, performance, and licensing. Create `docs/research/canvas.md` and a recommendation.

### UX agent

Define desktop flows for Chat, Chat-to-Build handoff, live graph construction, node editing, execution monitoring, errors, approvals, scheduling, and returning to Chat. Create `docs/ux/mvp-flows.md`.

### Visual system agent

Translate `DESIGN.md` into reusable UI tokens and component requirements: black CRT base, orange telemetry, mint/cyan graph structure, red/green verdicts, report panels, Relay Council display, and Operator states. Create `docs/design/visual-system.md`.

### Trust and persistence agent

Define local persistence, credentials, permissions, approvals, activity history, scheduling, and failure recovery. Create `docs/research/trust-and-permissions.md` and a decision record.

### Skills research agent

Inspect the available Codex skills and identify which are useful for desktop UI work, browser or UI verification, documentation, visual design, and future app packaging. Read each selected skill's `SKILL.md`. Record recommendations in `SKILLS_PLAN.md`; install additional skills only when explicitly authorized by the user or already permitted by the task environment.

## 4. Phase 1: shared contracts

After research completes, one architecture agent consolidates the findings into stable contracts. Create `docs/architecture/domain-model.md` and `docs/architecture/events.md`.

The contracts must define:

- `System`, `Workflow`, `Node`, `Connection`, `Run`, `Schedule`, `Permission`, and `Artifact`.
- Versioning and serialization for generated systems.
- Build events: `plan.created`, `component.proposed`, `component.created`, `connection.created`, `permission.required`, `build.paused`, `build.completed`, and `build.failed`.
- Run events: `run.started`, `node.started`, `node.completed`, `node.failed`, `approval.required`, `run.cancelled`, and `run.completed`.
- Stable identifiers, timestamps, status values, error shape, and event ordering.

The UI, mock planner, orchestrator, and persistence layer all use these contracts.

## 5. Phase 2: parallel implementation

Once the shared contracts are accepted, spawn these implementation agents in parallel:

- **Desktop shell:** app window, navigation, project/workspace shell, Chat and Build routes.
- **Chat and Operator:** conversational input, plan preview, Chat-to-Build handoff, Operator status panel, and plain-language explanations.
- **Build canvas:** graph rendering, custom node types, inspector, Relay Council display, live build event updates, zoom/pan, and keyboard access.
- **Domain and mock orchestration:** planner mock, graph validation, deterministic node execution, event generation, cancellation, and failure simulation.
- **Persistence and activity:** save/reopen/version systems, execution history, source references, activity timeline, schedules, and permission state.
- **Visual system:** tokens, typography, panels, telemetry, verdict stamps, glow states, reduced-motion behavior, and responsive desktop layout.

Agents must use mocks and local fixtures first. No production model provider or external credential is required for the first slice.

## 6. Integration order

1. Integrate the desktop shell and routes.
2. Integrate domain contracts and mock fixtures.
3. Integrate Build canvas with a static three-node workflow.
4. Add streamed build events so the graph appears incrementally.
5. Add Chat-to-Build handoff.
6. Add node inspection and conversational node editing.
7. Add deterministic mock execution and activity history.
8. Add save/reopen/version behavior.
9. Add permission review and approval checkpoints.
10. Add scheduling controls after the one-time run is stable.

## 7. Verification

The verification agent checks:

- A clean checkout can install, start, and package the app.
- Chat and Build are visibly distinct.
- A prompt creates a reviewable graph with at least three nodes.
- Build events update the graph incrementally.
- Partial and failed builds remain inspectable.
- A node can be edited without rebuilding unrelated nodes.
- A mock run shows progress, outputs, sources, and failures.
- Systems can be saved, reopened, and versioned.
- Permissions appear before execution and block unapproved consequential actions.
- Scheduling can be created, paused, resumed, and cancelled.
- Reduced motion and keyboard navigation remain usable.

Every handoff follows the template in `agents.md`. Every meaningful architecture or product choice gets a decision record under `docs/decisions/`.

## 8. Scope limits

The first build does not include foundation model training, unlimited integrations, automatic application submission, autonomous permission expansion, mobile parity, or silent self-modification.
