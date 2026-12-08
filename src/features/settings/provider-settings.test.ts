import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  DEFAULT_PROVIDER_PREFERENCES,
  completeOpenAICompatible,
  isApiKeyConfigured,
  isCredentialStoreAvailable,
  loadProviderPreferences,
  removeApiKey,
  saveProviderPreferences,
  storeApiKey,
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

  it("disables credential storage and remote endpoints in static browser mode", async () => {
    const staticRuntime = { isTauri: false, isDev: false };
    expect(await isCredentialStoreAvailable(staticRuntime)).toBe(false);
    expect(await isApiKeyConfigured(staticRuntime)).toBe(false);
    await expect(storeApiKey("sk-test", staticRuntime)).rejects.toThrow(/Magtar Desktop/);
    await expect(removeApiKey(staticRuntime)).rejects.toThrow(/Magtar Desktop/);
    await expect(completeOpenAICompatible(
      { endpoint: "https://api.example.com/v1", model: "gpt-4o-mini" },
      [{ role: "user", content: "Hello" }],
      { runtime: staticRuntime },
    )).rejects.toThrow(/local models only/);
  });

  it("uses the Vite dev credential and completion proxy endpoints when dev bridge is active", async () => {
    let savedKey: string | undefined;
    let proxiedRequest: Record<string, unknown> | undefined;

    const server = createServer((request, response) => {
      const url = request.url ?? "";
      let body = "";
      request.on("data", (chunk: Buffer) => { body += chunk.toString("utf8"); });
      request.on("end", () => {
        response.setHeader("content-type", "application/json");
        if (request.method === "GET" && url === "/__magtar/credentials/status") {
          response.writeHead(200);
          response.end(JSON.stringify({ available: true, configured: Boolean(savedKey) }));
          return;
        }
        if (request.method === "POST" && url === "/__magtar/credentials") {
          const parsed = JSON.parse(body) as { apiKey?: string };
          savedKey = parsed.apiKey?.trim();
          response.writeHead(200);
          response.end(JSON.stringify({ ok: true }));
          return;
        }
        if (request.method === "DELETE" && url === "/__magtar/credentials") {
          savedKey = undefined;
          response.writeHead(200);
          response.end(JSON.stringify({ ok: true }));
          return;
        }
        if (request.method === "POST" && url === "/__magtar/openai-completion") {
          proxiedRequest = JSON.parse(body) as Record<string, unknown>;
          response.writeHead(200);
          response.end(JSON.stringify({ content: "Proxied remote reply" }));
          return;
        }
        response.writeHead(404);
        response.end(JSON.stringify({ error: "Not found" }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    const devRuntime = { isTauri: false, isDev: true, baseUrl: `http://127.0.0.1:${address.port}` };
    try {
      expect(await isCredentialStoreAvailable(devRuntime)).toBe(true);
      expect(await isApiKeyConfigured(devRuntime)).toBe(false);

      await storeApiKey("  sk-dev-secret  ", devRuntime);
      expect(savedKey).toBe("sk-dev-secret");
      expect(await isApiKeyConfigured(devRuntime)).toBe(true);

      const output = await completeOpenAICompatible(
        { endpoint: "https://api.example.com/v1", model: "remote-model" },
        [{ role: "user", content: "Check proxy" }],
        { jsonMode: true, runtime: devRuntime },
      );
      expect(output).toBe("Proxied remote reply");
      expect(proxiedRequest).toEqual({
        endpoint: "https://api.example.com/v1",
        model: "remote-model",
        messages: [{ role: "user", content: "Check proxy" }],
        jsonMode: true,
      });

      await removeApiKey(devRuntime);
      expect(await isApiKeyConfigured(devRuntime)).toBe(false);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});
