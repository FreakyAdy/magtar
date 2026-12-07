# Magtar MVP desktop flows

**Status:** Research draft v0.1  
**Scope:** Desktop-first UX for Chat, Build, the first opportunity-discovery system, and the MVP control loop.

## Outcome

Keep Chat as the low-friction place to state a goal and get help. Move users into Build when they want to create a reusable system, and make construction, review, execution, and recovery visible there. A system remains a draft until its graph validates and the user has reviewed the permissions needed to run it.

The flow follows the vertical slice in `BUILD_PLAN.md`:

```text
Chat → Build → describe a system → watch the graph appear → inspect/edit
     → run mock workflow → view activity → save/reopen
```

Scheduling, recurrence controls, and the full permission review are included in the MVP interaction model, but can follow the stable one-time run in the implementation sequence.

## UX rules

1. **Two clear modes:** persistent Chat and Build navigation shows which mode is active. Handoff keeps the original conversation and prompt.
2. **The graph is the main object in Build:** the Operator narrates briefly, while the canvas shows the actual system and the Inspector exposes the selected node.
3. **Build is observable:** show the plan, each proposed component, each committed component/connection, validation, and the final ready or failed state. Never imply the graph exists before its events arrive.
4. **Partial work survives:** pause, missing information, permission checkpoints, and build errors leave the current draft inspectable and resumable.
5. **Plain-language state plus detail:** labels pair color with text or an icon; raw event detail and Relay Council reasoning are available on demand.
6. **Review precedes action:** users can inspect the graph and permission manifest before running. Recurrence requires an explicit confirmation.
7. **Edits are scoped:** a natural-language request made with a node selected targets that node. Show the change before applying it and leave unrelated nodes untouched.
8. **Motion is optional:** reduced-motion mode shows state changes and progress without relying on animated traces or pulses.

These rules synthesize `SPEC.md` sections 4–6 and 9–10, `DESIGN.md` sections 2.2–7, and the integration order in `BUILD_PLAN.md`.

## Desktop shell and layout

- **Top navigation:** Chat and Build are distinct primary destinations; the current system title and save state remain visible in Build.
- **Chat:** familiar conversation view with an empty welcome state and a bottom-docked composer. Do not show a sample request or a large “start with the outcome” hero. Keep reusable-system handoff beside the assistant response.
- **Build:** a fixed-height, three-pane workspace. Left: step list and optional outline. Center: canvas and run view. Right: selected-node Inspector. Dock the Operator prompt composer below the panes, in the same position as Chat’s composer.
- **Inspector:** keep name, purpose, and scoped change preview visible. Put JSON configuration, ports, and access details behind a disclosure. The Inspector body scrolls internally; opening node details must not grow the app page.
- **Review strip:** keep Analyst / Guardian / Advocate checks collapsed under a small “Review checks” disclosure. Do not make three parallel chat streams.
- **Small desktop windows:** keep the step list and selected Inspector in sidebars or drawers, preserving canvas controls and an obvious selected-item context. Keep the bottom Operator composer reachable without horizontal scrolling at the target laptop width.
- **Global status vocabulary:** `DRAFT`, `BUILDING`, `NEEDS INPUT`, `NEEDS APPROVAL`, `READY`, `RUNNING`, `PAUSED`, `FAILED`, and `COMPLETE`. Pair each with readable text, not color alone.

## Flow 1: first launch and first request

| Step | User sees / does | System response | State and recovery |
| --- | --- | --- | --- |
| 1. Open app | Chat is selected with persistent history and a clear bottom composer; no sample request is prefilled. | Opens local workspace data. OpenCode ACP is the preferred model route and connects when requested. | User can enter a prompt or reopen a saved thread. |
| 2. Describe goal | User enters interests, skills, location, eligibility, and deadline for internship/hackathon discovery, or another outcome. | Operator acknowledges the goal and presents a concise proposed plan before any system is created or run. | Preserve the original text in the conversation and draft context. |
| 3. Choose reusable system | User chooses **Open in Build** on the proposal. | Opens Build with the prompt, relevant conversation context, assumptions, and unresolved questions carried over. | User can return to Chat; the handoff does not discard or duplicate the prompt. |

