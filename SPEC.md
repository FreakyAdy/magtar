# Magtar — Spec-Driven Build Specification

**Status:** Draft v0.1  
**Product:** Living AI Systems desktop application  
**Repository:** `FreakyAdy/magtar`  
**Primary validation target:** A user can describe a recurring research task, inspect the generated system, run it, and schedule it without technical setup.

**Build handoff:** Follow `BUILD_PLAN.md`; use `START_BUILD.md` when beginning from a fresh chat.

## 1. Product objective

Magtar is a desktop-first personal AI creation and execution environment. A user describes an outcome in natural language; Magtar proposes a visible, editable system of agents and workflow steps; the user reviews permissions; and the system runs once or repeatedly with observable activity and history.

The product must feel as approachable as chat while making the underlying system understandable and controllable.

## 2. MVP use case

### Internship and hackathon discovery system

The user can:

1. Describe interests, skills, location, eligibility, and deadlines in chat.
2. Ask Magtar to generate a discovery workflow.
3. Inspect the generated nodes and connections on a visual canvas.
4. Edit the workflow through chat or direct manipulation.
5. Run the workflow once.
6. Review sources, matches, failures, and generated recommendations.
7. Schedule a future run.
8. Pause, resume, or delete the schedule.

The first version should use a small, explicit set of source/tool adapters and should not claim universal web coverage.

## 3. Users

- Students and job seekers who want recurring opportunity research.
- Creators and freelancers who want repeatable research or preparation systems.
- Technical users who want to inspect and customize the generated workflow.

## 4. Core experience

### 4.1 Chat

- Start a new task from a conversational prompt.
- Show the assistant's plan before creating or running a system.
- Explain generated components in plain language.
- Convert a successful one-time task into a saved system.

### 4.2 Systems

- List saved agents and workflows.
- Show status: draft, ready, running, paused, failed, or archived.
- Allow rename, duplicate, export, archive, and delete with confirmation.

### 4.3 Visual canvas

- Render nodes, ports, labels, and directed connections.
- Select a node to inspect its purpose, inputs, outputs, tools, permissions, and latest result.
- Support adding, removing, reconnecting, and configuring nodes.
- Keep the canvas usable at laptop widths and support zoom/pan.

### 4.4 Execution

- Run once from the canvas or chat.
- Display live progress and completed steps.
- Persist execution history, outputs, errors, timestamps, and source references.
- Allow cancellation where technically possible.

### 4.5 Scheduling and control

- Create a one-time or recurring schedule.
- Display the next run and last run.
- Pause, resume, and revoke schedules.
- Require confirmation before enabling a recurring run.

### 4.6 Permissions and trust

- Show what data and tools a system can access before first run.
- Default to read-only research and draft outputs.
- Require explicit confirmation for sending messages, submitting forms, spending money, deleting data, or other consequential actions.
- Never expand permissions automatically.

## 5. Two-mode desktop experience

The product has two distinct top-level sections, similar to the separation between Chat and Work experiences.

### Chat

Chat is the familiar everyday entry point. Users can ask questions, request one-time tasks, research, write, plan, and describe a desired outcome without knowing anything about agents or workflows. When a request is suitable for a reusable system, Chat offers to open it in Build.

Chat keeps local conversation history with clear new-chat and return navigation. Assistant output supports readable structured Markdown, including headings, paragraphs, lists, and tables. The conversation column is centered within the content area, with a bottom-pinned composer. Provider controls and raw model telemetry live in Settings, not in the Chat chrome.

### Build

Build is the AI system creation workspace. It combines a conversational build panel with a live visual canvas, similar in spirit to n8n, except the user describes the desired result and Magtar creates and wires the system automatically.

The user should be able to watch the system being created in real time:

1. The user describes an outcome in the Build conversation.
2. Magtar proposes a plan and asks for missing information or permissions.
3. The canvas visibly creates agents, tools, conditions, and connections.
4. Each generated component explains what it does and why it exists.
5. The user can interrupt, approve, reject, or request changes while the system is being built.
6. The user can select any visual component and ask for a modification in natural language.
7. The same canvas shows execution progress when the system runs.

Build should feel like an AI-operated visual editor, not a blank diagramming tool. Manual node editing remains available for advanced users, but it is not required for the initial creation path.

The first client is a desktop application with a two-mode shell and a three-pane Build workspace. Keep the graph central, place the step index on the left and selected-node Inspector on the right, and dock the Operator composer below the panes:

```text
┌────────────────────────────────────────────────────────────┐
│ Chat | Build                                      Settings  │
├──────────────┬─────────────────────────────┬───────────────┤
│ Steps        │ Canvas / execution view     │ Inspector      │
│              │                             │ Properties     │
│              │                             │ Permissions    │
└──────────────┴─────────────────────────────┴───────────────┘
                    Operator composer
```

Desktop is the initial priority because the canvas, execution inspection, permissions, and debugging benefit from screen space. The domain model and API must remain device-independent so a later mobile or web client can reuse them.

## 6. Real-time AI construction

The Build experience must expose generation as an observable sequence rather than waiting for a final opaque result. The UI should stream structured build events such as `plan.created`, `component.proposed`, `component.created`, `connection.created`, `permission.required`, `build.paused`, `build.completed`, and `build.failed`.

The canvas should update from these events. Components may initially appear as proposed or incomplete, then transition to ready after their configuration and connections validate. If generation fails, the partial system remains inspectable and recoverable.

The AI may automatically choose and configure components, but it must not silently grant permissions or perform consequential actions. The user remains able to review the generated system before running it.

## 7. Suggested architecture

