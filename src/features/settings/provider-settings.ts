import { invoke, isTauri } from "@tauri-apps/api/core";

export type ProviderChoice = "opencode-acp" | "openai-compatible";

export interface OpenAICompatibleSettings {
  endpoint: string;
  model: string;
}

export interface ProviderPreferences {
  selectedProvider: ProviderChoice;
  openCodeModel?: string;
  openaiCompatible: OpenAICompatibleSettings;
}

export interface CompatibleChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export const DEFAULT_PROVIDER_PREFERENCES: ProviderPreferences = {
  selectedProvider: "opencode-acp",
  openCodeModel: "opencode/big-pickle",
  openaiCompatible: {
    endpoint: "http://127.0.0.1:11434/v1",
    model: "",
  },
};

const PREFERENCES_KEY = "magtar.providers.v1";

export function loadProviderPreferences(storage: Pick<Storage, "getItem"> = localStorage): ProviderPreferences {
  const stored = storage.getItem(PREFERENCES_KEY);
  if (!stored) return structuredClone(DEFAULT_PROVIDER_PREFERENCES);

  try {
    const parsed = JSON.parse(stored) as Partial<ProviderPreferences>;
    const compatible = parsed.openaiCompatible as Partial<OpenAICompatibleSettings> | undefined;
    const choice = parsed.selectedProvider;
    return {
      selectedProvider: choice === "openai-compatible" ? choice : "opencode-acp",
      openCodeModel: typeof parsed.openCodeModel === "string" && parsed.openCodeModel.trim()
        ? parsed.openCodeModel.trim()
        : DEFAULT_PROVIDER_PREFERENCES.openCodeModel,
      openaiCompatible: {
        endpoint: typeof compatible?.endpoint === "string" ? compatible.endpoint : DEFAULT_PROVIDER_PREFERENCES.openaiCompatible.endpoint,
        model: typeof compatible?.model === "string" ? compatible.model : "",
      },
    };
  } catch {
    return structuredClone(DEFAULT_PROVIDER_PREFERENCES);
  }
}

export function saveProviderPreferences(
  preferences: ProviderPreferences,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  const safePreferences: ProviderPreferences = {
    selectedProvider: preferences.selectedProvider,
    openCodeModel: preferences.openCodeModel?.trim() || DEFAULT_PROVIDER_PREFERENCES.openCodeModel,
    openaiCompatible: {
      endpoint: preferences.openaiCompatible.endpoint.trim().replace(/\/+$/, ""),
      model: preferences.openaiCompatible.model.trim(),
    },
  };
  storage.setItem(PREFERENCES_KEY, JSON.stringify(safePreferences));
}

export interface ProviderRuntime {
  isTauri?: boolean;
  isDev?: boolean;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

function resolveRuntime(runtime?: ProviderRuntime) {
  return {
    tauri: runtime?.isTauri ?? isTauri(),
    dev: runtime?.isDev ?? Boolean(import.meta.hot || (import.meta as { env?: { DEV?: boolean } }).env?.DEV),
    fetchImpl: runtime?.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init)),
    baseUrl: runtime?.baseUrl ?? "",
  };
}

async function fetchDevCredentialsStatus(runtime: ReturnType<typeof resolveRuntime>): Promise<{ available: boolean; configured: boolean }> {
  try {
    const response = await runtime.fetchImpl(`${runtime.baseUrl}/__magtar/credentials/status`);
    if (!response.ok) return { available: false, configured: false };
    const data = await response.json() as { available?: unknown; configured?: unknown };
    return {
      available: data.available === true,
      configured: data.configured === true,
    };
  } catch {
    return { available: false, configured: false };
  }
}

async function readProxyError(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json() as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim()) {
      return body.error.trim();
    }
  } catch {
    // Fall back to status-based error text.
  }
  return fallback;
}

export async function isCredentialStoreAvailable(runtime?: ProviderRuntime): Promise<boolean> {
  const resolved = resolveRuntime(runtime);
  if (resolved.tauri) return true;
  if (!resolved.dev) return false;
  const status = await fetchDevCredentialsStatus(resolved);
  return status.available;
}

export async function isApiKeyConfigured(runtime?: ProviderRuntime): Promise<boolean> {
  const resolved = resolveRuntime(runtime);
  if (resolved.tauri) return invoke<boolean>("settings_has_api_key");
  if (!resolved.dev) return false;
  const status = await fetchDevCredentialsStatus(resolved);
  return status.available && status.configured;
}

