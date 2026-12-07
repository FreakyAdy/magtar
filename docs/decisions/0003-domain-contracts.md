# Decision 0003: shared domain and event contracts

**Status:** Accepted for the first vertical slice  
**Date:** 2026-12-07

## Context

The UI, event-driven graph, deterministic mocks, and persistence must share one representation without coupling saved systems to Tauri or React Flow. Build generation must be observable and recoverable; runs must reference an immutable saved version.

## Options considered

- Let React Flow own the system graph and persist its JSON snapshot.
- Let each UI feature define its own workflow and event types.
- Define one JSON-compatible Magtar domain model and typed event unions, with React Flow as a projection and storage behind repositories.

## Decision

Use the shared TypeScript contracts in `src/domain/contracts.ts` and the documented model/event rules in `docs/architecture/`. Systems are versioned canonical data; React Flow node/edge objects are projections. Build and run streams are distinct, ordered, append-only event aggregates. A run pins a saved system version.

## Consequences

- Planner, reducer, validator, executor, persistence, and UI must import the same contracts.
- IDs stay stable across scoped node edits; event sequences are strictly increasing per build/run.
- Save increments the system version. Edits before save are drafts; past run inputs remain immutable.
- Browser and desktop persistence adapters can differ behind the same repository interface.
- Schedules and secret storage remain explicit contracts even though native scheduling and credential values are not part of the first slice.

## Evidence

- `SPEC.md` sections 6–9 and acceptance criteria 5–8 and 11–12.
- [Desktop shell decision](0001-desktop-shell.md), [trust and persistence decision](0002-trust-persistence.md), and [canvas decision](workflow-canvas.md).
- [Domain model](../architecture/domain-model.md) and [event schema](../architecture/events.md).
