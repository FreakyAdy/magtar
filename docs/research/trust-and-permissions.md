# Trust, Permissions, Persistence, and Scheduling

**Status:** Research recommendation for the Magtar MVP  
**Reviewed:** 2026-12-07  
**Scope:** Local data, credentials, workflow permissions, approval checkpoints, activity history, scheduling, and recovery. This is a product and architecture recommendation; it does not claim that the proposed controls have been implemented.

## Outcome

Use a local-first database for systems, versions, runs, structured events, and activity. Keep credentials in a separate operating-system-backed secret store behind a replaceable `SecretStore` interface. Model permissions as narrow capabilities and bind approvals to the exact system version, action, and run. In the first runnable slice, keep tools deterministic and local; do not add production credentials or consequential actions. Define schedule behavior honestly before enabling recurrence: a desktop timer cannot promise execution while the app or computer is off.

## Evidence and product constraints

- `SPEC.md` requires an explicit pre-run permission view, read-only research and draft outputs by default, confirmation for consequential actions, no automatic permission expansion, persistent run history, and exclusion of secrets from logs and exports.
- `SPEC.md` and `BUILD_PLAN.md` require local-first persistence, deterministic local fixtures, observable failures, save/reopen/version behavior, and schedule control. `BUILD_PLAN.md` places schedule controls after one-time execution is stable.
- Electron recommends context isolation and renderer sandboxing. Its current `safeStorage` API uses platform secret stores where available, but its documentation warns that Linux can fall back to a `basic_text` backend; the app must detect and handle that case. Prefer its asynchronous API, as the synchronous methods are deprecated. [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security/) and [Electron `safeStorage`](https://www.electronjs.org/docs/latest/api/safe-storage)
- Tauri capabilities grant or deny plugin/command permissions to windows and webviews. Tauri's CSP guidance recommends a restrictive policy and avoiding remote scripts. Its Stronghold plugin requires an application-supplied password hashing setup; it is a credential-storage component, not a complete permission design. [Tauri capabilities](https://v2.tauri.app/security/capabilities/), [Tauri CSP](https://v2.tauri.app/security/csp/), and [Tauri Stronghold](https://v2.tauri.app/plugin/stronghold/)
- SQLite transactions provide atomic commit behavior across interrupted writes; its Backup API can produce a consistent snapshot while the database is in use. [SQLite atomic commit](https://www.sqlite.org/atomiccommit.html) and [SQLite Backup API](https://www.sqlite.org/backup.html)
- OWASP advises against storing encryption keys beside the secrets they protect. [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
- The Windows Task Scheduler is an operating-system service with time triggers and power-aware conditions. This demonstrates why scheduled execution while the app is closed is a platform integration with explicit lifecycle and power behavior, not merely a UI timer. [Microsoft Task Scheduler overview](https://learn.microsoft.com/en-us/windows/win32/TaskSchd/about-the-task-scheduler)

## Recommendation

### Local persistence and versions

Use an embedded SQLite database through a framework-neutral repository interface. Store system definitions and their version snapshots, run records, build/run events, schedules, permission grants, and artifact metadata in the user's application-data directory. The renderer should not open arbitrary paths or write database files directly. Keep database transactions short and commit a system version and its corresponding event atomically.

Treat an explicit save as a version boundary. A run refers to the immutable system version it executed. Editing a saved system creates a new version; it does not rewrite the system attached to a prior run. Preserve source references and output metadata needed to explain a result. For backups, use SQLite's backup mechanism or a transactionally consistent export rather than copying an open database file.

System exports must be portable and must never contain credential values, local secret-store contents, or authentication tokens. Export only opaque secret references when a definition needs to indicate a credential dependency, and mark those references as unresolved on another machine. Make output and run-history export a separate, user-selected operation because those artifacts can contain personal information.

### Credential boundary

Define an interface such as `SecretStore.get(ref)`, `set(ref, value)`, and `delete(ref)`. Store secrets separately from system JSON, run payloads, event logs, crash reports, and application preferences. Nodes and permissions refer to an opaque credential ID; the UI never asks an LLM to print or transform the credential.

Implement the adapter using the selected desktop framework's OS-backed facilities. In Electron, use asynchronous `safeStorage` operations and refuse to persist a credential when the selected backend is the documented Linux `basic_text` fallback. Explain the limitation and let the user retry after configuring a system keyring. In Tauri, Stronghold is a candidate, but review its password derivation, salt lifecycle, backup/recovery, and access permissions before use. These platform differences mean that “encrypted at rest” must be described by actual backend behavior, not promised generically.

The first vertical slice has no provider credentials, so a stub secret store that rejects writes is sufficient. Never put a fake credential into fixtures that looks like a real key.

### Permissions and approval model

Represent a permission as a versioned grant with at least: stable ID, system ID, optional node ID, tool/capability ID, resource scope, operation (`read`, `draft`, `write`, `submit`, `delete`, or another explicit verb), grant state, granting actor, timestamp, and optional expiration. Keep capability declarations separate from a user's grants. The tool adapter enforces the grant at call time; hiding a button is not enforcement.

Default generated systems to no granted external access. Present requested capabilities before first run, using plain language and specific resources. Read-only source access and draft creation can be granted narrowly. Sending, submitting, spending, deleting, or any other consequential operation remains blocked until an explicit confirmation is recorded. A Relay Council recommendation can explain or block an action; it never substitutes for user consent.

An approval should be a one-run authorization bound to the canonical action payload, system version, node, and run. Any edit that changes the target, content, amount, or other material action detail invalidates that approval. Persist the approval decision and the exact summary shown to the user. A recurring schedule is not blanket consent for a future consequential action; each such run must stop at the approval checkpoint.

Use `permission.required` / `approval.required` events to pause execution before a side effect. Denial or timeout leaves the run inspectable and records the reason. Do not automatically widen scopes to make a failed node succeed.

### Activity history and recovery

Keep a durable, append-only event sequence per build or run, with event ID, aggregate ID, system version, monotonic sequence, timestamp, node ID when applicable, status, safe summary, and structured error code. Store outputs and source references required by the spec, but redact credentials and secret-bearing headers/URLs before persistence. Keep user-facing summaries separate from diagnostic metadata; do not persist raw provider prompts or arbitrary environment variables by default.

On startup, mark a run that was active at shutdown as `interrupted` or `needs_recovery`; do not claim it completed. Preserve completed node outputs. Restart only nodes declared safe to retry, using a run/node/attempt identifier for deduplication. A node that may have caused a side effect without a recorded completion must require review before retry, since local state cannot prove whether a remote service accepted the action. Cancellation is best-effort once a tool call has begun, and the UI should say so.

Deletion should be explicit and scoped: deleting a system should explain whether its version and run history will also be removed. Keep a backup/export path so a failed migration or user mistake can be recovered. Do not silently restore or replay a workflow after an app upgrade.

### Scheduling semantics

Do not present an in-memory timer as a durable background scheduler. For the initial one-time-run slice, scheduling can remain unavailable. When recurrence is added, persist the schedule, time zone, enabled/paused/revoked state, next/last run, and the exact system version or version policy. Require a confirmation before enabling recurrence, as `SPEC.md` requires.

For a first desktop schedule implementation, choose one explicit contract:

1. **App-open scheduling:** runs only while Magtar is running. On launch, report missed occurrences and wait for the user to run or enable a clearly described catch-up rule.
2. **OS-backed scheduling:** register a signed/installed helper or platform task with the operating system, and support pause/revoke, login context, updates, battery behavior, and failure reporting on each supported OS.

Do not silently catch up missed recurring runs. Do not use the app's schedule consent to bypass a per-run approval. If a schedule wakes while the desktop is unavailable, the UI must show that no run occurred and explain the next action. Cross-platform “runs with the app closed” remains open until packaging and helper behavior are proven.

## Threat and mitigation list

| Threat | Mitigation |
| --- | --- |
| Renderer XSS or unsafe imported workflow reaches file, shell, or credential APIs | Keep the renderer sandboxed and isolated; expose only narrow, schema-validated bridge methods. In Tauri, grant only needed capabilities and scopes. Apply a restrictive CSP, bundle scripts locally, reject unexpected navigation, and open external links in the system browser. |
| Prompt injection or malicious source text convinces a node to take an action | Treat model output and retrieved pages as untrusted data. Enforce the allowlisted tool and permission layer outside the model. Require explicit review for consequential calls. |
| Secret appears in a workflow export, activity event, error, or crash report | Keep credentials behind `SecretStore`; serialize only opaque refs; redact before logs; add tests with sentinel secret values to check persistence/export/log paths. |
| Approval is reused after the workflow or action changes | Bind approval to run, system version, node, and a canonical action digest; invalidate on material edits and on each completed run. |
| App crashes during a save or run | Use database transactions; recover active runs as interrupted; preserve prior completed events and outputs; offer safe retry only where idempotency is known. |
| Recurrence executes while the app is closed or replays a missed run unexpectedly | Publish the actual scheduler contract, show missed runs, require schedule confirmation, and do not silently catch up. Use OS scheduling only after platform-specific lifecycle testing. |
| Local machine or OS account is compromised | Minimize retained data, keep the DB in the user app-data directory, rely on OS account protections, use the platform secret store for credentials, and document that local app encryption cannot defend against code running as the same user. |

## Tradeoffs

- SQLite adds a schema and migration responsibility, but gives transactional saves and durable history without a server. Flat files are simpler to inspect but make concurrent run events, migrations, and atomic version updates harder.
- Platform secret stores provide stronger separation than an application key stored alongside data, but behavior differs by OS and Linux environment; credential entry must fail safely when a usable secret store is unavailable.
- OS-backed scheduling can run when the UI is closed, but installation, permissions, updates, sleep/battery behavior, and revocation become platform-specific. App-open scheduling is simpler and honest, but does not satisfy unattended execution.
- An append-only event history improves auditability and recovery, but increases retained sensitive data. Define deletion/retention controls before adding real opportunity-source payloads.

## Verification

Reviewed the full project requirements and the linked primary documentation on 2026-12-07. Checked that the recommendations cover the spec's explicit requirements for permissions, default read-only behavior, credential exclusion, durable history, schedules, pause/revoke, versioning, and recovery. No application code or tests were changed in this research track.

## Risks and open questions

- Which desktop shell is accepted, and what secret-store adapter will be supported on every target OS?
- Does the MVP promise schedules while Magtar is closed? The spec requests schedules but does not define the runtime guarantee; the UX must not imply one before the scheduler can deliver it.
- What retention period and deletion behavior apply to source excerpts, user prompts, and run outputs?
- Which nodes are safe to retry, and how will an adapter declare idempotency or detect an uncertain side effect?
- Should complete local database encryption be required, or are OS account permissions adequate for the first local-only release?

## Recommendation for the next agent

Use these boundaries in the shared contracts: `PermissionGrant`, `Approval`, `SecretRef`, immutable `SystemVersion`, append-only `RunEvent`, and explicit `Schedule` runtime status. For the first slice, keep mock tools read-only, make credential storage unavailable, persist the system and run locally, and show execution as stopped at approval whenever a future action lacks a valid grant.
