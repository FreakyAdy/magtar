import { describe, expect, it, vi } from "vitest";
import type { Artifact, Run, RunEvent, System } from "../../domain/contracts";
import { createDemoSystem } from "../../domain/planner";
import { createRepositories, type StorageLike } from "../repositories";

class MemoryStorage implements StorageLike {
  private readonly values = new Map<string, string>();
  private writes = 0;
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.writes += 1; this.values.set(key, value); }
  rawValues(): string[] { return [...this.values.values()]; }
  writeCount(): number { return this.writes; }
}

const savedAt = "2026-12-07T10:00:00.000Z";

function draftSystem(): System {
  return createDemoSystem("Find local fixture internships", {
    idFactory: (prefix) => `${prefix}_persist_test`,
    now: () => savedAt,
  });
}

function makeRun(system: System, version: number): Run {
  return {
    id: "run_persist_test",
    systemId: system.id,
    systemVersion: version,
    status: "queued",
    startedAt: savedAt,
    lastSequence: 0,
    artifactIds: [],
  };
}

function runEvent(sequence: number, type: "run.started" | "run.completed"): RunEvent {
  if (type === "run.started") {
    return {
      eventId: `event_${sequence}`,
      aggregateId: "run_persist_test",
      sequence,
      occurredAt: savedAt,
      type,
      payload: { systemId: "system_persist_test", systemVersion: 1 },
    };
  }
  return {
    eventId: `event_${sequence}`,
    aggregateId: "run_persist_test",
    sequence,
    occurredAt: savedAt,
    type,
    payload: { summary: "Finished fixture run.", artifactIds: ["artifact_persist_test"] },
  };
}

function makeArtifact(): Artifact {
  return {
    id: "artifact_persist_test",
    runId: "run_persist_test",
    kind: "research-brief",
    title: "Fixture results",
    summary: "A safe local summary.",
    content: { markdown: "Results", apiKey: "sentinel-secret-value" },
    sources: [{
      id: "source_test",
      title: "Local fixture",
      url: "https://example.invalid/list?token=sentinel-query-secret",
      sourceKind: "local-fixture",
      accessedAt: savedAt,
    }],
    createdAt: savedAt,
  };
}