**Empty-state acceptance:** a new user can find the bottom composer, enter any prompt without a prefilled template, and understand that Chat answers requests while Build creates inspectable systems.

## Flow 2: Chat-to-Build handoff

1. Chat offers an explicit **Open in Build** action after the prompt receives a response; it does not require a sample template.
2. The action opens a new draft in Build; it does not run tools or grant capabilities. Unsupported goal types are rejected before fixture data can be run.
3. Build carries the original request into the bottom-docked Operator composer. The user can edit the goal before generation.
4. If required details are missing, the bottom-docked Operator asks focused questions. Answers become visible assumptions/configuration, not hidden prompt context.
5. Once the user submits a supported opportunity-discovery request, ACP streams complete structured steps into Build events and the graph. The user can navigate back to Chat while the draft remains available under Systems.

**Handoff payload:** source conversation reference when available, original request text, captured answers, explicit assumptions, proposed system name, and unresolved questions. Secrets or credentials are not included in exported system definitions.

**Return path:** Chat can show a compact draft/running/completed system card linking to the same saved system or run. Returning to Chat must not cancel an active build/run or reset the selected system.

## Flow 3: live graph construction

The build conversation and graph share one draft/system identifier. The graph changes only in response to ordered build events; the Operator gives concise narration, not an opaque completion spinner.

| Phase | Visible UI | Interaction / transition |
| --- | --- | --- |
| Intent received | Goal and extracted constraints appear as an editable summary. Status: `DRAFT`. | User can correct the goal or start generation. |
| Plan created | `plan.created` adds a short ordered plan and expected components. | User can pause or request a change before construction continues. |
| Component proposed | `component.proposed` creates a visibly provisional item with a plain-language purpose. | Proposal is inspectable; proposed does not mean runnable. |
| Component created | `component.created` fills its configuration and moves it to building/ready after validation. | Selection opens the Inspector; the user can pause the stream. |
| Connection created | `connection.created` draws a directed edge once both endpoints exist. | Label the data being passed when that helps the user understand the connection. |
| Permission needed | `permission.required` marks the affected node and shows purpose, scope, and available choices. | User may approve that exact capability, defer, or reject. No capability is silently granted. The graph may continue only where independent steps remain safe. |
| Validation | Show missing inputs, disconnected nodes, or invalid output paths beside the affected item. | **Fix** returns to a scoped edit; validation failure leaves the partial graph in place. |
| Completed | `build.completed` leaves a stable `READY` graph and a short summary of assumptions and permissions. | Offer **Run once**, **Save**, or **Review**; Schedule may appear after run/persistence are ready. |
| Failed / paused | `build.failed` or `build.paused` retains all committed nodes and edges, highlights the current point, and explains the next action. | **Resume**, **Retry step**, **Edit draft**, or **Discard draft** as applicable. Discard is confirmed when there is user-authored work. |

### Construction controls

- Keep **Pause build** available while generation is in progress. Replace it with **Resume build** when paused.
- Interruption stops future generation events, not the display of already-created components.
- Show the latest completed event and progress in words (for example, “3 of 5 steps connected”); percentage is optional and must not imply model certainty.
- On a build failure, name the failed operation and preserve the last valid graph revision. Retry should be idempotent or explain that a new draft revision will be created.
- An event log is available for technical users, but the default surface explains component purpose and current state.

## Flow 4: inspect and edit a node

