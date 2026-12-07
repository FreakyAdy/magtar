# App-open schedule slice

**Status:** Persistence and controls implemented; app run-loop wiring remains an integration step.

## Behavior

- Schedules are created only from a persisted `SystemVersion` whose saved snapshot is ready and has no unresolved permissions.
- Each record is pinned to that exact version; saving a newer version does not change an existing schedule.
- One-time, daily, and selected-weekday recurrence are supported. Times use the stored IANA timezone and preview the next instant.
- Schedules persist in SQLite in Tauri and in a dedicated browser-preview local-storage key. No schedule data is stored in the system/run table or coupled to provider credentials.
- The UI requires acknowledgement that Magtar must be open. `runtimeGuarantee` is always `app-open-only`; there is no operating-system/background scheduling claim.
- `listDue(now)` makes active occurrences available to the app-open run loop. The caller must start the pinned version's run, then call `recordRunStarted` so recurrence advances and one-time schedules complete. A due record does not start itself.
- Pause preserves the next occurrence. Resume skips missed occurrences for a recurring schedule; an overdue one-time schedule becomes due immediately. Cancel confirms and revokes active or paused schedules.

## App integration contract

Create one repository beside the existing system/run repositories, passing the existing `systemRepository` so new schedules are checked against a saved version:

```ts
const scheduleRepository = await createScheduleRepository({
  systems: repositories.systemRepository,
});
```

Mount the panel only after selecting a saved `SystemVersion`:

```tsx
<SchedulePanel systemVersion={activeSystemVersion} repository={scheduleRepository} />
```

The app-level open-session run loop should periodically query `scheduleRepository.listDue()`, load `schedule.systemVersionPolicy.version` with `systemRepository.loadVersion(schedule.systemId, version)`, and send that snapshot through the same run persistence/event path as Run once. After the run record and `run.started` event have been accepted, call `scheduleRepository.recordRunStarted(schedule.id, run.startedAt)`. Keep an in-flight schedule ID set while starting the run so two timer ticks cannot launch the same occurrence. The scheduler must live at the app shell level, not inside the panel, so it continues while the user is in Chat, Build, Activity, or Settings.

This isolated delivery deliberately does not edit `App.tsx`; until that run-loop connection is added, the UI persists schedule intent and exposes due records but does not claim or perform automatic execution.

## Verification

`src/persistence/__tests__/schedules.test.ts` covers persistence/reopen, version pinning, due-time lookup, pause/resume/cancel, one-time completion, local-time recurrence preview, and rejection of unsaved/unready/unresolved/past schedules.

## Risks and open questions

- SQLite persistence uses the existing Tauri SQL plugin and database file, but native packaging/runtime verification is still required.
- A crash after the run is accepted but before `recordRunStarted` could leave an occurrence due and cause a retry on next app open. The app should reconcile due schedules against persisted runs before launching, or later add an idempotency key linking schedule occurrence to run ID.
- Recurrence skips missed daily/weekly intervals and advances from the actual run start time. Product may later want catch-up behavior or a missed-run notification.
- Times in a daylight-saving gap are normalized by the runtime's timezone conversion; ambiguity policy should be reviewed if target users schedule in DST-observing zones.
