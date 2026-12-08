import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type RpcObject = Record<string, unknown>;

interface RpcMessage extends RpcObject {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: RpcObject;
  result?: RpcObject;
  error?: { code?: number; message?: string; data?: unknown };
}

interface AcpTransport {
  start(onLine: (line: string) => void, onExit: (message: string) => void): Promise<string>;
  write(payload: RpcObject): Promise<void>;
  stop(): Promise<void>;
}

interface PendingRequest {
  resolve(value: RpcObject): void;
  reject(error: Error): void;
  timeout: number;
}

export interface OpenCodeConnectionInfo {
  modelLabel: string;
  modelId: string;
  availableModels: string[];
  modeLabel: string;
  workspacePath: string;
}

export const DEFAULT_OPENCODE_MODEL = "opencode/big-pickle";

export class OpenCodeAcpClient {
  private transport: AcpTransport | null = null;
  private readonly pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private sessionId = "";
  private sessionModel = "";
  private sessionUsed = false;
  private sessionCloseSupported = false;
  private workspacePath = "";
  private preferredModel = DEFAULT_OPENCODE_MODEL;
  private availableModels: string[] = [DEFAULT_OPENCODE_MODEL];
  private outputChunks: string[] | null = null;
  private outputChunkHandler: ((chunk: string) => void) | null = null;
  private lastPromptUpdateAt = 0;
  private connected = false;
  private disconnecting = false;
  private onToolBlocked?: () => void;
  private onExit?: (message: string) => void;

  constructor(options: { preferredModel?: string; onToolBlocked?: () => void; onExit?: (message: string) => void } = {}) {
    if (options.preferredModel?.trim()) this.preferredModel = options.preferredModel.trim();
    this.onToolBlocked = options.onToolBlocked;
    this.onExit = options.onExit;
  }

  getAvailableModels(): string[] {
    return [...this.availableModels];
  }

  setPreferredModel(modelId: string): void {
    const normalized = modelId.trim();
    if (normalized) this.preferredModel = normalized;
  }

