import type {
  Artifact,
  EntityId,
  Run,
  RunAggregate,
  RunEvent,
  RunRepository,
  SecretRef,
  SecretStore,
  System,
  SystemRepository,
  SystemVersion,
} from "../domain/contracts";
import { createEntityId } from "../domain/ids";

const DATABASE_URL = "sqlite:magtar.db";
const LOCAL_STORAGE_KEY = "magtar.local.v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ManagedSystemRepository extends SystemRepository {
  renameSystem(systemId: EntityId, name: string): Promise<System | undefined>;
  deleteSystem(systemId: EntityId): Promise<void>;
}

interface RepositoryStore extends ManagedSystemRepository, RunRepository {}

export interface Repositories {
  systemRepository: ManagedSystemRepository;
  runRepository: RunRepository;
  secretStore: SecretStore;
  backend: "sqlite" | "browser-preview";
}

export interface RepositoryOptions {
  backend?: "auto" | "sqlite" | "browser";
  storage?: StorageLike;
  now?: () => string;
}

interface SqlDatabase {
  execute(sql: string, bindValues?: unknown[]): Promise<{ rowsAffected?: number }>;
  select<T extends object>(sql: string, bindValues?: unknown[]): Promise<T[]>;
}

interface StoredSystem {
  current: System;
  versions: SystemVersion[];
}

interface StoredRun {
  run: Run;
  systemVersion: SystemVersion;
  events: RunEvent[];
  artifacts: Artifact[];
}

interface BrowserState {
  systems: Record<EntityId, StoredSystem>;
  runs: Record<EntityId, StoredRun>;
}

const EMPTY_STATE: BrowserState = { systems: {}, runs: {} };

export async function createRepositories(options: RepositoryOptions = {}): Promise<Repositories> {
  const now = options.now ?? (() => new Date().toISOString());
  const shouldUseSqlite = options.backend === "sqlite" ||
    (options.backend !== "browser" && await isTauriRuntime());

  if (shouldUseSqlite) {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    const database = await Database.load(DATABASE_URL) as unknown as SqlDatabase;
    const store = new SqliteRepositoryStore(database, now);
    await store.initialize();
    await store.recoverInFlightRuns();
    return { ...splitStore(store), secretStore: unavailableSecretStore, backend: "sqlite" };
  }

  const storage = options.storage ?? getBrowserStorage();
  const store = new BrowserRepositoryStore(storage, now);
  await store.recoverInFlightRuns();
  return { ...splitStore(store), secretStore: unavailableSecretStore, backend: "browser-preview" };
}

async function isTauriRuntime(): Promise<boolean> {
  try {
    const { isTauri } = await import("@tauri-apps/api/core");
    return isTauri();
  } catch {
    return false;
  }
}

function getBrowserStorage(): StorageLike {
  if (typeof localStorage === "undefined") {
    throw new Error("Browser preview storage is unavailable in this environment.");
  }
  return localStorage;
}

function splitStore(store: RepositoryStore): Pick<Repositories, "systemRepository" | "runRepository"> {
  return { systemRepository: store, runRepository: store };
}

const unavailableSecretStore: SecretStore = {
  async get() {
    return undefined;
  },
  async set(_ref: SecretRef, _value: string) {
    throw new Error("Credential storage is disabled in the mock-only build.");
  },
  async delete() {
    // There are no credentials in this build.
  },
};

class BrowserRepositoryStore implements RepositoryStore {
  constructor(private readonly storage: StorageLike, private readonly now: () => string) {}

