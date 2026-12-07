import { describe, expect, it } from "vitest";
import type { System, SystemVersion } from "../../domain/contracts";
import { createDemoSystem } from "../../domain/planner";
import { createRepositories, type StorageLike } from "../repositories";
import { createScheduleRepository, nextScheduleOccurrence, type ScheduleStorageLike } from "../schedules";

const NOW = "2026-12-07T02:00:00.000Z";

class MemoryStorage implements StorageLike, ScheduleStorageLike {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

async function savedReadyVersion(storage: MemoryStorage): Promise<SystemVersion> {
  const repositories = await createRepositories({ backend: "browser", storage, now: () => NOW });
  const draft = createDemoSystem("Find fixture internships", { idFactory: (prefix) => `${prefix}_schedule`, now: () => NOW });
  return repositories.systemRepository.saveSystem({ ...draft, status: "ready" });
}

describe("app-open schedule persistence", () => {
  it("pins a future one-time schedule to a saved system version and reopens it", async () => {
    const storage = new MemoryStorage();
    const version = await savedReadyVersion(storage);
    const repositories = await createRepositories({ backend: "browser", storage, now: () => NOW });
    const schedules = await createScheduleRepository({
      backend: "browser", storage, systems: repositories.systemRepository,
      now: () => NOW, createId: () => "schedule_once",
    });
    const created = await schedules.createForVersion(version, {
      cadence: { kind: "once" },
      timezone: "Asia/Kolkata",
      onceAt: "2026-12-08T03:00:00.000Z",
    });

    const reopened = await createScheduleRepository({ backend: "browser", storage, systems: repositories.systemRepository, now: () => NOW });
    expect(created).toMatchObject({
      systemId: version.systemId,
      state: "active",
      runtimeGuarantee: "app-open-only",
      systemVersionPolicy: { kind: "pinned", version: version.version },
      nextRunAt: "2026-12-08T03:00:00.000Z",
    });
    expect(await reopened.listForSystem(version.systemId)).toEqual([created]);
    expect((await reopened.listDue("2026-12-08T02:59:59.999Z"))).toEqual([]);
    expect((await reopened.listDue("2026-12-08T03:00:00.000Z"))[0].id).toBe("schedule_once");
  });

  it("pauses, resumes, cancels, and records one-time completion", async () => {
    const storage = new MemoryStorage();
    const version = await savedReadyVersion(storage);
    const repositories = await createRepositories({ backend: "browser", storage, now: () => NOW });
    const schedules = await createScheduleRepository({ backend: "browser", storage, systems: repositories.systemRepository, now: () => NOW });
    const created = await schedules.createForVersion(version, {
      cadence: { kind: "once" }, timezone: "UTC", onceAt: "2026-12-08T03:00:00.000Z",
    });

    expect((await schedules.pause(created.id)).state).toBe("paused");
    expect(await schedules.listDue("2026-12-09T00:00:00.000Z")).toEqual([]);
    expect((await schedules.resume(created.id, "2026-12-09T00:00:00.000Z")).state).toBe("active");
    const completed = await schedules.recordRunStarted(created.id, "2026-12-09T00:00:00.000Z");
    expect(completed).toMatchObject({ state: "revoked", nextRunAt: undefined, lastRunAt: "2026-12-09T00:00:00.000Z" });

    const recurring = await schedules.createForVersion(version, {
      cadence: { kind: "daily", timeOfDay: "09:00" }, timezone: "Asia/Kolkata",
    });
    expect((await schedules.pause(recurring.id)).state).toBe("paused");
    expect((await schedules.cancel(recurring.id)).state).toBe("revoked");
  });

  it("advances daily and weekly occurrences in the selected timezone", () => {
    const after = new Date("2026-12-07T02:00:00.000Z"); // 07:30 in Kolkata
    expect(nextScheduleOccurrence({ kind: "daily", timeOfDay: "09:00" }, "Asia/Kolkata", after))
      .toBe("2026-12-07T03:30:00.000Z");
    expect(nextScheduleOccurrence({ kind: "weekly", timeOfDay: "09:00", weekdays: [1] }, "Asia/Kolkata", after))
      .toBe("2026-12-07T03:30:00.000Z");
    expect(nextScheduleOccurrence({ kind: "weekly", timeOfDay: "09:00", weekdays: [2] }, "Asia/Kolkata", after))
      .toBe("2026-12-08T03:30:00.000Z");
  });

  it("rejects unsaved, unready, unresolved, or already-past schedules", async () => {
    const storage = new MemoryStorage();
    const version = await savedReadyVersion(storage);
    const repositories = await createRepositories({ backend: "browser", storage, now: () => NOW });
    const schedules = await createScheduleRepository({ backend: "browser", storage, systems: repositories.systemRepository, now: () => NOW });
    await expect(schedules.createForVersion({ ...version, version: version.version + 1 }, {
      cadence: { kind: "once" }, timezone: "UTC", onceAt: "2026-12-08T03:00:00.000Z",
    })).rejects.toThrow("saved system version");
    const draftVersion = await repositories.systemRepository.saveSystem({ ...version.snapshot, status: "draft" });
    await expect(schedules.createForVersion(draftVersion, {
      cadence: { kind: "once" }, timezone: "UTC", onceAt: "2026-12-08T03:00:00.000Z",
    })).rejects.toThrow("ready system");
    const unresolved: System = { ...version.snapshot, permissions: [{
      id: "permission_requested", systemId: version.systemId, capabilityId: "source.read", resourceScope: "fixture",
      operation: "read", purpose: "Find opportunities", state: "requested",
    }] };
    const unresolvedVersion = await repositories.systemRepository.saveSystem({ ...unresolved, status: "ready" });
    await expect(schedules.createForVersion(unresolvedVersion, {
      cadence: { kind: "once" }, timezone: "UTC", onceAt: "2026-12-08T03:00:00.000Z",
    })).rejects.toThrow("permissions");
    await expect(schedules.createForVersion(version, {
      cadence: { kind: "once" }, timezone: "UTC", onceAt: NOW,
    })).rejects.toThrow("future");
  });
});
