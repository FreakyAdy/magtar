# Decision 0002: Local persistence and permission boundaries

**Date:** 2026-12-07  
**Status:** Recommended for the MVP; framework adapter pending the desktop-shell decision.

## Context

Magtar must save versioned systems, preserve observable run history, support explicit permission review, and keep secrets out of workflow definitions and logs. The application is local-first, while scheduling behavior after the desktop app closes and cross-platform credential storage are not yet settled.

## Options considered

### Persistence

- **SQLite in the user's application-data directory:** local, transactional, and suitable for structured systems, versions, events, schedules, and metadata.
- **One JSON file per system plus separate event files:** easy to inspect and export, but requires custom atomic updates, indexing, recovery, and migration rules across several files.
- **Cloud database as the primary store:** supports remote/background execution more naturally, but introduces accounts, sync/conflict behavior, network dependency, and a broader privacy boundary before the MVP needs them.

### Credentials

- **Store credentials in system JSON or app database:** simplest wiring, but makes accidental export/logging and key co-location likely.
- **Use a platform-backed secret store behind an adapter:** separates secret values from workflow data, with platform differences and availability checks to handle.

### Scheduling

- **In-process timer:** minimal implementation; stops when the process exits and cannot guarantee runs through sleep or shutdown.
- **OS-backed scheduled helper:** can work outside the foreground UI, but adds platform-specific installation, lifecycle, permission, and revocation work.

## Decision

Adopt a replaceable local persistence interface backed by SQLite for the MVP. Save system versions and run events transactionally, and treat past versions as immutable. Keep credentials outside the database and system exports behind a `SecretStore` adapter backed by the chosen framework's operating-system facilities. If the platform cannot provide an acceptable secret store, fail closed instead of writing plaintext.

Model permissions as narrow capability grants and record one-run approvals against the exact system version and action. Keep consequential actions blocked by default. Use a durable event stream for progress, outputs, source references, and failures, with redaction before storage. Do not promise schedule execution while the app is closed until an OS-backed scheduler has been implemented and verified for each target platform.

## Reasons and tradeoffs

SQLite's transactions make it a better fit than ad hoc file writes for a local event history and immutable versions. Its backup API can provide a consistent snapshot. The app must own schema migration and retention behavior. A platform-backed `SecretStore` reduces accidental exposure but does not make a compromised user account safe; Linux fallback behavior must be detected. App-open scheduling is honest and portable but cannot support unattended runs while the program is stopped.

## Consequences and follow-up

- Define `PermissionGrant`, `Approval`, `SecretRef`, `SystemVersion`, `RunEvent`, and `Schedule` fields in the architecture contracts.
- First slice: no production credentials, no consequential tool adapters, mock read-only execution, local persistence, and explicit interrupted-run status.
- Add secret-store integration only after the desktop shell is decided and platform behavior is verified.
- Add recurrence after run-once stability; choose and document app-open versus OS-backed scheduling guarantees.
- Define retention, export, delete, recovery, and node idempotency policies before adding production data sources.

## Evidence

- [Electron security](https://www.electronjs.org/docs/latest/tutorial/security/) and [Electron `safeStorage`](https://www.electronjs.org/docs/latest/api/safe-storage), reviewed 2026-12-07.
- [Tauri capabilities](https://v2.tauri.app/security/capabilities/), [Tauri CSP](https://v2.tauri.app/security/csp/), and [Tauri Stronghold](https://v2.tauri.app/plugin/stronghold/), reviewed 2026-12-07.
- [SQLite atomic commit](https://www.sqlite.org/atomiccommit.html) and [SQLite Backup API](https://www.sqlite.org/backup.html), reviewed 2026-12-07.
- [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html), reviewed 2026-12-07.
- [Microsoft Task Scheduler overview](https://learn.microsoft.com/en-us/windows/win32/TaskSchd/about-the-task-scheduler), updated 2026-07-17 and reviewed 2026-12-07.
