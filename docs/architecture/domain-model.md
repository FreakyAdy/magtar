# Magtar domain model

**Status:** Shared contract for the first vertical slice  
**Version:** 1  
**Sources:** `SPEC.md`, `DESIGN.md`, and research decisions 0001–0002

## Contract goals

- Keep workflow data, validation, build generation, and execution independent of Tauri and React Flow.
- Make saved systems serializable and versioned. A run always refers to the exact saved system version it used.
- Preserve stable node and connection IDs across scoped edits.
- Store node positions in the workflow so a saved system reopens in a useful layout. Keep pan and zoom in separate presentation state.
- Store no credential values in a system, run, artifact, event, or export. Systems may refer to an opaque `SecretRef` only.
- Keep permissions as explicit grants. A council recommendation never becomes user consent.

## Entities

### System and SystemVersion

`System` is the current editable definition. `schemaVersion` controls serialized shape migrations; `version` increments only on an explicit save. Build generation and editing may update an unsaved draft without incrementing the saved version. A `SystemVersion` is an immutable snapshot created on save.

Fields: stable `id`, `schemaVersion`, positive `version`, `name`, user goal, lifecycle `status`, `agents`, `workflow`, requested/granted `permissions`, optional `scheduleId`, and UTC `createdAt` / `updatedAt` timestamps.

### Agent

An `Agent` is a named, inspectable role with a stable ID, role, purpose, and instruction summary. The first slice uses deterministic mock roles (`operator`, `analyst`, `guardian`, `advocate`, and workflow `executor`). Chat and workflow planning may use the OpenCode ACP adapter with the explicitly selected Big Pickle model; ACP output is validated before it becomes domain events. Workflow execution remains a deterministic local fixture runner.

### Workflow, Node, and Connection

`Workflow` contains ordered nodes and directed connections. A node has a stable ID, kind, title, user-readable purpose, lifecycle state, JSON configuration, input/output port declarations, optional `agentId`, permission references, and 2D canvas position. A connection references existing source/target node IDs and port IDs. React Flow objects are projections of these entities, not the persisted contract.

Node lifecycle: `proposed`, `building`, `ready`, `running`, `needs-approval`, `blocked`, `complete`, `failed`. A ready workflow has at least one valid start-to-output path, all required connections reference existing nodes, and every node configuration passes its kind validator.

### PermissionGrant, Approval, and SecretRef

`PermissionGrant` names one tool/capability, resource scope, and operation (`read`, `draft`, `write`, `submit`, `spend`, `delete`). Its state is `requested`, `granted`, `denied`, or `revoked`. External access defaults to ungranted; the mock workflow may declare read-only fixture access for review.

`Approval` records a user decision for one run, system version, node, and canonical action digest. Editing material action details invalidates it. No approval object may authorize a later run or an expanded action.

`SecretRef` contains only an opaque ID and a display label. OpenAI-compatible API keys are stored through native Tauri commands in the OS credential store and are not copied into systems, runs, artifacts, browser storage, or model settings. Native keyring behavior still needs a desktop build verification.

### Run and Artifact

`Run` contains a stable ID, `systemId`, immutable `systemVersion`, status (`queued`, `running`, `waiting`, `completed`, `failed`, `cancelled`, `interrupted`), UTC start/end timestamps, and an event cursor. A run cannot mutate its source `SystemVersion`.

`Artifact` is a typed output owned by a run and optional node. It contains a safe summary/content and zero or more `SourceReference` records. Mock sources are clearly marked as local fixtures; they are not presented as live web research.

### Schedule

`Schedule` is persisted intent with an explicit cadence, IANA timezone, state (`draft`, `active`, `paused`, `revoked`), next/last occurrence, system version policy, and runtime guarantee. The first implementation may expose only app-open scheduling after run-once is stable. It must never imply execution while the app is closed unless an OS-backed helper is present and verified.

## Serialization and validation

- Persist JSON-compatible values with `schemaVersion: 1`; reject unknown schema versions with a migration-required error.
- Validate IDs, unique node/connection IDs, connection endpoints and ports, node kinds/configuration, permission references, and status transitions before save or run.
- Validate imported data before accepting it; do not execute arbitrary serialized instructions as code.
- Keep system definitions free of run history and secret values. Runs/events/artifacts reference a system version by ID and version.
- Store canonical system versions and append-only activity through `SystemRepository` / `RunRepository` interfaces. SQLite is the selected local desktop adapter; browser preview may use a development adapter without changing domain contracts.
- Keep viewport zoom/pan outside the versioned system. Node positions are part of `WorkflowNode` and survive save/reopen.

## Version and identity rules

- IDs are opaque strings generated once and retained when a node is edited or moved.
- Event IDs are unique. Event sequence numbers are strictly increasing within a build or run and timestamps are ISO 8601 UTC.
- `version` is a positive integer scoped to a system. Saving a changed system creates the next immutable snapshot; runs pin that snapshot.
- Timestamps do not determine event ordering; the monotonic sequence does.

## Typed source

The TypeScript source contract is [`src/domain/contracts.ts`](../../src/domain/contracts.ts). Event names and ordering are detailed in [`events.md`](events.md).

## Evidence and decisions

- Desktop shell and native boundary: [Decision 0001](../decisions/0001-desktop-shell.md).
- Persistence, permissions, schedules, and secret boundaries: [Decision 0002](../decisions/0002-trust-persistence.md).
- Canvas projection and event reducer: [Workflow canvas decision](../decisions/workflow-canvas.md).
- User-visible states and recovery: [MVP UX flows](../ux/mvp-flows.md).

## Risks and open questions

- The schedule runtime guarantee and retention/deletion rules need a later product decision.
- Native OS credential storage is implemented in the Tauri command layer but not compile-verified in this environment.
- `schemaVersion` migrations must be defined before external system import/export is advertised.

## Handoff

### Outcome

Defined a shell-independent, versioned domain model for systems, workflows, nodes, permissions, approvals, runs, schedules, artifacts, and secret references.

### Files changed

- Added `docs/architecture/domain-model.md`.
- Added `src/domain/contracts.ts`.

### Verification

- Cross-checked fields and constraints against the product spec and research decisions 0001–0002.
- Type-level contract is intended for the React UI, mock orchestration, and persistence adapter.

### Risks and open questions

- Scheduling remains app-open-only unless an OS integration is verified; real credential storage is deferred.

### Recommendation for the next agent

Implement the event reducer, validator, deterministic planner, and executor against `src/domain/contracts.ts`; keep all shell and canvas types in adapters.