1. The user selects a graph node by pointer or keyboard. Focus and selection are visible, and the Inspector opens with the node's purpose, status, configuration, inputs/outputs, tools, permission, and latest result.
2. The user may make a direct field edit or ask the Operator to change the selected node in natural language (for example, “Only include opportunities with a deadline at least two weeks away”).
3. The Operator states the exact proposed change and any effects on adjacent connections or permissions. It does not silently modify the graph.
4. On **Apply change**, only the targeted node and necessary dependent validation are updated. Unrelated nodes keep their IDs and configuration. The canvas marks the unsaved revision.
5. Validation runs against the changed node and affected edges. Errors appear inline with a recovery action; the previous valid revision remains recoverable.
6. Save records the new system version. Reopen shows the saved version and makes the latest version explicit.

**Keyboard path:** Tab/arrow navigation reaches nodes and toolbar controls; Enter/Space selects or activates; Escape closes the Inspector or dismisses a menu without losing graph focus. Canvas zoom and selection must not require a pointer. Screen-reader labels announce node name, type, and state.

## Flow 5: review permissions and run once

1. User clicks **Run once** from the ready system.
2. Before execution, show a compact permission summary: tool/data source, access level, purpose, whether output is draft-only, and any missing approval. Read-only opportunity research is the default capability.
3. If a required read-only capability is unapproved, ask for approval scoped to that adapter/action. **Not now** returns to the ready graph without starting the run. If rejected, block the dependent path and explain what will not run.
4. If a system includes a consequential capability (send, submit, spend, delete, or another irreversible external action), do not run that action without a specific user confirmation. Council approval or a majority cannot replace consent.
5. After review, show `RUNNING`, elapsed time, current node, completed nodes, and a **Cancel run** action where supported.
6. Each `node.started`, `node.completed`, or `node.failed` updates both the graph and Activity. Completed outputs, source references, and errors remain attached to their node/run.
7. On success, show a concise result summary and link to the full Activity record. On failure, show the failed node, actionable reason, partial outputs, and **Retry failed step** or **Run again** when valid.

### Run states

| State | User-facing explanation | Available action |
| --- | --- | --- |
| Ready | “This system is configured and can run.” | Review access, run once, save |
| Needs approval | “This source needs permission before its step can run.” | Review scope, approve, defer, reject |
| Running | Current step and progress are visible. | Cancel where supported, inspect activity |
| Waiting | Explicitly name the approval or input required. | Approve, provide input, cancel |
| Failed | Show failing step, safe-to-retry status, and retained outputs. | Retry, edit, open details |
| Complete | Summarize matched opportunities and sources. | Open results, save, run again, create schedule |
| Cancelled | State which steps finished and which did not run. | Inspect partial activity, run again |

## Flow 6: Activity, results, and recovery

- Activity is a chronological run ledger, grouped by run and expandable by node. The overview shows start/end time, final state, completed/failed counts, and a short result.
- A node detail shows the event sequence, output, source references, and safe diagnostic error. Redact credentials and secret values from event text and exports.
- Selecting an event focuses its node in the graph and opens the matching Inspector section.
- A retry creates an explicit new attempt/run reference; it does not erase the failed attempt. Explain whether completed prior steps will be reused or rerun.
- Empty Activity says no runs have occurred and links to **Run once**. A failed run never appears as a successful empty result.

## Flow 7: save, reopen, and version

1. Show unsaved changes in the system header after generation or edit.
2. **Save** persists an inspectable, versioned system locally and reports the saved version/time.
3. **Systems** lists the name, status, last modified time, and current version. Selecting a system reopens its saved graph and recent activity.
4. Leaving with unsaved changes prompts **Save**, **Discard changes**, or **Stay here**. Discard confirmation is explicit.
5. Version history identifies each saved revision and allows the user to compare the summary and restore a prior version as a new current revision.

## Flow 8: schedule and control recurrence

Schedule is available only for a saved, validated system with resolved required permissions. The user chooses one-time or recurring timing and sees the next scheduled run, timezone, and last run before enabling it.