  async connect(): Promise<OpenCodeConnectionInfo> {
    if (this.connected) throw new Error("OpenCode ACP is already connected.");

    this.transport = isTauri() ? new TauriAcpTransport() : new ViteAcpTransport();
    let workspacePath = "";
    try {
      workspacePath = await this.transport.start(
        (line) => this.handleLine(line),
        (message) => this.handleExit(message),
      );
      const initialized = await this.request("initialize", {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: "Magtar", title: "Magtar", version: "0.1.0" },
      });
      const protocolVersion = initialized.protocolVersion;
      if (protocolVersion !== 1) throw new Error(`OpenCode ACP returned unsupported protocol version ${String(protocolVersion)}.`);

      const agentCapabilities = asObject(initialized.agentCapabilities);
      const sessionCapabilities = asObject(agentCapabilities.sessionCapabilities);
      this.sessionCloseSupported = Boolean(sessionCapabilities.close);
      this.workspacePath = workspacePath;
      const { modeLabel, modelLabel, modelId, availableModels } = await this.createSession();
      this.connected = true;
      return {
        modelLabel,
        modelId,
        availableModels,
        modeLabel,
        workspacePath,
      };
    } catch (error) {
      await this.transport.stop().catch(() => undefined);
      this.transport = null;
      this.sessionId = "";
      throw error;
    }
  }

  /** Starts a clean ACP conversation for one Magtar thread or Build request. */
  async resetSession(): Promise<void> {
    if (!this.connected) throw new Error("Connect OpenCode ACP before starting a conversation.");
    if (!this.sessionUsed && this.sessionId && this.sessionModel === this.preferredModel) {
      return;
    }
    await this.createSession();
  }

  async cancelPrompt(): Promise<void> {
    if (!this.connected || !this.sessionId || !this.transport) return;
    await this.transport.write({
      jsonrpc: "2.0",
      method: "session/cancel",
      params: { sessionId: this.sessionId },
    }).catch(() => undefined);
  }

  async prompt(text: string, onChunk?: (chunk: string) => void): Promise<string> {
    if (!this.connected || !this.sessionId) throw new Error("Connect OpenCode ACP before sending a prompt.");
    if (this.outputChunks) throw new Error("OpenCode is already working on another prompt.");

    this.outputChunks = [];
    this.outputChunkHandler = onChunk ?? null;
    this.lastPromptUpdateAt = Date.now();
    this.sessionUsed = true;
    const requestId = this.nextId;
    const sessionId = this.sessionId;
    let checking = false;
    const watchdogTimer = window.setInterval(() => {
      if (checking || !this.pending.has(requestId)) return;
      const idleMs = Date.now() - this.lastPromptUpdateAt;
      if (idleMs >= 60_000) {
        this.rejectPendingById(
          requestId,
          new Error(`OpenCode ACP stopped responding for ${this.preferredModel}. Try again or choose another model in Settings.`),
        );
        void this.cancelPrompt();
        return;
      }
      if (idleMs >= 6_000 && (this.outputChunks?.length ?? 0) === 0 && !isTauri() && import.meta.hot) {
        checking = true;
        void fetchSessionLogError(sessionId)
          .then((logError) => {
            if (!logError || !this.pending.has(requestId)) return;
            this.rejectPendingById(
              requestId,
              new Error(formatSessionFailureMessage(this.preferredModel, logError)),
            );
            void this.cancelPrompt();
          })
          .finally(() => {
            checking = false;
          });
      }
    }, 3_000);

    try {
      const result = await this.request(
        "session/prompt",
        { sessionId, prompt: [{ type: "text", text }] },
        180_000,
      );
      if (result.stopReason === "cancelled") throw new Error("OpenCode cancelled the prompt.");
      const output = this.outputChunks.join("").trim();
      if (!output) throw new Error("OpenCode returned no text. Check its selected model and provider configuration.");
      return output;
    } catch (error) {
      if (!isTauri() && import.meta.hot && error instanceof Error && /timed out/i.test(error.message)) {
        const logError = await fetchSessionLogError(sessionId);
        if (logError) {
          throw new Error(formatSessionFailureMessage(this.preferredModel, logError));
        }
      }
      throw error;
    } finally {
      window.clearInterval(watchdogTimer);
      this.outputChunks = null;
      this.outputChunkHandler = null;
    }
  }

  async disconnect(): Promise<void> {
    const transport = this.transport;
    this.disconnecting = true;
    this.connected = false;
    if (!transport) {
      this.disconnecting = false;
      return;
    }

    if (this.sessionId && this.sessionCloseSupported) {
      await this.request("session/close", { sessionId: this.sessionId }, 5_000).catch(() => undefined);
    }
    this.sessionId = "";
    this.workspacePath = "";
    this.failPending(new Error("OpenCode ACP disconnected."));
    await transport.stop().catch(() => undefined);
    this.transport = null;
    this.disconnecting = false;
  }

  private async createSession(): Promise<{ modeLabel: string; modelLabel: string; modelId: string; availableModels: string[] }> {
    if (this.sessionId && this.sessionCloseSupported) {
      await this.request("session/close", { sessionId: this.sessionId }, 5_000).catch(() => undefined);
    }
    this.sessionId = "";
    const session = await this.request("session/new", { cwd: this.workspacePath, mcpServers: [] });
    const sessionId = session.sessionId;
    if (typeof sessionId !== "string" || !sessionId) throw new Error("OpenCode ACP did not create a session.");
    this.sessionId = sessionId;
    try {
      const modeLabel = await this.selectPlanningMode(session);
      const { modelLabel, modelId, availableModels } = await this.selectPreferredModel(session);
      this.availableModels = availableModels;
      this.sessionModel = modelId;
      this.sessionUsed = false;
      return { modeLabel, modelLabel, modelId, availableModels };
    } catch (error) {
      this.sessionId = "";
      throw error;
    }
  }

  private handleExit(message: string): void {
    this.failPending(new Error(message));
    if (this.disconnecting) return;
    this.connected = false;
    this.sessionId = "";
    const transport = this.transport;
    this.transport = null;
    void transport?.stop().catch(() => undefined);
    this.onExit?.(message);
  }

  private async selectPlanningMode(session: RpcObject): Promise<string> {
    const configOptions = Array.isArray(session.configOptions) ? session.configOptions.map(asObject) : [];
    const modeOption = configOptions.find((option) => option.category === "mode" || option.id === "mode");
    const modeChoices = Array.isArray(modeOption?.options) ? modeOption.options.map(asObject) : [];
    const planChoice = modeChoices.find((option) => /plan|architect/i.test(`${String(option.value ?? "")} ${String(option.name ?? "")}`));
    if (modeOption && planChoice && typeof modeOption.id === "string" && typeof planChoice.value === "string") {
      await this.request("session/set_config_option", {
        sessionId: this.sessionId,
        configId: modeOption.id,
        value: planChoice.value,
      });
      return typeof planChoice.name === "string" ? planChoice.name : "Plan";
    }

    const modes = asObject(session.modes);
    const availableModes = Array.isArray(modes.availableModes) ? modes.availableModes.map(asObject) : [];
    const planMode = availableModes.find((mode) => /plan|architect/i.test(`${String(mode.id ?? "")} ${String(mode.name ?? "")}`));
    if (typeof planMode?.id === "string") {
      await this.request("session/set_mode", { sessionId: this.sessionId, modeId: planMode.id });
      return typeof planMode.name === "string" ? planMode.name : "Plan";
    }

    return "default mode · tool requests blocked";
  }

  private async selectPreferredModel(session: RpcObject): Promise<{ modelLabel: string; modelId: string; availableModels: string[] }> {
    const configOptions = Array.isArray(session.configOptions) ? session.configOptions.map(asObject) : [];
    const modelOption = configOptions.find((option) => option.category === "model" || option.id === "model");
    if (typeof modelOption?.id !== "string") {
      throw new Error("OpenCode ACP did not expose a model selector. Check your OpenCode installation.");
    }
    const choices = Array.isArray(modelOption.options) ? modelOption.options.map(asObject) : [];
    const availableModels = choices
      .map((option) => option.value)
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .sort((a, b) => {
        const aOpenCode = a.startsWith("opencode/") ? 0 : 1;
        const bOpenCode = b.startsWith("opencode/") ? 0 : 1;
        if (aOpenCode !== bOpenCode) return aOpenCode - bOpenCode;
        return a.localeCompare(b);
      });
    const selected = choices.find((option) => option.value === this.preferredModel)
      ?? choices.find((option) => option.value === DEFAULT_OPENCODE_MODEL);
    if (!selected || typeof selected.value !== "string") {
      throw new Error(`${this.preferredModel} is not available in this OpenCode session. Check \`opencode models\` or choose another model in Settings.`);
    }
    if (modelOption.currentValue !== selected.value) {
      await this.request("session/set_config_option", {
        sessionId: this.sessionId,
        configId: modelOption.id,
        value: selected.value,
      });
    }
    return {
      modelLabel: typeof selected.name === "string" ? selected.name : selected.value,
      modelId: selected.value,
      availableModels: availableModels.length ? availableModels : [selected.value],
    };
  }

  private async request(method: string, params: RpcObject, timeoutMs = 30_000): Promise<RpcObject> {
    if (!this.transport) throw new Error("OpenCode ACP transport is not running.");
    const id = this.nextId++;
    const response = new Promise<RpcObject>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`OpenCode ACP timed out while handling ${method}.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timeout });
    });
    try {
      await this.transport.write({ jsonrpc: "2.0", id, method, params });
    } catch (error) {
      const pending = this.pending.get(id);
      if (pending) {
        window.clearTimeout(pending.timeout);
        this.pending.delete(id);
        pending.reject(asError(error));
      }
    }
    return response;
  }

  private handleLine(line: string): void {
    let message: RpcMessage;
    try {
      message = JSON.parse(line) as RpcMessage;
    } catch {
      return;
    }

    if (message.method === "session/request_permission" && message.id !== undefined) {
      void this.rejectPermission(message).catch(() => undefined);
      return;
    }

    if (typeof message.id === "number") {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      window.clearTimeout(pending.timeout);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(formatRpcError(message.error)));
      else pending.resolve(asObject(message.result));
      return;
    }

    if (message.method === "session/update") {
      this.lastPromptUpdateAt = Date.now();
      const params = asObject(message.params);
      const update = asObject(params.update);
      if (update.sessionUpdate === "agent_message_chunk") {
        const content = asObject(update.content);
        if (typeof content.text === "string") {
          this.outputChunks?.push(content.text);
          this.outputChunkHandler?.(content.text);
        }
      } else if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
        this.onToolBlocked?.();
      }
    }
  }

  private async rejectPermission(message: RpcMessage): Promise<void> {
    const options = Array.isArray(message.params?.options) ? message.params.options.map(asObject) : [];
    const reject = options.find((option) => option.kind === "reject_once" || option.kind === "reject_always");
    const outcome = typeof reject?.optionId === "string"
      ? { outcome: "selected", optionId: reject.optionId }
      : { outcome: "cancelled" };
    await this.transport?.write({ jsonrpc: "2.0", id: message.id, result: { outcome } }).catch(() => undefined);
    this.onToolBlocked?.();
  }

  private rejectPendingById(id: number, error: Error): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    window.clearTimeout(pending.timeout);
    this.pending.delete(id);
    pending.reject(error);
  }

  private failPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      window.clearTimeout(pending.timeout);
      pending.reject(error);
      this.pending.delete(id);
    }
  }
}

class TauriAcpTransport implements AcpTransport {
  private unlisteners: Array<() => void> = [];

  async start(onLine: (line: string) => void, onExit: (message: string) => void): Promise<string> {
    this.unlisteners = await Promise.all([
      listen<string>("magtar://opencode-message", ({ payload }) => onLine(payload)),
      listen<string>("magtar://opencode-exit", ({ payload }) => onExit(payload)),
    ]);
    try {
      return await invoke<string>("opencode_acp_start");
    } catch (error) {
      this.unlisten();
      throw asError(error);
    }
  }

  write(payload: RpcObject): Promise<void> {
    return invoke("opencode_acp_write", { payload });
  }

  async stop(): Promise<void> {
    await invoke("opencode_acp_stop").catch(() => undefined);
    this.unlisten();
  }

  private unlisten(): void {
    for (const unlisten of this.unlisteners) unlisten();
    this.unlisteners = [];
  }
}

class ViteAcpTransport implements AcpTransport {
  private workspacePath = "";
  private callbacks: { onLine: (line: string) => void; onExit: (message: string) => void } | null = null;
  private hot = import.meta.hot;
  private requestId = "";
  private listeners: Array<{ event: string; handler: (data: any) => void }> = [];

  private addListener(event: string, handler: (data: any) => void): void {
    this.hot?.on(event, handler);
    this.listeners.push({ event, handler });
  }

  private clearListeners(): void {
    for (const { event, handler } of this.listeners) this.hot?.off(event, handler);
    this.listeners = [];
  }

  async start(onLine: (line: string) => void, onExit: (message: string) => void): Promise<string> {
    if (!this.hot) throw new Error("OpenCode ACP is available in the Magtar desktop app or local dev mode.");
    this.callbacks = { onLine, onExit };
    this.requestId = crypto.randomUUID();
    return new Promise<string>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        this.clearListeners();
        reject(new Error("Timed out starting the local OpenCode ACP process."));
      }, 10_000);
      const onStarted = (data: { requestId?: string; workspace?: string }) => {
        if (data.requestId !== this.requestId) return;
        window.clearTimeout(timeout);
        this.workspacePath = data.workspace ?? "";
        resolve(this.workspacePath);
      };
      const onError = (data: { requestId?: string; message?: string }) => {
        if (data.requestId !== this.requestId) return;
        window.clearTimeout(timeout);
        this.clearListeners();
        reject(new Error(data.message ?? "Could not start OpenCode ACP."));
      };
      this.addListener("magtar:opencode-started", onStarted);
      this.addListener("magtar:opencode-error", onError);
      this.addListener("magtar:opencode-line", (data: { line?: string }) => {
        if (data.line) this.callbacks?.onLine(data.line);
      });
      this.addListener("magtar:opencode-exit", () => this.callbacks?.onExit("OpenCode ACP closed its process."));
      this.hot?.send("magtar:opencode-start", { requestId: this.requestId });
    });
  }

  async write(payload: RpcObject): Promise<void> {
    if (!this.hot) throw new Error("Local OpenCode ACP bridge is unavailable.");
    this.hot.send("magtar:opencode-write", { payload });
  }

  async stop(): Promise<void> {
    this.hot?.send("magtar:opencode-stop", {});
    this.callbacks = null;
    this.clearListeners();
  }
}

function asObject(value: unknown): RpcObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RpcObject : {};
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function formatRpcError(error: { code?: number; message?: string; data?: unknown }): string {
  const base = error.message?.trim() || "OpenCode ACP returned an error.";
  const data = asObject(error.data);
  const service = typeof data.service === "string" ? data.service.trim() : "";
  const errorName = typeof data.errorName === "string" ? data.errorName.trim() : "";
  const extra = [service && `service: ${service}`, errorName].filter(Boolean).join(", ");
  return extra ? `${base} (${extra})` : base;
}

async function fetchSessionLogError(sessionId: string): Promise<string | null> {
  if (!sessionId) return null;
  try {
    const response = await fetch(`/__magtar/opencode-session-error?sessionId=${encodeURIComponent(sessionId)}`);
    if (!response.ok) return null;
    const payload = await response.json() as { found?: unknown; message?: unknown };
    return payload.found === true && typeof payload.message === "string" && payload.message.trim()
      ? payload.message.trim()
      : null;
  } catch {
    return null;
  }
}

function formatSessionFailureMessage(model: string, rawError: string): string {
  if (/free usage limit reached/i.test(rawError)) {
    return `OpenCode's free usage limit was reached for ${model}. Switch to a connected OpenCode Go/paid provider, or connect Ollama, LM Studio, or an API key in Settings.`;
  }
  return `OpenCode failed on ${model}: ${rawError}`;
}
