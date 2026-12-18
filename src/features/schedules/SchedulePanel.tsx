import { useEffect, useId, useMemo, useState } from "react";
import type { Schedule, SystemVersion } from "../../domain/contracts";
import { nextScheduleOccurrence, type ScheduleCadence, type ScheduleRepository } from "../../persistence/schedules";
import "./schedule-panel.css";

export interface SchedulePanelProps {
  systemVersion: SystemVersion;
  repository: ScheduleRepository;
  onChanged?(schedule?: Schedule): void;
}

const WEEKDAYS = [
  { value: 1, label: "Mon" }, { value: 2, label: "Tue" }, { value: 3, label: "Wed" },
  { value: 4, label: "Thu" }, { value: 5, label: "Fri" }, { value: 6, label: "Sat" }, { value: 0, label: "Sun" },
];

export function SchedulePanel({ systemVersion, repository, onChanged }: SchedulePanelProps) {
  const headingId = useId();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [cadenceKind, setCadenceKind] = useState<ScheduleCadence["kind"]>("once");
  const [timeOfDay, setTimeOfDay] = useState("09:00");
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [onceAt, setOnceAt] = useState(defaultOnceValue);
  const [understandsBoundary, setUnderstandsBoundary] = useState(false);
  const [pendingCancelId, setPendingCancelId] = useState("");
  const [busyId, setBusyId] = useState("");
  const [busyCreate, setBusyCreate] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const cadence: ScheduleCadence = cadenceKind === "once"
    ? { kind: "once" }
    : cadenceKind === "daily"
      ? { kind: "daily", timeOfDay }
      : { kind: "weekly", timeOfDay, weekdays: [...weekdays].sort((a, b) => a - b) };

  const preview = useMemo(() => {
    try {
      if (cadence.kind === "once") {
        const timestamp = new Date(onceAt).toISOString();
        return { timestamp, error: "" };
      }
      return { timestamp: nextScheduleOccurrence(cadence, timezone, new Date()), error: "" };
    } catch (reason) {
      return { timestamp: "", error: reason instanceof Error ? reason.message : "Set a valid schedule time." };
    }
  // cadence is rebuilt from form state; comparing its fields individually avoids an unstable memo key.
  }, [cadenceKind, timeOfDay, weekdays.join(","), onceAt, timezone]);

  useEffect(() => {
    let cancelled = false;
    setError("");
    setNotice("");
    setPendingCancelId("");
    setUnderstandsBoundary(false);
    void repository.listForSystem(systemVersion.systemId).then((items) => {
      if (!cancelled) setSchedules(items);
    }).catch((reason: unknown) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load schedules.");
    });
    return () => { cancelled = true; };
  }, [repository, systemVersion.systemId]);

  const refresh = async (changed?: Schedule) => {
    setSchedules(await repository.listForSystem(systemVersion.systemId));
    setNotice(changed ? "Schedule updated." : "Schedule saved.");
    setError("");
    onChanged?.(changed);
  };

  const create = async () => {
    setBusyCreate(true);
    setError("");
    setNotice("");
    try {
      const schedule = await repository.createForVersion(systemVersion, {
        cadence,
        timezone,
        ...(cadenceKind === "once" ? { onceAt: new Date(onceAt).toISOString() } : {}),
      });
      await refresh(schedule);
      setUnderstandsBoundary(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The schedule could not be saved.");
    } finally {
      setBusyCreate(false);
    }
  };

  const runControl = async (schedule: Schedule, action: "pause" | "resume" | "cancel") => {
    setBusyId(schedule.id);
    setError("");
    setNotice("");
    try {
      const updated = action === "pause" ? await repository.pause(schedule.id)
        : action === "resume" ? await repository.resume(schedule.id)
          : await repository.cancel(schedule.id);
      setPendingCancelId("");
      await refresh(updated);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The schedule could not be updated.");
    } finally {
      setBusyId("");
    }
  };

  const toggleWeekday = (day: number) => {
    setWeekdays((current) => current.includes(day) ? current.filter((value) => value !== day) : [...current, day]);
  };

  const systemReady = systemVersion.snapshot.status === "ready" && systemVersion.snapshot.permissions.every((permission) => permission.state === "granted");

  return (
    <section className="schedule-panel" aria-labelledby={headingId}>
      <header className="schedule-panel__header">
        <div>
          <p className="schedule-panel__eyebrow">SAVED SYSTEM · V{systemVersion.version}</p>
          <h2 id={headingId}>Schedule {systemVersion.snapshot.name}</h2>
        </div>
        <span className="schedule-panel__runtime">APP OPEN ONLY</span>
      </header>

      <p className="schedule-panel__boundary">Scheduled runs can start only while Magtar is open. Runs never start while the app is closed; due schedules wait until the app is open and connected to its run action.</p>

      <div className="schedule-panel__create">
        <div className="schedule-panel__fields">
          <label>
            <span>Repeat</span>
            <select value={cadenceKind} onChange={(event) => setCadenceKind(event.target.value as ScheduleCadence["kind"])}>
              <option value="once">Once</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </label>
          {cadenceKind === "once" ? (
            <label>
              <span>Date and time</span>
              <input type="datetime-local" value={onceAt} onChange={(event) => setOnceAt(event.target.value)} />
            </label>
          ) : (
            <label>
              <span>Time · {timezone}</span>
              <input type="time" value={timeOfDay} onChange={(event) => setTimeOfDay(event.target.value)} />
            </label>
          )}
        </div>

        {cadenceKind === "weekly" && (
          <fieldset className="schedule-panel__weekdays">
            <legend>Days</legend>
            {WEEKDAYS.map((day) => (
              <label key={day.value}>
                <input type="checkbox" checked={weekdays.includes(day.value)} onChange={() => toggleWeekday(day.value)} />
                <span>{day.label}</span>
              </label>
            ))}
          </fieldset>
        )}

        <p className="schedule-panel__preview" aria-live="polite">
          <span>Next run</span>
          {preview.error ? <strong>{preview.error}</strong> : <strong>{formatDate(preview.timestamp, timezone)}</strong>}
        </p>

        <label className="schedule-panel__acknowledge">
          <input type="checkbox" checked={understandsBoundary} onChange={(event) => setUnderstandsBoundary(event.target.checked)} />
          <span>I understand Magtar must be open for this run.</span>
        </label>

        <button className="schedule-panel__primary" type="button" onClick={() => void create()} disabled={!systemReady || !understandsBoundary || busyCreate || Boolean(preview.error)}>
          {busyCreate ? "Saving…" : cadenceKind === "once" ? "Schedule run" : `Enable ${cadenceKind} schedule`}
        </button>
        {!systemReady && <p className="schedule-panel__muted">Save a ready system and resolve its permissions before scheduling.</p>}
      </div>

      {error && <p className="schedule-panel__message is-error" role="alert">{error}</p>}
      {notice && <p className="schedule-panel__message" role="status">{notice}</p>}

      <div className="schedule-panel__list" aria-label="Saved schedules">
        {schedules.length === 0 ? (
          <p className="schedule-panel__empty">No schedules for this system yet.</p>
        ) : schedules.map((schedule) => {
          const completedOnce = schedule.cadence.kind === "once" && schedule.state === "revoked" && Boolean(schedule.lastRunAt);
          const status = completedOnce ? "Completed" : schedule.state === "revoked" ? "Canceled" : titleCase(schedule.state);
          return (
            <article className="schedule-panel__item" key={schedule.id}>
              <div className="schedule-panel__item-main">
                <div className="schedule-panel__item-title">
                  <strong>{describeCadence(schedule.cadence)}</strong>
                  <span className={`schedule-panel__status is-${completedOnce ? "complete" : schedule.state}`}>{status}</span>
                </div>
                <p>Version {schedule.systemVersionPolicy.kind === "pinned" ? schedule.systemVersionPolicy.version : "latest"} · {schedule.timezone}</p>
                <p>{schedule.nextRunAt ? `Next ${formatDate(schedule.nextRunAt, schedule.timezone)}` : "No future run"}{schedule.lastRunAt ? ` · Last ${formatDate(schedule.lastRunAt, schedule.timezone)}` : ""}</p>
              </div>
              <div className="schedule-panel__controls">
                {schedule.state === "active" && <button type="button" onClick={() => void runControl(schedule, "pause")} disabled={busyId === schedule.id}>Pause</button>}
                {schedule.state === "paused" && <button type="button" onClick={() => void runControl(schedule, "resume")} disabled={busyId === schedule.id}>Resume</button>}
                {(schedule.state === "active" || schedule.state === "paused") && (pendingCancelId === schedule.id ? (
                  <>
                    <button
                      type="button"
                      className="is-danger"
                      onClick={() => void runControl(schedule, "cancel")}
                      disabled={busyId === schedule.id}
                    >
                      Confirm cancel
                    </button>
                    <button type="button" onClick={() => setPendingCancelId("")}>Keep</button>
                  </>
                ) : <button type="button" onClick={() => setPendingCancelId(schedule.id)}>Cancel</button>)}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function defaultOnceValue(): string {
  const date = new Date(Date.now() + 60 * 60_000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function formatDate(value: string, timezone: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(value));
}

function describeCadence(cadence: ScheduleCadence): string {
  if (cadence.kind === "once") return "One-time run";
  if (cadence.kind === "daily") return `Daily at ${cadence.timeOfDay}`;
  const names = cadence.weekdays?.map((day) => WEEKDAYS.find((item) => item.value === day)?.label).filter(Boolean).join(", ");
  return `Weekly · ${names || "no days selected"} at ${cadence.timeOfDay}`;
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