describe("browser-preview repositories", () => {
  it("saves immutable system versions and reopens the current snapshot", async () => {
    const storage = new MemoryStorage();
    const { systemRepository, backend } = await createRepositories({ backend: "browser", storage, now: () => savedAt });
    const initial = draftSystem();

    const versionOne = await systemRepository.saveSystem(initial);
    const versionTwo = await systemRepository.saveSystem({ ...initial, name: "Updated opportunity system" });

    expect(backend).toBe("browser-preview");
    expect(versionOne.version).toBe(1);
    expect(versionTwo.version).toBe(2);
    expect((await systemRepository.loadVersion(initial.id, 1))?.snapshot.name).toBe(initial.name);
    expect((await systemRepository.loadVersion(initial.id, 2))?.snapshot.name).toBe("Updated opportunity system");
    expect((await systemRepository.getSystem(initial.id))?.version).toBe(2);
    expect((await systemRepository.listVersions(initial.id)).map(({ version }) => version)).toEqual([1, 2]);
  });

  it("persists ordered run history and restores the pinned system version", async () => {
    const storage = new MemoryStorage();
    const repositories = await createRepositories({ backend: "browser", storage, now: () => savedAt });
    const system = draftSystem();
    const version = await repositories.systemRepository.saveSystem(system);
    const run = makeRun(system, version.version);
    await repositories.runRepository.saveRun(run, version);

    const start = runEvent(1, "run.started");
    const complete = runEvent(2, "run.completed");
    await repositories.runRepository.appendRunEvent(start);
    await repositories.runRepository.appendRunEvent(complete);
    await repositories.runRepository.appendRunEvent(complete);
    await repositories.runRepository.saveArtifacts([makeArtifact()]);

    const restored = await repositories.runRepository.loadRun(run.id);
    expect(restored?.run.status).toBe("completed");
    expect(restored?.run.lastSequence).toBe(2);
    expect(restored?.system.version).toBe(1);
    expect(restored?.events.map(({ sequence }) => sequence)).toEqual([1, 2]);
    expect(restored?.artifacts).toHaveLength(1);
    expect((await repositories.runRepository.listRuns(system.id))[0].status).toBe("completed");
  });

  it("persists a run event and its output in one repository write", async () => {
    const storage = new MemoryStorage();
    const repositories = await createRepositories({ backend: "browser", storage, now: () => savedAt });
    const system = draftSystem();
    const version = await repositories.systemRepository.saveSystem(system);
    const run = makeRun(system, version.version);
    await repositories.runRepository.saveRun(run, version);
    await repositories.runRepository.appendRunEvent(runEvent(1, "run.started"));
    const writesBefore = storage.writeCount();
    const completion: RunEvent = {
      eventId: "event_node_complete",
      aggregateId: run.id,
      sequence: 2,
      occurredAt: savedAt,
      type: "node.completed",
      payload: { nodeId: "node_test", attempt: 1, artifactIds: [makeArtifact().id], summary: "Saved output." },
    };

    await repositories.runRepository.appendRunEmission(completion, makeArtifact());

    expect(storage.writeCount()).toBe(writesBefore + 1);
    const restored = await repositories.runRepository.loadRun(run.id);
    expect(restored?.events.at(-1)).toEqual(completion);
    expect(restored?.artifacts).toHaveLength(1);
  });

  it("recovers a stale in-flight run while leaving a recent run alone", async () => {
    const storage = new MemoryStorage();
    const initial = await createRepositories({ backend: "browser", storage, now: () => savedAt });
    const system = draftSystem();
    const version = await initial.systemRepository.saveSystem(system);
    const run = makeRun(system, version.version);
    await initial.runRepository.saveRun(run, version);
    await initial.runRepository.appendRunEvent(runEvent(1, "run.started"));

    const recent = await createRepositories({
      backend: "browser",
      storage,
      now: () => "2026-12-07T10:00:30.000Z",
    });
    expect((await recent.runRepository.loadRun(run.id))?.run.status).toBe("running");

    const recovered = await createRepositories({
      backend: "browser",
      storage,
      now: () => "2026-12-07T10:05:00.000Z",
    });
    const restored = await recovered.runRepository.loadRun(run.id);
    expect(restored?.run.status).toBe("interrupted");
    expect(restored?.events.at(-1)?.type).toBe("run.interrupted");
  });

  it("rejects out-of-order run events without changing saved history", async () => {
    const storage = new MemoryStorage();
    const repositories = await createRepositories({ backend: "browser", storage, now: () => savedAt });
    const system = draftSystem();
    const version = await repositories.systemRepository.saveSystem(system);
    const run = makeRun(system, version.version);
    await repositories.runRepository.saveRun(run, version);

    await expect(repositories.runRepository.appendRunEvent(runEvent(2, "run.completed")))
      .rejects.toThrow("Expected run event 1, received 2");
    expect((await repositories.runRepository.loadRun(run.id))?.events).toEqual([]);
  });

  it("redacts credential-shaped fields and URL query secrets before browser storage", async () => {
    const storage = new MemoryStorage();
    const repositories = await createRepositories({ backend: "browser", storage, now: () => savedAt });
    const system = draftSystem();
    const version = await repositories.systemRepository.saveSystem(system);
    await repositories.runRepository.saveRun(makeRun(system, version.version), version);
    await repositories.runRepository.saveArtifacts([makeArtifact()]);

    const stored = storage.rawValues().join("\n");
    const restored = await repositories.runRepository.loadRun("run_persist_test");
    expect(stored).not.toContain("sentinel-secret-value");
    expect(stored).not.toContain("sentinel-query-secret");
    expect(restored?.artifacts[0].content).toMatchObject({ apiKey: "[REDACTED]" });
    expect(restored?.artifacts[0].sources[0].url).toContain("[REDACTED]");
  });

  it("fails closed when the first-slice secret store is asked to persist a value", async () => {
    const repositories = await createRepositories({ backend: "browser", storage: new MemoryStorage(), now: () => savedAt });
    await expect(repositories.secretStore.set({ id: "secret_ref", provider: "mock", label: "Credential" }, "never-save-me"))
      .rejects.toThrow("Credential storage is disabled");
  });

  it("renames a system while preserving immutable version history", async () => {
    const storage = new MemoryStorage();
    let currentTime = savedAt;
    const { systemRepository } = await createRepositories({
      backend: "browser",
      storage,
      now: () => currentTime,
    });
    const system = draftSystem();
    await systemRepository.saveSystem(system);

    currentTime = "2026-12-07T11:00:00.000Z";
    const renamed = await systemRepository.renameSystem(system.id, "  Renamed Opportunity Finder  ");

    expect(renamed?.name).toBe("Renamed Opportunity Finder");
    expect(renamed?.version).toBe(1);
    expect(renamed?.updatedAt).toBe("2026-12-07T11:00:00.000Z");
    expect((await systemRepository.getSystem(system.id))?.name).toBe("Renamed Opportunity Finder");
    expect((await systemRepository.loadVersion(system.id, 1))?.snapshot.name).toBe(system.name);
    expect(await systemRepository.renameSystem("missing_system", "Nope")).toBeUndefined();
    await expect(systemRepository.renameSystem(system.id, "   ")).rejects.toThrow("System name cannot be empty.");
  });

  it("deletes a system along with its versions, runs, events, and artifacts while keeping others", async () => {
    const storage = new MemoryStorage();
    const repositories = await createRepositories({ backend: "browser", storage, now: () => savedAt });
    const first = draftSystem();
    const second: System = { ...draftSystem(), id: "system_keep", name: "Keep me" };

    const v1 = await repositories.systemRepository.saveSystem(first);
    const vKeep = await repositories.systemRepository.saveSystem(second);

    const run = makeRun(first, v1.version);
    const keepRun: Run = { ...makeRun(second, vKeep.version), id: "run_keep" };
    await repositories.runRepository.saveRun(run, v1);
    await repositories.runRepository.appendRunEmission(runEvent(1, "run.started"));
    await repositories.runRepository.saveArtifacts([makeArtifact()]);
    await repositories.runRepository.saveRun(keepRun, vKeep);

    await repositories.systemRepository.deleteSystem(first.id);

    expect(await repositories.systemRepository.getSystem(first.id)).toBeUndefined();
    expect(await repositories.systemRepository.listVersions(first.id)).toEqual([]);
    expect(await repositories.runRepository.listRuns(first.id)).toEqual([]);
    expect(await repositories.runRepository.loadRun(run.id)).toBeUndefined();
    expect((await repositories.systemRepository.listSystems()).map((s) => s.id)).toEqual(["system_keep"]);
    expect(await repositories.runRepository.loadRun(keepRun.id)).toBeDefined();
  });
});

