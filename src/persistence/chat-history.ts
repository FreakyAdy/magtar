import { isTauri } from "@tauri-apps/api/core";
import type { ChatMessage, ChatThread } from "../features/chat/chat-history";

const DATABASE_URL = "sqlite:magtar.db";
const STORAGE_KEY = "magtar.chat.v1";

export interface ChatHistoryRepository {
  listThreads(): Promise<ChatThread[]>;
  getThread(threadId: string): Promise<ChatThread | undefined>;
  saveThread(thread: ChatThread): Promise<void>;
  deleteThread(threadId: string): Promise<void>;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface SqlDatabase {
  execute(sql: string, bindValues?: unknown[]): Promise<{ rowsAffected?: number }>;
  select<T extends object>(sql: string, bindValues?: unknown[]): Promise<T[]>;
}

interface BrowserChatState {
  threads: Record<string, ChatThread>;
}

interface ChatThreadRow {
  id: string;
  title: string;
  preview: string;
  created_at: string;
  updated_at: string;
}

interface ChatMessageRow {
  id: string;
  thread_id: string;
  role: ChatMessage["role"];
  content: string;
  created_at: string;
  status: ChatMessage["status"] | null;
}

export async function createChatHistoryRepository(options: {
  backend?: "auto" | "browser" | "sqlite";
  storage?: StorageLike;
} = {}): Promise<ChatHistoryRepository> {
  const useSqlite = options.backend === "sqlite" || (options.backend !== "browser" && isTauri());
  if (useSqlite) {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    const database = await Database.load(DATABASE_URL) as unknown as SqlDatabase;
    await database.execute(`CREATE TABLE IF NOT EXISTS chat_threads (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      preview TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await database.execute(`CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT
    )`);
    await database.execute("CREATE INDEX IF NOT EXISTS chat_messages_thread_order ON chat_messages(thread_id, created_at, id)");
    return new SqliteChatHistoryRepository(database);
  }

  const storage = options.storage ?? getBrowserStorage();
  return new BrowserChatHistoryRepository(storage);
}

class BrowserChatHistoryRepository implements ChatHistoryRepository {
  constructor(private readonly storage: StorageLike) {}

  async listThreads(): Promise<ChatThread[]> {
    return Object.values(this.readState().threads)
      .map(clone)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getThread(threadId: string): Promise<ChatThread | undefined> {
    const thread = this.readState().threads[threadId];
    return thread ? clone(thread) : undefined;
  }

  async saveThread(thread: ChatThread): Promise<void> {
    const state = this.readState();
    state.threads[thread.id] = clone(thread);
    this.storage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  async deleteThread(threadId: string): Promise<void> {
    const state = this.readState();
    if (!(threadId in state.threads)) return;
    delete state.threads[threadId];
    this.storage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  private readState(): BrowserChatState {
    const raw = this.storage.getItem(STORAGE_KEY);
    if (!raw) return { threads: {} };
    try {
      const parsed = JSON.parse(raw) as Partial<BrowserChatState>;
      if (!parsed || typeof parsed !== "object" || !parsed.threads || typeof parsed.threads !== "object") {
        throw new Error("The saved chat history has an unsupported shape.");
      }
      return { threads: parsed.threads };
    } catch (error) {
      throw new Error("Magtar could not read saved chat history; the original data was left untouched.", { cause: error });
    }
  }
}

class SqliteChatHistoryRepository implements ChatHistoryRepository {
  constructor(private readonly database: SqlDatabase) {}

  async listThreads(): Promise<ChatThread[]> {
    const [threadRows, messageRows] = await Promise.all([
      this.database.select<ChatThreadRow>("SELECT id, title, preview, created_at, updated_at FROM chat_threads ORDER BY updated_at DESC"),
      this.database.select<ChatMessageRow>("SELECT id, thread_id, role, content, created_at, status FROM chat_messages ORDER BY created_at, id"),
    ]);
    const messagesByThread = new Map<string, ChatMessage[]>();
    for (const row of messageRows) {
      const messages = messagesByThread.get(row.thread_id) ?? [];
      messages.push({ id: row.id, role: row.role, content: row.content, createdAt: row.created_at, status: row.status ?? undefined });
      messagesByThread.set(row.thread_id, messages);
    }
    return threadRows.map((row) => ({
      id: row.id,
      title: row.title,
      preview: row.preview,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      messages: messagesByThread.get(row.id) ?? [],
    }));
  }

  async getThread(threadId: string): Promise<ChatThread | undefined> {
    const threads = await this.listThreads();
    return threads.find((thread) => thread.id === threadId);
  }

  async saveThread(thread: ChatThread): Promise<void> {
    await this.withTransaction(async () => {
      await this.database.execute(`INSERT INTO chat_threads(id, title, preview, created_at, updated_at)
        VALUES(?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title, preview=excluded.preview, updated_at=excluded.updated_at`,
      [thread.id, thread.title, thread.preview, thread.createdAt, thread.updatedAt]);
      await this.database.execute("DELETE FROM chat_messages WHERE thread_id = ?", [thread.id]);
      for (const message of thread.messages) {
        await this.database.execute(`INSERT INTO chat_messages(id, thread_id, role, content, created_at, status)
          VALUES(?, ?, ?, ?, ?, ?)`,
        [message.id, thread.id, message.role, message.content, message.createdAt, message.status ?? null]);
      }
    });
  }

  async deleteThread(threadId: string): Promise<void> {
    await this.withTransaction(async () => {
      await this.database.execute("DELETE FROM chat_messages WHERE thread_id = ?", [threadId]);
      await this.database.execute("DELETE FROM chat_threads WHERE id = ?", [threadId]);
    });
  }

  private async withTransaction(action: () => Promise<void>): Promise<void> {
    await this.database.execute("BEGIN IMMEDIATE TRANSACTION");
    try {
      await action();
      await this.database.execute("COMMIT");
    } catch (error) {
      await this.database.execute("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }
}

function getBrowserStorage(): StorageLike {
  if (typeof localStorage === "undefined") throw new Error("Chat history storage is unavailable in this environment.");
  return localStorage;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}
