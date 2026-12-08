export type ChatMessageRole = "user" | "assistant";
export type ChatMessageStatus = "pending" | "complete" | "error";

export interface ChatMessage {
  id: string;
  role: ChatMessageRole;
  content: string;
  createdAt: string;
  status?: ChatMessageStatus;
}

export interface ChatThreadSummary {
  id: string;
  title: string;
  preview: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatThread extends ChatThreadSummary {
  messages: ChatMessage[];
}

export interface OpenBuildRequest {
  prompt: string;
  threadId: string;
  messages: ChatMessage[];
}

export function getChatThreadTitle(prompt: string): string {
  const firstLine = prompt.trim().split(/\r?\n/, 1)[0] ?? "";
  if (!firstLine) return "New chat";
  return firstLine.length > 54 ? `${firstLine.slice(0, 51).trimEnd()}…` : firstLine;
}

export function isBuildRequest(prompt: string): boolean {
  return /\b(build|workflow|system|automate|automation|internships?|hackathons?|fellowships?|opportunit(?:y|ies)|recurring|repeatable|schedule|pipeline|track(?:er|ing)?|monitor(?:ing)?|orchestrat\w*|agent\w*)\b/i.test(prompt);
}

export function isAssistantBuildReply(content: string): boolean {
  return /\b(workflow|build this system|build workspace|step\s*1|steps?\s*:)\b/i.test(content) || /"(?:steps|workflow)"\s*:/i.test(content);
}

export function resolveBuildPrompt(thread: ChatThread, previousUserMessage: ChatMessage): string {
  const raw = previousUserMessage.content.trim();
  const isShortConfirmation = /^(yes|yeah|yep|ok|okay|sure|proceed|go ahead|do it|build it)[.!?\s]*$/i.test(raw);
  if (!isShortConfirmation) return raw;
  const substantive = thread.messages.find(
    (msg) => msg.role === "user" && msg.content.trim().length > 10 && !/^(hi|hello|hey|yes|ok|sure)\b/i.test(msg.content.trim()),
  );
  return substantive?.content.trim() || raw;
}