export async function storeApiKey(apiKey: string, runtime?: ProviderRuntime): Promise<void> {
  const resolved = resolveRuntime(runtime);
  if (!resolved.tauri && !resolved.dev) {
    throw new Error("API keys can only be saved in Magtar Desktop using the operating system credential store.");
  }
  const normalized = apiKey.trim();
  if (!normalized) throw new Error("Enter an API key before saving it.");
  if (resolved.tauri) {
    await invoke("settings_save_api_key", { apiKey: normalized });
    return;
  }
  const response = await resolved.fetchImpl(`${resolved.baseUrl}/__magtar/credentials`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey: normalized }),
  });
  if (!response.ok) {
    throw new Error(await readProxyError(response, `Could not save the API key (HTTP ${response.status}).`));
  }
}

export async function removeApiKey(runtime?: ProviderRuntime): Promise<void> {
  const resolved = resolveRuntime(runtime);
  if (!resolved.tauri && !resolved.dev) {
    throw new Error("API keys can only be removed in Magtar Desktop using the operating system credential store.");
  }
  if (resolved.tauri) {
    await invoke("settings_remove_api_key");
    return;
  }
  const response = await resolved.fetchImpl(`${resolved.baseUrl}/__magtar/credentials`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(await readProxyError(response, `Could not remove the API key (HTTP ${response.status}).`));
  }
}

export async function completeOpenAICompatible(
  preferences: OpenAICompatibleSettings,
  messages: CompatibleChatMessage[],
  options: { jsonMode?: boolean; runtime?: ProviderRuntime } = {},
): Promise<string> {
  const endpoint = validateEndpoint(preferences.endpoint);
  const model = preferences.model.trim();
  if (!model) throw new Error("Choose a model name in Settings first.");
  if (!messages.length || messages.some((message) => !message.content.trim())) {
    throw new Error("The model request needs at least one non-empty message.");
  }

  const resolved = resolveRuntime(options.runtime);
  if (resolved.tauri) {
    return invoke<string>("settings_openai_compatible_completion", {
      endpoint,
      model,
      messages,
      jsonMode: options.jsonMode ?? false,
    });
  }

  if (!isLoopbackEndpoint(endpoint)) {
    if (!resolved.dev) {
      throw new Error("Browser preview can call local models only. Use Magtar Desktop for API keys or remote endpoints.");
    }
    const proxyResponse = await resolved.fetchImpl(`${resolved.baseUrl}/__magtar/openai-completion`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint,
        model,
        messages,
        jsonMode: options.jsonMode ?? false,
      }),
    });
    if (!proxyResponse.ok) {
      throw new Error(await readProxyError(proxyResponse, `Model proxy returned HTTP ${proxyResponse.status}.`));
    }
    const proxyResult = await proxyResponse.json() as { content?: unknown };
    if (typeof proxyResult.content !== "string" || !proxyResult.content.trim()) {
      throw new Error("The remote model returned no text.");
    }
    return proxyResult.content.trim();
  }

  const response = await resolved.fetchImpl(`${endpoint}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      stream: false,
      ...(options.jsonMode ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (!response.ok) throw new Error(`Local model returned HTTP ${response.status}. Check that the endpoint and model are running.`);
  const result = await response.json() as OpenAICompatibleResponse;
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("The local model returned no text.");
  return content.trim();
}

export async function testOpenAICompatible(preferences: OpenAICompatibleSettings): Promise<string> {
  const output = await completeOpenAICompatible(preferences, [
    { role: "user", content: "Reply with exactly: Magtar connection ready" },
  ]);
  return output;
}

export function validateEndpoint(rawEndpoint: string): string {
  const endpoint = rawEndpoint.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error("Enter a full model endpoint URL, such as http://127.0.0.1:11434/v1.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("The model endpoint cannot include embedded credentials, a query string, or a fragment.");
  }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname))) {
    throw new Error("Use HTTPS for remote providers. HTTP is allowed only for a local model on this computer.");
  }
  if (parsed.pathname.endsWith("/chat/completions")) {
    throw new Error("Enter the API base URL ending in /v1, not the /chat/completions path.");
  }
  return endpoint;
}

export function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    return isLoopbackHostname(new URL(endpoint).hostname);
  } catch {
    return false;
  }
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
}

interface OpenAICompatibleResponse {
  choices?: Array<{ message?: { content?: unknown } }>;
}
