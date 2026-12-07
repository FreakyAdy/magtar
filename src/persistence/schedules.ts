import type { Schedule, SystemRepository, SystemVersion } from "../domain/contracts";

const DATABASE_URL = "sqlite:magtar.db";
const BROWSER_KEY = "magtar.schedules.v1";

export type ScheduleCadence = Schedule["cadence"];

export interface CreateScheduleRequest {
  cadence: ScheduleCadence;
  timezone: string;
  /** Required for one-time schedules. Must be a future ISO timestamp. */
  onceAt?: string;
}

export interface ScheduleRepository {
  createForVersion(systemVersion: SystemVersion, request: CreateScheduleRequest): Promise<Schedule>;
  listForSystem(systemId: string): Promise<Schedule[]>;
  /** Returns active occurrences due now. The caller starts each run, then records it. */
  listDue(now?: string): Promise<Schedule[]>;
  pause(scheduleId: string): Promise<Schedule>;
  resume(scheduleId: string, now?: string): Promise<Schedule>;
  cancel(scheduleId: string): Promise<Schedule>;
  /** Call only after the corresponding workflow run has started successfully. */
  recordRunStarted(scheduleId: string, startedAt?: string): Promise<Schedule>;
}

export interface ScheduleStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ScheduleSqlDatabase {
  execute(sql: string, bindValues?: unknown[]): Promise<{ rowsAffected?: number }>;
  select<T extends object>(sql: string, bindValues?: unknown[]): Promise<T[]>;
}

export interface ScheduleRepositoryOptions {
  backend?: "auto" | "sqlite" | "browser";
  storage?: ScheduleStorageLike;
  database?: ScheduleSqlDatabase;
  systems: Pick<SystemRepository, "loadVersion">;
  now?: () => string;
  createId?: () => string;
}

interface ScheduleRow {
  id: string;
  system_id: string;
  system_version: number;
  state: Schedule["state"];
  cadence_json: string;
  timezone: string;
  runtime_guarantee: Schedule["runtimeGuarantee"];
  next_run_at: string | null;
  last_run_at: string | null;
}

interface ScheduleStore {
  readAll(): Promise<Schedule[]>;
  replaceAll(schedules: Schedule[]): Promise<void>;
}

interface BrowserScheduleState {
  schemaVersion: 1;
  schedules: Schedule[];
}

export async function createScheduleRepository(options: ScheduleRepositoryOptions): Promise<ScheduleRepository> {
  const now = options.now ?? (() => new Date().toISOString());
  const id = options.createId ?? (() => globalThis.crypto.randomUUID());
  const useSqlite = options.backend === "sqlite" || (options.backend !== "browser" && await isTauriRuntime());
  let store: ScheduleStore;

  if (useSqlite) {
    let database = options.database;
    if (!database) {
      const { default: Database } = await import("@tauri-apps/plugin-sql");
      database = await Database.load(DATABASE_URL) as unknown as ScheduleSqlDatabase;
    }
    store = new SqliteScheduleStore(database);
    await (store as SqliteScheduleStore).initialize();
  } else {
    store = new BrowserScheduleStore(options.storage ?? getBrowserStorage());
  }

  return new PersistentScheduleRepository(store, options.systems, now, id);
}

export function nextScheduleOccurrence(cadence: Exclude<ScheduleCadence, { kind: "once" }>, timezone: string, after: Date): string {
  assertTimezone(timezone);
  assertTimeOfDay(cadence.timeOfDay);
  if (cadence.kind === "weekly" && (!cadence.weekdays?.length || cadence.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6))) {
    throw new Error("Choose at least one weekday to repeat this schedule.");
  }
  const selectedDays = cadence.kind === "weekly" ? cadence.weekdays ?? [] : [];

  const localNow = zonedDateParts(after, timezone);
  const baseDay = new Date(Date.UTC(localNow.year, localNow.month - 1, localNow.day));
  const [hour, minute] = cadence.timeOfDay.split(":").map(Number);

  for (let offset = 0; offset <= 14; offset += 1) {
    const date = new Date(baseDay.getTime() + offset * 86_400_000);
    const weekday = date.getUTCDay();
    if (cadence.kind === "weekly" && !selectedDays.includes(weekday)) continue;
    const candidate = instantForZonedTime({
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour,
      minute,
      second: 0,
    }, timezone);
    if (candidate.getTime() > after.getTime()) return candidate.toISOString();
  }
  throw new Error("Could not calculate the next schedule occurrence.");
}