Use replaceable boundaries rather than coupling the UI to a specific model provider.

- **Desktop shell:** cross-platform desktop client with a web UI layer.
- **UI:** chat, canvas, inspector, activity, schedules, and permission dialogs.
- **Mode router:** separates the lightweight Chat experience from the Build workspace while allowing a conversation to hand off into Build.
- **Domain model:** versioned `System`, `Agent`, `Workflow`, `Node`, `Connection`, `Run`, `Schedule`, `Permission`, and `Artifact` entities.
- **Orchestrator:** validates systems, resolves dependencies, executes nodes, persists events, and handles retries/cancellation.
- **Model gateway:** provider-neutral interface for planning, generation, transformation, and evaluation.
- **Tool gateway:** allowlisted adapters with explicit capability declarations.
- **Persistence:** local-first project data plus optional synced/cloud execution storage; the implementation must make the boundary explicit.
- **Event stream:** append-only run events for activity UI, replay, debugging, and future analytics.
- **Build event stream:** structured events that let the canvas render AI construction live instead of refreshing only after generation finishes.
- **Settings:** configure OpenCode ACP or an OpenAI-compatible local endpoint. Native API keys are stored in OS credential storage; browser preview never writes keys to localStorage.

The implementation team may choose the concrete stack after a short research spike. The choice must be documented with tradeoffs and a proof-of-concept before the UI is deeply coupled to it.

## 8. System contracts

Generated systems must be serializable, inspectable, versioned, and diffable. A minimal workflow representation should include:

```json
{
  "id": "system-id",
  "version": 1,
  "name": "Opportunity discovery",
  "nodes": [],
  "connections": [],
  "permissions": [],
  "schedule": null,
  "createdAt": "",
  "updatedAt": ""
}
```

Every run emits structured events such as `run.started`, `node.started`, `node.completed`, `node.failed`, `approval.required`, and `run.completed`.

## 9. Non-functional requirements

- A new user can generate a draft system without reading documentation.
- The app never hides whether a system is drafting, running, waiting for approval, paused, or failed.
- Errors are actionable and preserve enough context for debugging.
- Secrets and credentials are never written to logs or exported system definitions.
- Destructive or consequential actions require confirmation.
- The UI remains responsive while runs execute.
- Automated tests cover domain validation, permission checks, workflow execution, and serialization.
- The app can run with mocked model and tool providers for local development.
- Local fixture runs identify their source data as fixtures. A model plan outside the fixture runner's supported data domain cannot be presented as an accurate real-world run.
- Build generation is observable in the UI from the first plan event through a completed or failed system.
- Chat can hand off to Build without losing the user's original request or conversation context.

## 10. MVP acceptance criteria

1. A user can create a project and submit a natural-language request.
2. The app generates a reviewable workflow draft with at least three visible steps.
3. The user can inspect and edit a node in chat and see the canvas update.
4. The user can run the workflow with mocked or approved source adapters.
5. The activity view shows progress, outputs, sources, and failures.
6. The user can save, reopen, duplicate, and version the workflow.
7. The user can schedule, pause, resume, and cancel a run.
8. The app explains permissions before execution and blocks unapproved consequential actions.
9. A fresh developer can run the app and tests from the repository instructions.
10. Chat and Build are visibly distinct sections with clear navigation between them.
11. Build renders generated components and connections incrementally while the AI is constructing the system.
12. A user can select a generated component and change it through natural language without rebuilding unrelated parts.
13. Chat threads persist across reloads, can be reopened from history, and render structured assistant output clearly.
14. Settings connects the selected model route without exposing provider diagnostics in Chat or Build. OpenCode ACP with Big Pickle is the first live route; local models are configured explicitly without silent downloads.

## 11. Delivery phases

### Phase 0 — Research and decisions

- Compare desktop shells, canvas libraries, local persistence, model gateways, and scheduling approaches.
- Record decisions in `docs/decisions/`.
- Produce a thin technical spike for the canvas and event stream.

### Phase 1 — Vertical slice

- Desktop shell with Chat and Build sections, project creation, chat-to-build handoff, mocked planner, live workflow canvas, mocked execution, and activity history.

### Phase 2 — Real usefulness

- One or two reliable opportunity-source adapters, source citations, workflow editing, saved versions, and permission review.

### Phase 3 — Persistence and recurrence

- Schedules, pause/resume/cancel, local data protection, failure recovery, and repeat-run comparison.

### Phase 4 — Validation

- Usability tests with target users, instrumentation for creation-to-repeat usage, and a decision on whether to broaden integrations.

## 12. Research questions

- Which desktop framework gives the best balance of iteration speed, security, packaging, and cross-platform support?
- Which canvas library supports accessible node editing and reliable state serialization?
- Which model/provider abstractions support structured workflow generation and safe edits?
- How should local-first data, credentials, and optional cloud execution be separated?
- What scheduling model works when the desktop app is closed?
- Which sources can be used reliably and legally for the initial opportunity workflow?
- Which event protocol and UI state model can render incremental AI construction without flicker or inconsistent partial graphs?
- How should the Chat-to-Build handoff preserve context while keeping Chat simple?

## 13. Out of scope for MVP

- Training foundation models.
- Unlimited integrations.
- Silent autonomous self-modification.
- Automatic application submission or outbound messaging.
- A full business ERP/project-management suite.
- Mobile parity before desktop workflows are validated.

## 14. Definition of done

A feature is done when its behavior is documented, tested, observable in the UI, safe under its declared permissions, and usable from a clean checkout. Agents must update the relevant decision or implementation note when research changes a design assumption.
