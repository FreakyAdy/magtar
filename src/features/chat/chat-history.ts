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
  return /\b(build|workflow|system|automate|automation|internships?|hackathons?|fellowships?|opportunit(?:y|ies)|recurring|repeatable|schedule|pipeline|track|monitor)\b/i.test(prompt);
}
