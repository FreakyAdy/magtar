import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  DEFAULT_PROVIDER_PREFERENCES,
  completeOpenAICompatible,
  loadProviderPreferences,
  saveProviderPreferences,
  validateEndpoint,
} from "./provider-settings";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    values,
  };
}

describe("provider settings", () => {
  it("defaults to OpenCode ACP and a local Ollama-compatible endpoint", () => {
    const storage = memoryStorage();
    expect(loadProviderPreferences(storage)).toEqual(DEFAULT_PROVIDER_PREFERENCES);
  });

  it("persists only non-secret model preferences", () => {
    const storage = memoryStorage();
    saveProviderPreferences({
      selectedProvider: "openai-compatible",
      openaiCompatible: { endpoint: "http://127.0.0.1:11434/v1/", model: "qwen2.5-coder:14b" },
    }, storage);

    const serialized = [...storage.values.values()][0];
    expect(serialized).toContain("qwen2.5-coder:14b");
    expect(serialized).not.toMatch(/api.?key|secret|password/i);
    expect(loadProviderPreferences(storage).openaiCompatible.endpoint).toBe("http://127.0.0.1:11434/v1");
  });

  it("allows HTTPS remote APIs and loopback HTTP model endpoints", () => {
    expect(validateEndpoint("http://127.0.0.1:11434/v1/")).toBe("http://127.0.0.1:11434/v1");
    expect(validateEndpoint("http://localhost:1234/v1")).toBe("http://localhost:1234/v1");
    expect(validateEndpoint("https://api.example.com/v1")).toBe("https://api.example.com/v1");
  });

  it("blocks plaintext remote endpoints and embedded URL credentials", () => {
    expect(() => validateEndpoint("http://api.example.com/v1")).toThrow(/HTTPS/);
    expect(() => validateEndpoint("https://user:secret@api.example.com/v1")).toThrow(/credentials/);
    expect(() => validateEndpoint("https://api.example.com/v1?token=secret")).toThrow(/query string/);
    expect(() => validateEndpoint("https://api.example.com/v1/chat/completions")).toThrow(/base URL/);
  });

  it("sends a real completion request to a local OpenAI-compatible endpoint", async () => {
    let requestPath = "";
    let requestPayload = "";
    const server = createServer((request, response) => {
      requestPath = request.url ?? "";
      request.on("data", (chunk: Buffer) => { requestPayload += chunk.toString("utf8"); });
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json", connection: "close" });
        response.end(JSON.stringify({ choices: [{ message: { content: "Magtar connection ready" } }] }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    try {
      const output = await completeOpenAICompatible(
        { endpoint: `http://127.0.0.1:${address.port}/v1`, model: "local-fixture-model" },
        [{ role: "user", content: "Reply with a connection check." }],
      );
      expect(output).toBe("Magtar connection ready");
      expect(requestPath).toBe("/v1/chat/completions");
      expect(JSON.parse(requestPayload)).toMatchObject({
        model: "local-fixture-model",
        stream: false,
        messages: [{ role: "user", content: "Reply with a connection check." }],
      });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});
