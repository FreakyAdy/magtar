import { describe, expect, it, vi } from "vitest";
import type { ChatThread } from "../../features/chat/chat-history";
import { createChatHistoryRepository } from "../chat-history";

const executedSql: Array<{ sql: string; bindValues?: unknown[] }> = [];

vi.mock("@tauri-apps/plugin-sql", () => ({
  default: {
    load: async () => ({
      execute: async (sql: string, bindValues?: unknown[]) => {
        executedSql.push({ sql, bindValues });
        return { rowsAffected: 1 };
      },
      select: async () => [],
    }),
  },
}));

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

const thread: ChatThread = {
  id: "chat_history_test",
  title: "Plan internship discovery",
  preview: "A structured assistant response",
  createdAt: "2026-12-07T08:00:00.000Z",
  updatedAt: "2026-12-07T08:01:00.000Z",
  messages: [
    { id: "message_user", role: "user", content: "Build an internship finder", createdAt: "2026-12-07T08:00:00.000Z" },
    { id: "message_assistant", role: "assistant", content: "## Plan\n\n1. Search\n2. Rank", createdAt: "2026-12-07T08:01:00.000Z" },
  ],
};

describe("browser chat history repository", () => {
  it("restores threads and structured messages after repository recreation", async () => {
    const storage = new MemoryStorage();
    const firstRepository = await createChatHistoryRepository({ backend: "browser", storage });
    await firstRepository.saveThread(thread);

    const reopenedRepository = await createChatHistoryRepository({ backend: "browser", storage });
    expect(await reopenedRepository.getThread(thread.id)).toEqual(thread);
    expect(await reopenedRepository.listThreads()).toEqual([thread]);
  });

  it("keeps separate conversations and sorts newest activity first", async () => {
    const storage = new MemoryStorage();
    const repository = await createChatHistoryRepository({ backend: "browser", storage });
    await repository.saveThread(thread);
    await repository.saveThread({ ...thread, id: "chat_newer", updatedAt: "2026-12-07T08:02:00.000Z" });

    expect((await repository.listThreads()).map(({ id }) => id)).toEqual(["chat_newer", thread.id]);
  });

  it("deletes a saved thread and persists the removal without affecting others", async () => {
    const storage = new MemoryStorage();
    const repository = await createChatHistoryRepository({ backend: "browser", storage });
    const secondThread = { ...thread, id: "chat_keep", updatedAt: "2026-12-07T08:02:00.000Z" };
    await repository.saveThread(thread);
    await repository.saveThread(secondThread);

    await repository.deleteThread(thread.id);
    await repository.deleteThread("chat_missing");

    const reopened = await createChatHistoryRepository({ backend: "browser", storage });
    expect(await reopened.getThread(thread.id)).toBeUndefined();
    expect(await reopened.listThreads()).toEqual([secondThread]);
  });
});

describe("sqlite chat history repository", () => {
  it("deletes thread messages and thread row inside a transaction", async () => {
    executedSql.length = 0;
    const repository = await createChatHistoryRepository({ backend: "sqlite" });
    await repository.deleteThread("chat_to_delete");

    const statements = executedSql.map((entry) => entry.sql);
    expect(statements).toContain("BEGIN IMMEDIATE TRANSACTION");
    expect(statements).toContain("DELETE FROM chat_messages WHERE thread_id = ?");
    expect(statements).toContain("DELETE FROM chat_threads WHERE id = ?");
    expect(statements).toContain("COMMIT");
    expect(executedSql.find((entry) => entry.sql.includes("DELETE FROM chat_threads"))?.bindValues).toEqual(["chat_to_delete"]);
  });
});