class PersistentScheduleRepository implements ScheduleRepository {
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: ScheduleStore,
    private readonly systems: Pick<SystemRepository, "loadVersion">,
    private readonly now: () => string,
    private readonly createId: () => string,
  ) {}

  async createForVersion(systemVersion: SystemVersion, request: CreateScheduleRequest): Promise<Schedule> {
    const saved = await this.systems.loadVersion(systemVersion.systemId, systemVersion.version);
    if (!saved || saved.snapshot.id !== systemVersion.snapshot.id || saved.version !== systemVersion.version) {
      throw new Error("Schedules can only be created for a saved system version.");
    }
    if (saved.snapshot.status !== "ready") throw new Error("Only a saved, ready system can be scheduled.");
    if (saved.snapshot.permissions.some((permission) => permission.state !== "granted")) {
      throw new Error("Resolve the system's required permissions before scheduling it.");
    }

    const timezone = request.timezone.trim();
    assertTimezone(timezone);
    let nextRunAt: string;
    if (request.cadence.kind === "once") {
      if (!request.onceAt || !Number.isFinite(Date.parse(request.onceAt))) throw new Error("Choose a valid date and time for the one-time run.");
      nextRunAt = new Date(request.onceAt).toISOString();
      if (Date.parse(nextRunAt) <= Date.parse(this.now())) throw new Error("Choose a time in the future.");
    } else {
      assertTimeOfDay(request.cadence.timeOfDay);
      if (request.cadence.kind === "weekly" && (!request.cadence.weekdays?.length || request.cadence.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6))) {
        throw new Error("Choose at least one weekday to repeat this schedule.");
      }
      nextRunAt = nextScheduleOccurrence(request.cadence, timezone, new Date(this.now()));
    }

    const schedule: Schedule = {
      id: this.createId(),
      systemId: saved.systemId,
      state: "active",
      cadence: clone(request.cadence),
      timezone,
      runtimeGuarantee: "app-open-only",
      systemVersionPolicy: { kind: "pinned", version: saved.version },
      nextRunAt,
    };
    await this.mutate((schedules) => schedules.push(schedule));
    return clone(schedule);
  }

  async listForSystem(systemId: string): Promise<Schedule[]> {
    return (await this.store.readAll()).filter((schedule) => schedule.systemId === systemId).map(clone);
  }

  async listDue(now = this.now()): Promise<Schedule[]> {
    const timestamp = Date.parse(now);
    if (!Number.isFinite(timestamp)) throw new Error("The current schedule time is invalid.");
    return (await this.store.readAll())
      .filter((schedule) => schedule.state === "active" && schedule.nextRunAt && Date.parse(schedule.nextRunAt) <= timestamp)
      .map(clone);
  }

  async pause(scheduleId: string): Promise<Schedule> {
    return this.update(scheduleId, (schedule) => {
      assertActive(schedule);
      schedule.state = "paused";
    });
  }

  async resume(scheduleId: string, now = this.now()): Promise<Schedule> {
    return this.update(scheduleId, (schedule) => {
      if (schedule.state !== "paused") throw new Error("Only a paused schedule can be resumed.");
      if (schedule.cadence.kind !== "once" && schedule.nextRunAt && Date.parse(schedule.nextRunAt) <= Date.parse(now)) {
        schedule.nextRunAt = nextScheduleOccurrence(schedule.cadence, schedule.timezone, new Date(now));
      }
      schedule.state = "active";
    });
  }

  async cancel(scheduleId: string): Promise<Schedule> {
    return this.update(scheduleId, (schedule) => {
      if (schedule.state !== "active" && schedule.state !== "paused") throw new Error("Only an active or paused schedule can be canceled.");
      schedule.state = "revoked";
    });
  }

  async recordRunStarted(scheduleId: string, startedAt = this.now()): Promise<Schedule> {
    return this.update(scheduleId, (schedule) => {
      assertActive(schedule);
      if (!schedule.nextRunAt || Date.parse(startedAt) < Date.parse(schedule.nextRunAt)) {
        throw new Error("This schedule is not due yet.");
      }
      schedule.lastRunAt = new Date(startedAt).toISOString();
      if (schedule.cadence.kind === "once") {
        schedule.state = "revoked";
        schedule.nextRunAt = undefined;
      } else {
        schedule.nextRunAt = nextScheduleOccurrence(schedule.cadence, schedule.timezone, new Date(startedAt));
      }
    });
  }

  private async update(scheduleId: string, change: (schedule: Schedule) => void): Promise<Schedule> {
    let updated: Schedule | undefined;
    await this.mutate((schedules) => {
      const schedule = schedules.find((item) => item.id === scheduleId);
      if (!schedule) throw new Error("Schedule not found.");
      change(schedule);
      updated = clone(schedule);
    });
    return updated!;
  }

  private mutate(change: (schedules: Schedule[]) => void): Promise<void> {
    const operation = this.mutationQueue.then(async () => {
      const schedules = await this.store.readAll();
      change(schedules);
      await this.store.replaceAll(schedules);
    });
    this.mutationQueue = operation.catch(() => undefined);
    return operation;
  }
}

class BrowserScheduleStore implements ScheduleStore {
  constructor(private readonly storage: ScheduleStorageLike) {}

  async readAll(): Promise<Schedule[]> {
    const raw = this.storage.getItem(BROWSER_KEY);
    if (!raw) return [];
    try {
      const state = JSON.parse(raw) as Partial<BrowserScheduleState>;
      if (state.schemaVersion !== 1 || !Array.isArray(state.schedules)) throw new Error("Unsupported schedule data.");
      return state.schedules.map(parseSchedule);
    } catch (error) {
      throw new Error("Magtar could not read saved schedules; the original data was left untouched.", { cause: error });
    }
  }

