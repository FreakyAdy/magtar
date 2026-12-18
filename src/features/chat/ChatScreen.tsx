import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import { isAssistantBuildReply, isBuildRequest, resolveBuildPrompt, type ChatMessage, type ChatThread, type OpenBuildRequest } from "./chat-history";
import "./chat-screen.css";

export interface ChatScreenProps {
  thread: ChatThread | null;
  busy: boolean;
  selectedProvider?: "opencode-acp" | "openai-compatible";
  localModelLabel?: string;
  openCodeConnected?: boolean;
  openCodeBusy?: boolean;
  openCodeLabel?: string;
  onConnectOpenCode?(): void | Promise<void>;
  onSubmitMessage(prompt: string, threadId: string | null): void | Promise<void>;
  onOpenBuild(request: OpenBuildRequest): void;
  onBackToHistory?(): void;
  onOpenSettings?(): void;
}

const STARTER_PROMPTS = [
  "Compare internship and hackathon options for this month",
  "Build a workflow to filter and rank remote AI internships",
  "What should I review before automating an outreach flow?",
];

export function ChatScreen({
  thread,
  busy,
  selectedProvider = "opencode-acp",
  localModelLabel,
  openCodeConnected = false,
  openCodeBusy = false,
  openCodeLabel,
  onConnectOpenCode,
  onSubmitMessage,
  onOpenBuild,
  onBackToHistory,
  onOpenSettings,
}: ChatScreenProps) {
  const [draft, setDraft] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const previousThreadIdRef = useRef<string | null>(thread?.id ?? null);
  const activeThreadId = thread?.id ?? null;
  const messages = thread?.messages ?? [];

  useEffect(() => {
    const previous = previousThreadIdRef.current;
    previousThreadIdRef.current = activeThreadId;
    if (previous !== null && activeThreadId !== previous) {
      setSubmitError("");
    }
  }, [activeThreadId]);

  useEffect(() => {
    const prefersReducedMotion = typeof window !== "undefined"
      && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    threadEndRef.current?.scrollIntoView({
      block: "end",
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }, [activeThreadId, messages.length, messages.at(-1)?.content, messages.at(-1)?.status]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "0px";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`;
  }, [draft]);

  const submitPromptText = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    if (!prompt || busy || submitting) return;

    setSubmitError("");
    setDraft("");
    setSubmitting(true);
    try {
      await onSubmitMessage(prompt, activeThreadId);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "The message could not be sent.");
      setDraft(prompt);
    } finally {
      setSubmitting(false);
      textareaRef.current?.focus();
    }
  };

  const submitPrompt = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    await submitPromptText(draft);
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitPrompt();
    }
  };

  const isBusy = busy || submitting;

  return (
    <section className="chat-screen" aria-labelledby="chat-heading">
      <header className="chat-screen__header">
        <div className="chat-screen__header-inner">
          <div className="chat-screen__header-title">
            {onBackToHistory && (
              <button className="chat-screen__back" type="button" onClick={onBackToHistory} aria-label="Toggle chat history">
                <span aria-hidden="true">←</span>
              </button>
            )}
            <h1 id="chat-heading">Chat</h1>
            {thread && <span className="chat-screen__thread-name" title={thread.title}>{thread.title}</span>}
          </div>
          {onOpenSettings && (
            <button className="chat-screen__settings" type="button" onClick={onOpenSettings}>
              Model settings
            </button>
          )}
        </div>
      </header>

      <section className="chat-screen__conversation" aria-label="Conversation">
        {messages.length === 0 ? (
          <div className="chat-screen__empty">
            <div className="chat-screen__empty-inner">
              <div className="chat-screen__empty-mark" aria-hidden="true">M</div>
              <h2>What would you like to work through?</h2>
              {selectedProvider === "openai-compatible" && localModelLabel?.trim() ? (
                <div className="chat-screen__connect-row" aria-label="Local model status">
                  <span className="chat-screen__acp-ready">
                    <span className="chat-screen__acp-dot" aria-hidden="true" />
                    Local model active ({localModelLabel.trim()})
                  </span>
                  {onOpenSettings && (
                    <button type="button" className="chat-screen__connect-alt" onClick={onOpenSettings}>
                      Model settings
                    </button>
                  )}
                </div>
              ) : onConnectOpenCode ? (
                <div className="chat-screen__connect-row" aria-label="OpenCode connection status">
                  {openCodeConnected ? (
                    <span className="chat-screen__acp-ready">
                      <span className="chat-screen__acp-dot" aria-hidden="true" />
                      OpenCode ACP connected{openCodeLabel ? ` (${openCodeLabel})` : ""}
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="chat-screen__connect-acp"
                        disabled={openCodeBusy || isBusy}
                        onClick={() => { void onConnectOpenCode(); }}
                      >
                        {openCodeBusy ? "Connecting OpenCode…" : selectedProvider === "opencode-acp" ? "Connect OpenCode in 1 click" : "Switch & Connect OpenCode"}
                      </button>
                      {onOpenSettings && (
                        <button type="button" className="chat-screen__connect-alt" onClick={onOpenSettings}>
                          Use local or API model
                        </button>
                      )}
                    </>
                  )}
                </div>
              ) : openCodeConnected ? (
                <div className="chat-screen__connect-row" aria-label="OpenCode connection status">
                  <span className="chat-screen__acp-ready">
                    <span className="chat-screen__acp-dot" aria-hidden="true" />
                    OpenCode ACP connected{openCodeLabel ? ` (${openCodeLabel})` : ""}
                  </span>
                </div>
              ) : null}
              <div className="chat-screen__starters" role="group" aria-label="Example prompts">
                {STARTER_PROMPTS.map((starter) => (
                  <button
                    key={starter}
                    type="button"
                    className="chat-screen__starter"
                    disabled={isBusy}
                    onClick={() => { void submitPromptText(starter); }}
                  >
                    {starter}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="chat-screen__messages" role="log" aria-live="polite" aria-relevant="additions text">
            {messages.map((message, index) => {
              const previousUserMessage = message.role === "assistant" && messages[index - 1]?.role === "user"
                ? messages[index - 1]
                : undefined;
              return (
                <ChatMessageView
                  key={message.id}
                  message={message}
                  previousUserMessage={previousUserMessage}
                  thread={thread}
                  onOpenBuild={onOpenBuild}
                />
              );
            })}
            {isBusy && messages.at(-1)?.role === "user" && (
              <article className="chat-message chat-message--assistant" aria-label="Magtar is thinking">
                <span className="chat-message__mark" aria-hidden="true">M</span>
                <div className="chat-message__body">
                  <p className="chat-message__name">Magtar</p>
                  <p className="chat-message__thinking"><span /><span /><span /></p>
                </div>
              </article>
            )}
            <div ref={threadEndRef} />
          </div>
        )}
      </section>

      <div className="chat-screen__composer-area">
        <div className="chat-screen__composer-inner">
          {submitError && <p className="chat-screen__error" role="alert">{submitError}</p>}
          <form className="chat-screen__composer" onSubmit={(event) => { void submitPrompt(event); }}>
            <textarea
              ref={textareaRef}
              id="chat-prompt"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder="Message Magtar"
              rows={1}
              aria-label="Message Magtar"
            />
            <button className="chat-screen__send" type="submit" disabled={!draft.trim() || isBusy} aria-label={isBusy ? "Magtar is responding" : "Send message"}>
              <span aria-hidden="true">↑</span>
            </button>
          </form>
          <p className="chat-screen__composer-hint">Enter to send · Shift+Enter for a new line</p>
        </div>
      </div>
    </section>
  );
}

interface ChatMessageViewProps {
  message: ChatMessage;
  previousUserMessage?: ChatMessage;
  thread: ChatThread | null;
  onOpenBuild(request: OpenBuildRequest): void;
}

function ChatMessageView({ message, previousUserMessage, thread, onOpenBuild }: ChatMessageViewProps) {
  if (message.role === "user") {
    return (
      <article className="chat-message chat-message--user">
        <div className="chat-message__user-bubble"><p>{message.content}</p></div>
      </article>
    );
  }

  const canBuild = Boolean(
    previousUserMessage && thread && (isBuildRequest(previousUserMessage.content) || isAssistantBuildReply(message.content)),
  );
  const buildPrompt = canBuild && previousUserMessage && thread
    ? resolveBuildPrompt(thread, previousUserMessage)
    : "";
  const permissionPreview = canBuild && buildPrompt
    ? getBuildPermissionPreview(buildPrompt)
    : null;
  return (
    <article className={`chat-message chat-message--assistant${message.status === "error" ? " is-error" : ""}`}>
      <span className="chat-message__mark" aria-hidden="true">M</span>
      <div className="chat-message__body">
        <p className="chat-message__name">Magtar</p>
        <div className="chat-message__content">
          <MarkdownContent content={message.content} />
        </div>
        {message.status === "pending" && <p className="chat-message__pending">Working on it…</p>}
        {canBuild && previousUserMessage && thread && permissionPreview && (
          <div className="chat-message__build-bar">
            <button
              className="chat-message__build-action"
              type="button"
              onClick={() => {
                const messageIndex = thread.messages.findIndex((item) => item.id === message.id);
                const scopedMessages = messageIndex >= 0
                  ? thread.messages.slice(0, messageIndex + 1)
                  : thread.messages;
                onOpenBuild({
                  prompt: buildPrompt,
                  threadId: thread.id,
                  messages: scopedMessages,
                });
              }}
              disabled={message.status === "pending"}
            >
              Build this system <span aria-hidden="true">↗</span>
            </button>
            <span className={`chat-message__permission-preview${permissionPreview.requiresReview ? " is-review" : ""}`}>
              <span className="chat-message__permission-dot" aria-hidden="true" />
              {permissionPreview.label}
            </span>
          </div>
        )}
      </div>
    </article>
  );
}

function getBuildPermissionPreview(prompt: string): { label: string; requiresReview: boolean } {
  const mentionsExternalAction = /\b(send|submit|email|post|publish|write|update|delete|remove|apply|purchase|spend|pay|message|slack|webhook)\b/i.test(prompt);
  if (mentionsExternalAction) {
    return {
      label: "Requires your permission review before running",
      requiresReview: true,
    };
  }
  return {
    label: "Drafts visual graph · Read-only until you approve actions",
    requiresReview: false,
  };
}

type MarkdownBlock =
  | { type: "heading"; depth: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "quote"; text: string }
  | { type: "list"; ordered: boolean; start?: number; items: string[] }
  | { type: "code"; language: string; text: string }
  | { type: "table"; rows: string[][] };

function MarkdownContent({ content }: { content: string }) {
  const blocks = parseMarkdownBlocks(content);
  return <div className="chat-markdown">{blocks.map((block, index) => <MarkdownBlockView key={`${block.type}-${index}`} block={block} />)}</div>;
}

function MarkdownBlockView({ block }: { block: MarkdownBlock }) {
  if (block.type === "heading") {
    const Heading = `h${Math.max(2, Math.min(block.depth + 1, 5))}` as "h2" | "h3" | "h4" | "h5";
    return <Heading>{renderInline(block.text)}</Heading>;
  }
  if (block.type === "paragraph") return <p>{renderInline(block.text)}</p>;
  if (block.type === "quote") return <blockquote>{renderInline(block.text)}</blockquote>;
  if (block.type === "code") return <pre><code>{block.text}</code></pre>;
  if (block.type === "list") {
    const List = block.ordered ? "ol" : "ul";
    return (
      <List start={block.ordered && block.start && block.start > 1 ? block.start : undefined}>
        {block.items.map((item, index) => <li key={index}>{renderInline(item)}</li>)}
      </List>
    );
  }
  const [headers = [], ...body] = block.rows;
  return (
    <div className="chat-markdown__table-wrap" role="region" aria-label="Response table" tabIndex={0}>
      <table>
        <thead><tr>{headers.map((cell, index) => <th key={index} scope="col">{renderInline(cell)}</th>)}</tr></thead>
        <tbody>{body.map((row, rowIndex) => (
          <tr key={rowIndex}>{headers.map((_, columnIndex) => <td key={columnIndex}>{renderInline(row[columnIndex] ?? "")}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r/g, "").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }

    const codeStart = line.match(/^\s*```\s*([\w-]*)\s*$/);
    if (codeStart) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) codeLines.push(lines[index++]);
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language: codeStart[1] ?? "", text: codeLines.join("\n") });
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (heading) { blocks.push({ type: "heading", depth: heading[1].length, text: heading[2] }); index += 1; continue; }

    if (isTableDivider(lines[index + 1] ?? "") && line.includes("|")) {
      const rows = [splitTableRow(line)];
      index += 2;
      while (index < lines.length && lines[index].includes("|")) rows.push(splitTableRow(lines[index++]));
      blocks.push({ type: "table", rows });
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) quote.push(lines[index++].replace(/^\s*>\s?/, ""));
      blocks.push({ type: "quote", text: quote.join(" ") });
      continue;
    }

    const listItem = line.match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/);
    if (listItem) {
      const ordered = Boolean(listItem[2]);
      const start = ordered ? Number.parseInt(listItem[2], 10) : undefined;
      const items: string[] = [];
      while (index < lines.length) {
        const item = lines[index].match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/);
        if (!item || Boolean(item[2]) !== ordered) break;
        items.push(item[3]);
        index += 1;
      }
      blocks.push({ type: "list", ordered, start, items });
      continue;
    }

    const paragraph: string[] = [line.trim()];
    index += 1;
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index], lines[index + 1] ?? "")) {
      paragraph.push(lines[index++].trim());
    }
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
  }
  return blocks;
}

function isBlockStart(line: string, nextLine: string): boolean {
  return /^\s{0,3}(?:#{1,4}\s|```|>|(?:[-+*]|\d+[.)])\s)/.test(line) || (line.includes("|") && isTableDivider(nextLine));
}

function isTableDivider(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function renderInline(text: string): ReactNode[] {
  const tokenPattern = /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|`[^`]+`|\*\*.+?\*\*|~~.+?~~|\*[^*\n]+\*)/g;
  const tokens = text.split(tokenPattern);
  return tokens.map((token, index) => {
    const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (link) return <a key={index} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
    if (token.startsWith("**") && token.endsWith("**")) return <strong key={index}>{token.slice(2, -2)}</strong>;
    if (token.startsWith("~~") && token.endsWith("~~")) return <del key={index}>{token.slice(2, -2)}</del>;
    if (token.startsWith("*") && token.endsWith("*")) return <em key={index}>{token.slice(1, -1)}</em>;
    if (token.startsWith("`") && token.endsWith("`")) return <code key={index}>{token.slice(1, -1)}</code>;
    return <span key={index}>{token}</span>;
  });
}
