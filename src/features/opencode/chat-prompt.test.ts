import { describe, expect, it } from "vitest";
import { createOpenCodeChatPrompt } from "./chat-prompt";

describe("OpenCode Chat prompt", () => {
  it("sends the selected thread transcript and clear response constraints", () => {
    const prompt = createOpenCodeChatPrompt([
      { id: "u1", role: "user", content: "Find summer internships in Bengaluru", createdAt: "2026-12-01" },
      { id: "a1", role: "assistant", content: "I can help compare options.", createdAt: "2026-12-01" },
      { id: "u2", role: "user", content: "Prioritize Python roles", createdAt: "2026-12-02" },
    ]);

    expect(prompt).toContain("User: Find summer internships in Bengaluru");
    expect(prompt).toContain("Magtar: I can help compare options.");
    expect(prompt).toContain("User: Prioritize Python roles");
    expect(prompt).toContain("Do not use tools");
    expect(prompt).toContain("Magtar has a Build workspace");
    expect(prompt).toContain("bundled sample data");
    expect(prompt).toContain("There are no templates");
    expect(prompt).toContain("JSON workflow");
    expect(prompt).toContain("permission review");
    expect(prompt).toContain("no stipend, employer, or apply-link fields");
  });

  it("does not pass failed model replies back as conversation context", () => {
    const prompt = createOpenCodeChatPrompt([
      { id: "u1", role: "user", content: "Find fellowships", createdAt: "2026-12-01" },
      { id: "a1", role: "assistant", content: "Could not reach model", createdAt: "2026-12-01", status: "error" },
    ]);

    expect(prompt).toContain("User: Find fellowships");
    expect(prompt).not.toContain("Could not reach model");
  });
});
