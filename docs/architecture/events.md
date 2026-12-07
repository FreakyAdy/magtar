# Magtar build and run events

**Status:** Shared contract for the first vertical slice  
**Version:** 1

Build construction and workflow execution are separate streams. Build events mutate a draft system. Run events describe one execution of an immutable saved system version. The UI updates from these ordered events; it does not infer completion from an opaque promise or replace the graph with a final snapshot.

## Event envelope

Each event contains:

```ts
{
  eventId: string;       // unique and stable across retries/replay
  aggregateId: string;   // buildId for BuildEvent, runId for RunEvent
  sequence: number;      // strictly increasing within the aggregate; starts at 1
  occurredAt: string;    // ISO 8601 UTC
  type: string;          // discriminant listed below
  payload: object;
}
```

Sequence is authoritative; timestamps are display metadata. A consumer ignores a replayed `eventId`, applies the next expected sequence, and reports a gap or malformed event without discarding the last valid state. All safe summaries and errors are redacted before persistence.

## Build events

| Event | Payload | State effect |
| --- | --- | --- |
| `plan.created` | goal, plan summary, ordered component plan | Adds visible intent/plan; does not create runnable nodes. |
| `component.proposed` | provisional node | Adds an inspectable proposed node with purpose. |
| `component.created` | configured node | Commits/replaces the same stable node ID and advances it to building or ready. |
| `connection.created` | directed connection | Adds an edge only after both endpoint nodes and port IDs validate. |
| `permission.required` | requested `PermissionGrant` | Marks the affected capability as awaiting review; does not grant it. |
| `build.paused` | reason, optional current entity | Stops future events and retains the partial graph. |
| `build.completed` | ready system summary, validation result | Completes only after graph and permission-manifest validation. |
| `build.failed` | safe `DomainError`, optional current entity | Retains the last valid graph and exposes a recovery action. |

The implementation may add versioned event types later, but it must not silently change the meaning of these names or payloads. `component.proposed` and `component.created` for the same node share the ID; replay must not duplicate it.

## Run events

| Event | Payload | State effect |
| --- | --- | --- |
| `run.started` | system ID/version | Opens a run pinned to the saved version. |
| `node.started` | node ID, attempt number | Marks one node active. |
| `node.completed` | node ID, attempt, artifact IDs, safe summary | Stores output references and advances progress. |
| `node.failed` | node ID, attempt, safe error | Preserves earlier outputs and records recovery/retry guidance. |
| `approval.required` | approval request and exact user-facing summary | Pauses before the consequential side effect. |
| `run.cancelled` | reason, completed node IDs | Stops future work and preserves partial results. |
| `run.interrupted` | recovery reason and retained artifact IDs | Marks an in-flight run interrupted after it has been stale for two minutes at app startup. |
| `run.failed` | failed node ID/attempt, safe error, retained artifact IDs | Ends unsuccessfully while preserving partial outputs and a retry path. |
| `run.completed` | result summary and artifact IDs | Ends successfully after all required nodes finish. |

An approval is scoped to the run, immutable system version, node, and action digest. Granting approval never mutates the permission set for future runs.

## Ordering, replay, and error rules

1. A producer emits sequence 1 first, then increments by one. Two events in a stream never share a sequence number.
2. Consumers deduplicate by event ID. A duplicate is a no-op; the same event ID with different content is an integrity error.
3. A sequence lower than the next expected value is an old replay; a higher sequence is a gap and is rejected or buffered until predecessors arrive. The consumer never applies later graph changes over a missing predecessor.
4. An invalid connection, unknown node, invalid status transition, or unknown event type produces a safe error and leaves the last valid projection intact.
5. Failure is explicit. A failed build/run remains inspectable with partial nodes, outputs, and events; failures are not converted to successful empty results.
6. Event payloads may contain fixture outputs and source references but never credential values, auth headers, or raw secret-bearing environment data.
7. Cancellation is best-effort after a node begins; the UI reports completed work and any uncertain external side effect. The mock runner is fully cancellable between node steps.

## State transitions

- Build: `draft → building → paused → building → ready`; any active build may enter `failed`, retaining the partial graph. A user may edit/retry from `failed`.
- Node during build: `proposed → building → ready`, with `needs-approval` or `blocked` available where validation requires it.
- Run: `queued → running → completed | failed | cancelled | waiting`; terminal failure is represented by `run.failed`; `waiting → running | cancelled`; stale in-flight runs reopen as `interrupted` and are never called complete.
- Node during run: `ready → running → complete | failed`; retry creates a new attempt/event sequence and does not erase the earlier attempt.

## Type source and consumers

Discriminated TypeScript unions are in [`src/domain/contracts.ts`](../../src/domain/contracts.ts). The mock planner/executor, pure reducers, persistence repositories, and UI all consume these contracts. React Flow nodes and edges are projections of the current domain state.

## Verification targets

- Reducer tests cover event order, duplicate delivery, sequence gaps, unknown node references, and failure with a retained partial graph.
- Mock execution tests assert deterministic ordered node outputs and one terminal event.
- Persistence tests assert system version pinning, event ordering, atomic event/artifact writes, stale-run recovery, redaction boundaries, and save/reopen round-trip.
