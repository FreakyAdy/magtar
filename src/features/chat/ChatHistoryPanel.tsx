import type { ChatThreadSummary } from "./chat-history";
import "./chat-history.css";

export interface ChatHistoryPanelProps {
  threads: ChatThreadSummary[];
  activeThreadId: string | null;
  onNewChat(): void;
  onSelectThread(threadId: string): void;
  onDeleteThread?(threadId: string): void;
}

export function ChatHistoryPanel({
  threads: suppliedThreads,
  activeThreadId,
  onNewChat,
  onSelectThread,
  onDeleteThread,
}: ChatHistoryPanelProps) {
  const threads = Array.isArray(suppliedThreads) ? suppliedThreads : [];
  return (
    <section className="chat-history" aria-label="Chat history">
      <button className="chat-history__new" type="button" onClick={onNewChat}>
        <span className="chat-history__new-icon" aria-hidden="true">+</span>
        <span>New chat</span>
      </button>

      <div className="chat-history__heading">
        <h2>Recent chats</h2>
        <span>{String(threads.length).padStart(2, "0")}</span>
      </div>

      {threads.length ? (
        <nav className="chat-history__list" aria-label="Recent chats">
          <ul>
            {threads.map((thread) => {
              const labelTitle = thread.title || "New chat";
              return (
                <li
                  key={thread.id}
                  className={onDeleteThread ? "chat-history__item chat-history__item--deletable" : "chat-history__item"}
                >
                  <button
                    className={`chat-history__row${thread.id === activeThreadId ? " is-active" : ""}`}
                    type="button"
                    onClick={() => onSelectThread(thread.id)}
                    aria-current={thread.id === activeThreadId ? "page" : undefined}
                    title={labelTitle}
                  >
                    <span className="chat-history__title">{labelTitle}</span>
                    <span className="chat-history__preview">{thread.preview || "No messages yet"}</span>
                    <time dateTime={thread.updatedAt}>{formatHistoryDate(thread.updatedAt)}</time>
                  </button>
                  {onDeleteThread && (
                    <button
                      className="chat-history__delete"
                      type="button"
                      aria-label={`Delete chat ${labelTitle}`}
                      title={`Delete chat ${labelTitle}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteThread(thread.id);
                      }}
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
      ) : (
        <p className="chat-history__empty">Your conversations will appear here.</p>
      )}
    </section>
  );
}

function formatHistoryDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