  async replaceAll(schedules: Schedule[]): Promise<void> {
    const state: BrowserScheduleState = { schemaVersion: 1, schedules: schedules.map(clone) };
    this.storage.setItem(BROWSER_KEY, JSON.stringify(state));
  }
}

class SqliteScheduleStore implements ScheduleStore {
  private initialized = false;

  constructor(private readonly database: ScheduleSqlDatabase) {}

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.database.execute(`CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY, system_id TEXT NOT NULL, system_version INTEGER NOT NULL,
      state TEXT NOT NULL, cadence_json TEXT NOT NULL, timezone TEXT NOT NULL,
      runtime_guarantee TEXT NOT NULL, next_run_at TEXT, last_run_at TEXT
    )`);
    await this.database.execute("CREATE INDEX IF NOT EXISTS idx_schedules_system ON schedules(system_id, state)");
    this.initialized = true;
  }

  async readAll(): Promise<Schedule[]> {
    const rows = await this.database.select<ScheduleRow>("SELECT * FROM schedules ORDER BY system_id, id");
    return rows.map(scheduleFromRow);
  }

  async replaceAll(schedules: Schedule[]): Promise<void> {
    await this.database.execute("BEGIN TRANSACTION");
    try {
      await this.database.execute("DELETE FROM schedules");
      for (const schedule of schedules) {
        await this.database.execute(
          `INSERT INTO schedules (id, system_id, system_version, state, cadence_json, timezone,
            runtime_guarantee, next_run_at, last_run_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [schedule.id, schedule.systemId, schedule.systemVersionPolicy.kind === "pinned" ? schedule.systemVersionPolicy.version : 1,
            schedule.state, JSON.stringify(schedule.cadence), schedule.timezone, schedule.runtimeGuarantee,
            schedule.nextRunAt ?? null, schedule.lastRunAt ?? null],
        );
      }
      await this.database.execute("COMMIT");
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }
}

function scheduleFromRow(row: ScheduleRow): Schedule {
  return {
    id: row.id,
    systemId: row.system_id,
    state: row.state,
    cadence: JSON.parse(row.cadence_json) as ScheduleCadence,
    timezone: row.timezone,
    runtimeGuarantee: row.runtime_guarantee,
    systemVersionPolicy: { kind: "pinned", version: row.system_version },
    nextRunAt: row.next_run_at ?? undefined,
    lastRunAt: row.last_run_at ?? undefined,
  };
}

function parseSchedule(schedule: Schedule): Schedule {
  if (!schedule || typeof schedule !== "object" || typeof schedule.id !== "string" || typeof schedule.systemId !== "string" ||
    schedule.runtimeGuarantee !== "app-open-only" || schedule.systemVersionPolicy?.kind !== "pinned" ||
    !Number.isInteger(schedule.systemVersionPolicy.version) || !["draft", "active", "paused", "revoked"].includes(schedule.state)) {
    throw new Error("Invalid schedule record.");
  }
  assertTimezone(schedule.timezone);
  if (schedule.nextRunAt && !Number.isFinite(Date.parse(schedule.nextRunAt))) throw new Error("Invalid next run timestamp.");
  if (schedule.lastRunAt && !Number.isFinite(Date.parse(schedule.lastRunAt))) throw new Error("Invalid last run timestamp.");
  return clone(schedule);
}

function assertActive(schedule: Schedule): void {
  if (schedule.state !== "active") throw new Error("Only an active schedule can be changed this way.");
}

function assertTimeOfDay(timeOfDay?: string): asserts timeOfDay is string {
  if (!timeOfDay || !/^([01]\d|2[0-3]):[0-5]\d$/.test(timeOfDay)) throw new Error("Choose a valid time of day.");
}

function assertTimezone(timezone: string): void {
  if (!timezone) throw new Error("Choose a valid timezone.");
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format(new Date(0));
  } catch {
    throw new Error("The selected timezone is not supported.");
  }
}

function zonedDateParts(date: Date, timezone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  return { year: part("year"), month: part("month"), day: part("day") };
}

function zonedDateTimeParts(date: Date, timezone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  return { year: part("year"), month: part("month"), day: part("day"), hour: part("hour"), minute: part("minute"), second: part("second") };
}

function instantForZonedTime(target: ReturnType<typeof zonedDateTimeParts>, timezone: string): Date {
  const targetMs = Date.UTC(target.year, target.month - 1, target.day, target.hour, target.minute, target.second);
  let candidateMs = targetMs;
  for (let index = 0; index < 4; index += 1) {
    const actual = zonedDateTimeParts(new Date(candidateMs), timezone);
    const actualMs = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    const delta = targetMs - actualMs;
    if (delta === 0) break;
    candidateMs += delta;
  }
  return new Date(candidateMs);
}

function getBrowserStorage(): ScheduleStorageLike {
  if (typeof localStorage === "undefined") throw new Error("Browser schedule storage is unavailable.");
  return localStorage;
}

async function isTauriRuntime(): Promise<boolean> {
  try {
    const { isTauri } = await import("@tauri-apps/api/core");
    return isTauri();
  } catch {
    return false;
  }
}

function clone<T>(value: T): T {
  return structuredClone(value);
}