  async listSystems(): Promise<System[]> {
    return Object.values(this.readState().systems)
      .map(({ current }) => clone(current))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getSystem(systemId: EntityId): Promise<System | undefined> {
    const system = this.readState().systems[systemId]?.current;
    return system ? clone(system) : undefined;
  }

  async saveSystem(system: System): Promise<SystemVersion> {
    const state = this.readState();
    const current = state.systems[system.id];
    const version = current ? current.current.version + 1 : 1;
    const savedAt = this.now();
    const snapshot = clone({ ...system, version, updatedAt: savedAt });
    const systemVersion: SystemVersion = { systemId: system.id, version, savedAt, snapshot };
    const versions = current ? [...current.versions, systemVersion] : [systemVersion];
    state.systems[system.id] = { current: snapshot, versions };
    this.writeState(state);
    return clone(systemVersion);
  }

  async listVersions(systemId: EntityId): Promise<SystemVersion[]> {
    return clone(this.readState().systems[systemId]?.versions ?? []);
  }

  async loadVersion(systemId: EntityId, version: number): Promise<SystemVersion | undefined> {
    const item = this.readState().systems[systemId]?.versions.find((entry) => entry.version === version);
    return item ? clone(item) : undefined;
  }

  async renameSystem(systemId: EntityId, name: string): Promise<System | undefined> {
    const trimmed = normalizeSystemName(name);
    const state = this.readState();
    const stored = state.systems[systemId];
    if (!stored) return undefined;
    const updated = clone({ ...stored.current, name: trimmed, updatedAt: this.now() });
    stored.current = updated;
    this.writeState(state);
    return clone(updated);
  }

  async deleteSystem(systemId: EntityId): Promise<void> {
    const state = this.readState();
    let changed = Boolean(state.systems[systemId]);
    delete state.systems[systemId];
    for (const [runId, stored] of Object.entries(state.runs)) {
      if (stored.run.systemId === systemId) {
        delete state.runs[runId];
        changed = true;
      }
    }
    if (changed) this.writeState(state);
  }

  async saveRun(run: Run, systemVersion: SystemVersion): Promise<void> {
    assertRunVersion(run, systemVersion);
    const state = this.readState();
    const existing = state.runs[run.id];
    if (existing && (existing.run.systemId !== run.systemId || existing.run.systemVersion !== run.systemVersion)) {
      throw new Error("A run cannot be reassigned to another system version.");
    }
    state.runs[run.id] = {
      run: clone(run),
      systemVersion: existing?.systemVersion ?? clone(systemVersion),
      events: existing?.events ?? [],
      artifacts: existing?.artifacts ?? [],
    };
    this.writeState(state);
  }

  async appendRunEvent(event: RunEvent): Promise<void> {
    return this.appendRunEmission(event);
  }

  async appendRunEmission(event: RunEvent, artifact?: Artifact): Promise<void> {
    if (artifact && artifact.runId !== event.aggregateId) throw new Error("A run artifact must belong to the event's run.");
    const state = this.readState();
    const stored = state.runs[event.aggregateId];
    if (!stored) throw new Error("Save the run before appending activity.");
    appendOrderedEvent(stored.events, event);
    stored.run = applyRunEventMetadata(stored.run, event);
    if (artifact && !stored.artifacts.some((existing) => existing.id === artifact.id)) {
      stored.artifacts.push(clone(redactSensitive(artifact)));
    }
    this.writeState(state);
  }

  async saveArtifacts(artifacts: Artifact[]): Promise<void> {
    if (artifacts.length === 0) return;
    const state = this.readState();
    for (const artifact of artifacts) {
      const stored = state.runs[artifact.runId];
      if (!stored) throw new Error("Save the run before storing its artifacts.");
      if (!stored.artifacts.some((existing) => existing.id === artifact.id)) {
        stored.artifacts.push(clone(redactSensitive(artifact)));
      }
    }
    this.writeState(state);
  }

  async listRuns(systemId: EntityId): Promise<Run[]> {
    return Object.values(this.readState().runs)
      .map(({ run }) => run)
      .filter((run) => run.systemId === systemId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .map(clone);
  }

  async recoverInFlightRuns(): Promise<void> {
    const state = this.readState();
    let recovered = false;
    const cutoff = Date.parse(this.now()) - 120_000;
    for (const stored of Object.values(state.runs)) {
      if (!["queued", "running", "waiting"].includes(stored.run.status)) continue;
      if (Date.parse(stored.run.startedAt) > cutoff) continue;
      const occurredAt = this.now();
      const event: RunEvent = {
        eventId: createEntityId("event"),
        aggregateId: stored.run.id,
        sequence: stored.run.lastSequence + 1,
        occurredAt,
        type: "run.interrupted",
        payload: {
          reason: "Magtar restarted before this run finished. Earlier outputs are preserved.",
          artifactIds: stored.artifacts.map((artifact) => artifact.id),
        },
      };
      appendOrderedEvent(stored.events, event);
      stored.run = applyRunEventMetadata(stored.run, event);
      recovered = true;
    }
    if (recovered) this.writeState(state);
  }

  async loadRun(runId: EntityId): Promise<RunAggregate | undefined> {
    const stored = this.readState().runs[runId];
    if (!stored) return undefined;
    return {
      run: clone(stored.run),
      system: clone(stored.systemVersion.snapshot),
      events: clone(stored.events),
      artifacts: clone(stored.artifacts),
    };
  }

  private readState(): BrowserState {
    const raw = this.storage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return clone(EMPTY_STATE);
    try {
      const parsed = JSON.parse(raw) as Partial<BrowserState>;
      if (!parsed || typeof parsed !== "object" || !parsed.systems || !parsed.runs) {
        throw new Error("The saved workspace data has an unsupported shape.");
      }
      return { systems: parsed.systems, runs: parsed.runs };
    } catch (error) {
      throw new Error("Magtar could not read the saved browser workspace; the original data was left untouched.", { cause: error });
    }
  }

  private writeState(state: BrowserState): void {
    this.storage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(redactSensitive(state)));
  }
}

interface SystemRow {
  id: string;
  current_version: number;
  current_json: string;
}

interface VersionRow {
  system_id: string;
  version: number;
  saved_at: string;
  snapshot_json: string;
}

interface RunRow {
  id: string;
  system_id: string;
  system_version: number;
  status: Run["status"];
  started_at: string;
  completed_at: string | null;
  last_sequence: number;
  artifact_ids_json: string;
}

interface EventRow {
  event_id: string;
  run_id: string;
  sequence: number;
  occurred_at: string;
  type: RunEvent["type"];
  payload_json: string;
}

interface ArtifactRow {
  id: string;
  run_id: string;
  node_id: string | null;
  kind: Artifact["kind"];
  title: string;
  summary: string;
  content_json: string;
  sources_json: string;
  created_at: string;
}

class SqliteRepositoryStore implements RepositoryStore {
  private initialized = false;