describe("sqlite repositories system management", () => {
  it("renames and deletes a system inside SQLite transactions", async () => {
    vi.resetModules();
    const executed: Array<{ sql: string; params?: unknown[] }> = [];
    const storedSystem = draftSystem();
    const fakeDb = {
      async execute(sql: string, bindValues?: unknown[]) {
        executed.push({ sql, params: bindValues });
        return { rowsAffected: 1 };
      },
      async select(sql: string) {
        if (sql.includes("FROM systems WHERE id = $1")) {
          return [{ id: storedSystem.id, current_version: storedSystem.version, current_json: JSON.stringify(storedSystem) }];
        }
        return [];
      },
    };

    vi.doMock("@tauri-apps/plugin-sql", () => ({
      default: { load: async () => fakeDb },
    }));

    const { createRepositories: createMockedRepos } = await import("../repositories");
    const { systemRepository, backend } = await createMockedRepos({
      backend: "sqlite",
      now: () => "2026-12-07T12:00:00.000Z",
    });
    expect(backend).toBe("sqlite");

    executed.length = 0;
    const renamed = await systemRepository.renameSystem(storedSystem.id, "  Renamed SQLite System  ");
    expect(renamed?.name).toBe("Renamed SQLite System");
    expect(renamed?.updatedAt).toBe("2026-12-07T12:00:00.000Z");
    expect(executed.map((entry) => entry.sql)).toEqual([
      "BEGIN TRANSACTION",
      "UPDATE systems SET name = $1, updated_at = $2, current_json = $3 WHERE id = $4",
      "COMMIT",
    ]);

    executed.length = 0;
    await systemRepository.deleteSystem(storedSystem.id);
    expect(executed.map((entry) => entry.sql)).toEqual([
      "BEGIN TRANSACTION",
      "DELETE FROM artifacts WHERE run_id IN (SELECT id FROM runs WHERE system_id = $1)",
      "DELETE FROM run_events WHERE run_id IN (SELECT id FROM runs WHERE system_id = $1)",
      "DELETE FROM runs WHERE system_id = $1",
      "DELETE FROM system_versions WHERE system_id = $1",
      "DELETE FROM systems WHERE id = $1",
      "COMMIT",
    ]);

    vi.doUnmock("@tauri-apps/plugin-sql");
    vi.resetModules();
  });
});
