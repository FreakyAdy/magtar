import { describe, expect, it } from "vitest";
import type { ChatThread } from "../../features/chat/chat-history";
import { createChatHistoryRepository } from "../chat-history";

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
});