  constructor(private readonly database: SqlDatabase, private readonly now: () => string) {}

  async initialize(): Promise<void> {
    if (this.initialized) return;
    const statements = [
      `CREATE TABLE IF NOT EXISTS systems (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL,
        current_version INTEGER NOT NULL, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL, current_json TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS system_versions (
        system_id TEXT NOT NULL, version INTEGER NOT NULL, saved_at TEXT NOT NULL,
        snapshot_json TEXT NOT NULL, PRIMARY KEY(system_id, version)
      )`,
      `CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, system_id TEXT NOT NULL, system_version INTEGER NOT NULL,
        status TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT,
        last_sequence INTEGER NOT NULL, artifact_ids_json TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS run_events (
        event_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, sequence INTEGER NOT NULL,
        occurred_at TEXT NOT NULL, type TEXT NOT NULL, payload_json TEXT NOT NULL,
        UNIQUE(run_id, sequence)
      )`,
      `CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL, node_id TEXT, kind TEXT NOT NULL,
        title TEXT NOT NULL, summary TEXT NOT NULL, content_json TEXT NOT NULL,
        sources_json TEXT NOT NULL, created_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS idx_systems_updated ON systems(updated_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_runs_system_started ON runs(system_id, started_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_run_events_sequence ON run_events(run_id, sequence)",
      "CREATE INDEX IF NOT EXISTS idx_artifacts_run ON artifacts(run_id, created_at)",
    ];
    await this.database.execute("BEGIN TRANSACTION");
    try {
      for (const statement of statements) await this.database.execute(statement);
      await this.database.execute("COMMIT");
      this.initialized = true;
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async listSystems(): Promise<System[]> {
    const rows = await this.database.select<SystemRow>("SELECT id, current_version, current_json FROM systems ORDER BY updated_at DESC");
    return rows.map((row) => parseJson<System>(row.current_json));
  }

  async getSystem(systemId: EntityId): Promise<System | undefined> {
    const rows = await this.database.select<SystemRow>("SELECT id, current_version, current_json FROM systems WHERE id = $1 LIMIT 1", [systemId]);
    return rows[0] ? parseJson<System>(rows[0].current_json) : undefined;
  }

  async saveSystem(system: System): Promise<SystemVersion> {
    await this.database.execute("BEGIN TRANSACTION");
    try {
      const existing = await this.database.select<{ current_version: number }>(
        "SELECT current_version FROM systems WHERE id = $1 LIMIT 1",
        [system.id],
      );
      const version = existing[0] ? existing[0].current_version + 1 : 1;
      const savedAt = this.now();
      const snapshot = clone({ ...system, version, updatedAt: savedAt });
      const systemVersion: SystemVersion = { systemId: system.id, version, savedAt, snapshot };
      const safeSystem = JSON.stringify(redactSensitive(snapshot));
      await this.database.execute(
        `INSERT INTO systems (id, name, status, current_version, created_at, updated_at, current_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = excluded.status,
           current_version = excluded.current_version, updated_at = excluded.updated_at,
           current_json = excluded.current_json`,
        [snapshot.id, snapshot.name, snapshot.status, version, snapshot.createdAt, savedAt, safeSystem],
      );
      await this.database.execute(
        "INSERT INTO system_versions (system_id, version, saved_at, snapshot_json) VALUES ($1, $2, $3, $4)",
        [system.id, version, savedAt, safeSystem],
      );
      await this.database.execute("COMMIT");
      return clone(systemVersion);
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async listVersions(systemId: EntityId): Promise<SystemVersion[]> {
    const rows = await this.database.select<VersionRow>(
      "SELECT system_id, version, saved_at, snapshot_json FROM system_versions WHERE system_id = $1 ORDER BY version ASC",
      [systemId],
    );
    return rows.map(versionFromRow);
  }

  async loadVersion(systemId: EntityId, version: number): Promise<SystemVersion | undefined> {
    const rows = await this.database.select<VersionRow>(
      "SELECT system_id, version, saved_at, snapshot_json FROM system_versions WHERE system_id = $1 AND version = $2 LIMIT 1",
      [systemId, version],
    );
    return rows[0] ? versionFromRow(rows[0]) : undefined;
  }

  async renameSystem(systemId: EntityId, name: string): Promise<System | undefined> {
    const trimmed = normalizeSystemName(name);
    await this.database.execute("BEGIN TRANSACTION");
    try {
      const rows = await this.database.select<SystemRow>(
        "SELECT id, current_version, current_json FROM systems WHERE id = $1 LIMIT 1",
        [systemId],
      );
      if (!rows[0]) {
        await this.database.execute("COMMIT");
        return undefined;
      }
      const current = parseJson<System>(rows[0].current_json);
      const updatedAt = this.now();
      const updated = clone({ ...current, name: trimmed, updatedAt });
      const safeSystem = JSON.stringify(redactSensitive(updated));
      await this.database.execute(
        "UPDATE systems SET name = $1, updated_at = $2, current_json = $3 WHERE id = $4",
        [trimmed, updatedAt, safeSystem, systemId],
      );
      await this.database.execute("COMMIT");
      return clone(updated);
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async deleteSystem(systemId: EntityId): Promise<void> {
    await this.database.execute("BEGIN TRANSACTION");
    try {
      await this.database.execute(
        "DELETE FROM artifacts WHERE run_id IN (SELECT id FROM runs WHERE system_id = $1)",
        [systemId],
      );
      await this.database.execute(
        "DELETE FROM run_events WHERE run_id IN (SELECT id FROM runs WHERE system_id = $1)",
        [systemId],
      );
      await this.database.execute("DELETE FROM runs WHERE system_id = $1", [systemId]);
      await this.database.execute("DELETE FROM system_versions WHERE system_id = $1", [systemId]);
      await this.database.execute("DELETE FROM systems WHERE id = $1", [systemId]);
      await this.database.execute("COMMIT");
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async saveRun(run: Run, systemVersion: SystemVersion): Promise<void> {
    assertRunVersion(run, systemVersion);
    const existing = await this.database.select<{ system_id: string; system_version: number }>(
      "SELECT system_id, system_version FROM runs WHERE id = $1 LIMIT 1",
      [run.id],
    );
    if (existing[0] && (existing[0].system_id !== run.systemId || existing[0].system_version !== run.systemVersion)) {
      throw new Error("A run cannot be reassigned to another system version.");
    }
    await this.database.execute("BEGIN TRANSACTION");
    try {
      await this.database.execute(
        "INSERT OR IGNORE INTO system_versions (system_id, version, saved_at, snapshot_json) VALUES ($1, $2, $3, $4)",
        [systemVersion.systemId, systemVersion.version, systemVersion.savedAt, JSON.stringify(redactSensitive(systemVersion.snapshot))],
      );
      await this.database.execute(
        `INSERT INTO runs (id, system_id, system_version, status, started_at, completed_at, last_sequence, artifact_ids_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, completed_at = excluded.completed_at,
           last_sequence = excluded.last_sequence, artifact_ids_json = excluded.artifact_ids_json`,
        [run.id, run.systemId, run.systemVersion, run.status, run.startedAt, run.completedAt ?? null, run.lastSequence, JSON.stringify(run.artifactIds)],
      );
      await this.database.execute("COMMIT");
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async appendRunEvent(event: RunEvent): Promise<void> {
    return this.appendRunEmission(event);
  }

  async appendRunEmission(event: RunEvent, artifact?: Artifact): Promise<void> {
    if (artifact && artifact.runId !== event.aggregateId) throw new Error("A run artifact must belong to the event's run.");
    await this.database.execute("BEGIN TRANSACTION");
    try {
      const runs = await this.database.select<{ id: string }>("SELECT id FROM runs WHERE id = $1 LIMIT 1", [event.aggregateId]);
      if (!runs[0]) throw new Error("Save the run before appending activity.");
      const safeEvent = redactSensitive(event);
      const existing = await this.database.select<EventRow>("SELECT * FROM run_events WHERE event_id = $1 LIMIT 1", [event.eventId]);
      if (existing[0]) {
        const prior = eventFromRow(existing[0]);
        if (JSON.stringify(prior) !== JSON.stringify(safeEvent)) throw new Error("An event ID was reused with different content.");
        if (artifact) await this.insertArtifact(artifact);
        await this.database.execute("COMMIT");
        return;
      }
      const latest = await this.database.select<{ sequence: number | null }>(
        "SELECT MAX(sequence) AS sequence FROM run_events WHERE run_id = $1",
        [event.aggregateId],
      );
      const expected = (latest[0]?.sequence ?? 0) + 1;
      if (!existing[0]) {
        if (event.sequence !== expected) throw new Error(`Expected run event ${expected}, received ${event.sequence}.`);
        await this.database.execute(
          "INSERT INTO run_events (event_id, run_id, sequence, occurred_at, type, payload_json) VALUES ($1, $2, $3, $4, $5, $6)",
          [event.eventId, event.aggregateId, event.sequence, event.occurredAt, event.type, JSON.stringify(safeEvent.payload)],
        );
        const metadata = runEventMetadata(event);
        await this.database.execute(
          "UPDATE runs SET last_sequence = $1, status = $2, completed_at = COALESCE($3, completed_at), artifact_ids_json = COALESCE($4, artifact_ids_json) WHERE id = $5",
          [event.sequence, metadata.status, metadata.completedAt ?? null, metadata.artifactIds ? JSON.stringify(metadata.artifactIds) : null, event.aggregateId],
        );
      }
      if (artifact) await this.insertArtifact(artifact);
      await this.database.execute("COMMIT");
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async saveArtifacts(artifacts: Artifact[]): Promise<void> {
    if (artifacts.length === 0) return;
    await this.database.execute("BEGIN TRANSACTION");
    try {
      for (const artifact of artifacts) {
        const safeArtifact = redactSensitive(artifact);
        await this.database.execute(
          `INSERT OR IGNORE INTO artifacts
           (id, run_id, node_id, kind, title, summary, content_json, sources_json, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [safeArtifact.id, safeArtifact.runId, safeArtifact.nodeId ?? null, safeArtifact.kind, safeArtifact.title,
            safeArtifact.summary, JSON.stringify(safeArtifact.content), JSON.stringify(safeArtifact.sources), safeArtifact.createdAt],
        );
      }
      await this.database.execute("COMMIT");
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async recoverInFlightRuns(): Promise<void> {
    const cutoff = new Date(Date.parse(this.now()) - 120_000).toISOString();
    const rows = await this.database.select<RunRow>(
      "SELECT * FROM runs WHERE status IN ('queued', 'running', 'waiting') AND started_at <= $1",
      [cutoff],
    );
    if (!rows.length) return;
    await this.database.execute("BEGIN TRANSACTION");
    try {
      for (const row of rows) {
        const run = runFromRow(row);
        const artifacts = await this.database.select<{ id: string }>("SELECT id FROM artifacts WHERE run_id = $1", [run.id]);
        const event: RunEvent = {
          eventId: createEntityId("event"),
          aggregateId: run.id,
          sequence: run.lastSequence + 1,
          occurredAt: this.now(),
          type: "run.interrupted",
          payload: {
            reason: "Magtar restarted before this run finished. Earlier outputs are preserved.",
            artifactIds: artifacts.map((artifact) => artifact.id),
          },
        };
        await this.database.execute(
          "INSERT INTO run_events (event_id, run_id, sequence, occurred_at, type, payload_json) VALUES ($1, $2, $3, $4, $5, $6)",
          [event.eventId, run.id, event.sequence, event.occurredAt, event.type, JSON.stringify(event.payload)],
        );
        await this.database.execute(
          "UPDATE runs SET status = 'interrupted', completed_at = $1, last_sequence = $2 WHERE id = $3",
          [event.occurredAt, event.sequence, run.id],
        );
      }
      await this.database.execute("COMMIT");
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async listRuns(systemId: EntityId): Promise<Run[]> {
    const rows = await this.database.select<RunRow>(
      "SELECT * FROM runs WHERE system_id = $1 ORDER BY started_at DESC",
      [systemId],
    );
    return rows.map(runFromRow);
  }

  async loadRun(runId: EntityId): Promise<RunAggregate | undefined> {
    const runRows = await this.database.select<RunRow>("SELECT * FROM runs WHERE id = $1 LIMIT 1", [runId]);
    const row = runRows[0];
    if (!row) return undefined;
    const run = runFromRow(row);
    const [systemVersion, eventRows, artifactRows] = await Promise.all([
      this.loadVersion(run.systemId, run.systemVersion),
      this.database.select<EventRow>("SELECT * FROM run_events WHERE run_id = $1 ORDER BY sequence ASC", [runId]),
      this.database.select<ArtifactRow>("SELECT * FROM artifacts WHERE run_id = $1 ORDER BY created_at ASC", [runId]),
    ]);
    if (!systemVersion) throw new Error("The saved system version for this run is missing.");
    return {
      run,
      system: systemVersion.snapshot,
      events: eventRows.map(eventFromRow),
      artifacts: artifactRows.map(artifactFromRow),
    };
  }

  private async insertArtifact(artifact: Artifact): Promise<void> {
    const safeArtifact = redactSensitive(artifact);
    await this.database.execute(
      `INSERT OR IGNORE INTO artifacts
       (id, run_id, node_id, kind, title, summary, content_json, sources_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [safeArtifact.id, safeArtifact.runId, safeArtifact.nodeId ?? null, safeArtifact.kind, safeArtifact.title,
        safeArtifact.summary, JSON.stringify(safeArtifact.content), JSON.stringify(safeArtifact.sources), safeArtifact.createdAt],
    );
  }
}

function normalizeSystemName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("System name cannot be empty.");
  return trimmed;
}

function assertRunVersion(run: Run, systemVersion: SystemVersion): void {
  if (run.systemId !== systemVersion.systemId || run.systemVersion !== systemVersion.version) {
    throw new Error("The run must reference the matching immutable system version.");
  }
}

function appendOrderedEvent(events: RunEvent[], event: RunEvent): void {
  const safeEvent = redactSensitive(event);
  const existing = events.find((candidate) => candidate.eventId === event.eventId);
  if (existing) {
    if (JSON.stringify(existing) !== JSON.stringify(safeEvent)) throw new Error("An event ID was reused with different content.");
    return;
  }
  const expected = (events.at(-1)?.sequence ?? 0) + 1;
  if (event.sequence !== expected) throw new Error(`Expected run event ${expected}, received ${event.sequence}.`);
  events.push(clone(safeEvent));
}

function applyRunEventMetadata(run: Run | undefined, event: RunEvent): Run {
  const metadata = runEventMetadata(event);
  if (!run) {
    return {
      id: event.aggregateId,
      systemId: "",
      systemVersion: 1,
      status: metadata.status,
      startedAt: event.occurredAt,
      completedAt: metadata.completedAt,
      lastSequence: event.sequence,
      artifactIds: metadata.artifactIds ?? [],
    };
  }
  return {
    ...run,
    status: metadata.status,
    completedAt: metadata.completedAt ?? run.completedAt,
    lastSequence: event.sequence,
    artifactIds: metadata.artifactIds ?? run.artifactIds,
  };
}

function runEventMetadata(event: RunEvent): { status: Run["status"]; completedAt?: string; artifactIds?: EntityId[] } {
  const status: Run["status"] = event.type === "run.completed" ? "completed"
    : event.type === "run.failed" ? "failed"
      : event.type === "run.cancelled" ? "cancelled"
        : event.type === "run.interrupted" ? "interrupted"
        : event.type === "approval.required" ? "waiting"
          : "running";
  const completedAt = ["run.completed", "run.failed", "run.cancelled", "run.interrupted"].includes(event.type) ? event.occurredAt : undefined;
  return {
    status,
    completedAt,
    artifactIds: event.type === "run.completed" || event.type === "run.failed" || event.type === "run.interrupted" ? event.payload.artifactIds : undefined,
  };
}

function runFromRow(row: RunRow): Run {
  return {
    id: row.id,
    systemId: row.system_id,
    systemVersion: row.system_version,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at ?? undefined,
    lastSequence: row.last_sequence,
    artifactIds: parseJson<EntityId[]>(row.artifact_ids_json),
  };
}

function versionFromRow(row: VersionRow): SystemVersion {
  return {
    systemId: row.system_id,
    version: row.version,
    savedAt: row.saved_at,
    snapshot: parseJson<System>(row.snapshot_json),
  };
}

function eventFromRow(row: EventRow): RunEvent {
  return {
    eventId: row.event_id,
    aggregateId: row.run_id,
    sequence: row.sequence,
    occurredAt: row.occurred_at,
    type: row.type,
    payload: parseJson<Record<string, unknown>>(row.payload_json),
  } as RunEvent;
}

function artifactFromRow(row: ArtifactRow): Artifact {
  return {
    id: row.id,
    runId: row.run_id,
    nodeId: row.node_id ?? undefined,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    content: parseJson<Artifact["content"]>(row.content_json),
    sources: parseJson<Artifact["sources"]>(row.sources_json),
    createdAt: row.created_at,
  };
}

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

const SENSITIVE_KEY = /(?:authorization|password|passwd|secret|credential|(?:access|refresh|auth|bearer|id|oauth|session)[_-]?token|api[_-]?key|private[_-]?key|signing[_-]?key|encryption[_-]?key|^token$)/i;
const SECRET_QUERY = /([?&](?:token|access_token|refresh_token|auth_token|api_key|apikey|key|secret|password|passwd|auth)=)[^&#\s]*/gi;
const BEARER_TOKEN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const BASIC_TOKEN = /\bBasic\s+(?=[A-Za-z0-9+/]*[0-9+/=]|(?=[A-Za-z0-9+/]*[a-z])[A-Za-z0-9+/]+[A-Z])[A-Za-z0-9+/]{6,}={0,2}/g;
const AUTH_BASIC_HEADER = /(authorization\s*:\s*basic\s+)[^\s,;]+/gi;
const PREFIXED_TOKEN = /\b(?:sk-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9_-]{10,}|github_pat_[A-Za-z0-9_]{16,})\b/g;

function redactSensitive<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item)) as T;
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = SENSITIVE_KEY.test(key) ? "[REDACTED]" : redactSensitive(item);
    }
    return result as T;
  }
  if (typeof value === "string") {
    return value
      .replace(SECRET_QUERY, "$1[REDACTED]")
      .replace(BEARER_TOKEN, "Bearer [REDACTED]")
      .replace(AUTH_BASIC_HEADER, "$1[REDACTED]")
      .replace(BASIC_TOKEN, "Basic [REDACTED]")
      .replace(PREFIXED_TOKEN, "[REDACTED]") as T;
  }
  return value;
}