1. User opens **Schedule** and chooses cadence/time.
2. Review shows the exact recurrence, timezone, permission scopes, and what happens when a step fails or needs approval.
3. Before enabling recurrence, Magtar asks for explicit confirmation. Starting recurring execution is a consequential state change.
4. The schedule appears in Schedules with `ACTIVE`, next-run, and last-run values. The user can pause, resume, or cancel/revoke it.
5. If a scheduled run needs new permission, pause the affected execution and notify in the app; never expand scope automatically. A failed run is recorded and does not silently alter the schedule.
6. Resume shows the recurrence and the next run again; cancel confirms that future runs will stop while preserving past activity.

**Scope note:** The first vertical slice prioritizes stable run-once behavior. When background execution and app-closed behavior are not yet available, the UI must say whether a schedule runs only while Magtar is open instead of implying an operating-system guarantee.

## Failure and boundary cases

- **Incomplete prompt:** ask only for required missing details; retain answers in the draft.
- **No plan or malformed event:** show build error and keep the last valid graph; offer retry or edit.
- **Connection references missing node:** reject that event and show a recoverable validation error rather than rendering a dangling edge.
- **Permission denied/deferred:** keep unrelated safe components editable; block any capability-dependent execution path and explain the impact. The first fixture workflow requests no external access; a complete approval/resume UI remains future work.
- **App closes during build/run:** on reopen, recover the latest persisted state and clearly mark whether work completed, paused, or was interrupted. Do not invent completion.
- **Save failure:** retain the in-memory draft, mark it unsaved, and offer retry.
- **Schedule unavailable:** keep one-time run usable and explain the current local scheduling boundary.
- **Reduced motion:** replace animated line drawing and node transitions with instant state changes plus text status.

## Acceptance questions

1. Can a first-time user distinguish a one-time Chat answer from a reusable system draft?
2. Does the Chat-to-Build handoff preserve the full original request and make assumptions visible?
3. Can the user tell which nodes are proposed, ready, blocked, and running without relying on color or animation?
4. Does every streamed build event have an understandable UI consequence, including pause and failure?
5. Can a user edit one node through chat and verify that unrelated nodes remain unchanged?
6. Are required read-only permissions visible before run, and are consequential actions blocked until explicitly confirmed?
7. Can the user find outputs, sources, failures, and retry history from Activity?
8. Does save/reopen clearly identify the current system version and unsaved edits?
9. Does the scheduling UI state the timezone and whether the app must remain open?
10. Can keyboard-only users select a node, inspect it, edit it, run the system, and reach Activity?

## Evidence or implementation

- `SPEC.md`: Chat/Build separation, first opportunity-discovery use case, live build events, node inspection/editing, permission-before-run, activity history, save/reopen/version, scheduling controls, reduced-risk defaults, and MVP acceptance criteria.
- `DESIGN.md`: command-report visual hierarchy, Operator narration, Relay Council review strip, explicit state language, build choreography, and reduced-motion requirement.
- `BUILD_PLAN.md`: vertical-slice sequence, parallel implementation boundaries, run-once before scheduling, and required failure/keyboard verification.
- `codex.md` and `agents.md`: mocks first, replaceable boundaries, preserve user changes, and durable handoffs.

## Files changed

- Added `docs/ux/mvp-flows.md`.

## Verification

- Checked the flow coverage against the product requirements and acceptance criteria in `SPEC.md` and the sequence in `BUILD_PLAN.md`.
- Confirmed each requested path includes visible states, user actions, and recovery behavior.
- No application code or existing product document was modified.

## Risks and open questions

- Exact first-run permission timing depends on which source adapters the first mock and later production system expose.
- The scheduling guarantee while Magtar is closed depends on the desktop shell and operating-system scheduler decision.
- The system/version restoration interaction should align with the eventual persistence contract and its conflict behavior.
- Target minimum desktop width and screen-reader behavior need verification against the selected canvas library.

## Recommendation for the next agent

Use the handoff, event-state, and recovery contracts here to shape the desktop routes and Build workspace. Keep schedule controls visibly scoped to the actual runtime guarantee, and wire the canvas to structured build/run events rather than to a final generated graph snapshot.
