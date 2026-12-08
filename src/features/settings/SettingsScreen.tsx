import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_PROVIDER_PREFERENCES,
  type OpenAICompatibleSettings,
  type ProviderChoice,
} from "./provider-settings";
import "./settings-screen.css";

const DEFAULT_OPENCODE_MODEL = "opencode/big-pickle";

export interface SettingsScreenProps {
  selectedProvider: ProviderChoice;
  compatibleSettings: OpenAICompatibleSettings;
  apiKeyConfigured: boolean;
  desktopCredentialStore: boolean;
  credentialStoreNote?: string;
  openCodeConnected: boolean;
  openCodeBusy: boolean;
  openCodeLabel: string;
  openCodeNotice: string;
  openCodeModel?: string;
  openCodeModels?: string[];
  onBack(): void;
  onSelectProvider(provider: ProviderChoice): Promise<void> | void;
  onSaveCompatibleSettings(settings: OpenAICompatibleSettings): Promise<void>;
  onSaveApiKey(apiKey: string): Promise<void>;
  onRemoveApiKey(): Promise<void>;
  onTestCompatible(settings: OpenAICompatibleSettings): Promise<string>;
  onConnectOpenCode(): Promise<void>;
  onDisconnectOpenCode(): Promise<void>;
  onChangeOpenCodeModel?(model: string): void;
}

const LOCAL_ENDPOINT_PRESETS = [
  { label: "Ollama (11434)", endpoint: "http://127.0.0.1:11434/v1", defaultModel: "" },
  { label: "LM Studio (1234)", endpoint: "http://127.0.0.1:1234/v1", defaultModel: "" },
  { label: "llama.cpp (8001)", endpoint: "http://127.0.0.1:8001/v1", defaultModel: "inkling-2-mini-q4" },
] as const;

export function SettingsScreen(props: SettingsScreenProps) {
  const [form, setForm] = useState<OpenAICompatibleSettings>(props.compatibleSettings);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => setForm(props.compatibleSettings), [props.compatibleSettings]);

  const activeOpenCodeModel = props.openCodeModel?.trim() || DEFAULT_OPENCODE_MODEL;
  const openCodeModelOptions = useMemo(() => {
    const base = props.openCodeModels?.length
      ? props.openCodeModels.map((item) => item.trim()).filter(Boolean)
      : [DEFAULT_OPENCODE_MODEL];
    return Array.from(new Set([DEFAULT_OPENCODE_MODEL, activeOpenCodeModel, ...base]));
  }, [activeOpenCodeModel, props.openCodeModels]);

  const runAction = async (label: string, action: () => Promise<void>) => {
    setBusyAction(label);
    setNotice("");
    setError("");
    try {
      await action();
      if (label !== "test") setNotice("Settings saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "This settings action could not be completed.");
    } finally {
      setBusyAction("");
    }
  };

  const handleSelectOpenCode = () => runAction("select-opencode", async () => {
    await props.onSelectProvider("opencode-acp");
  });

  const handleSelectCompatible = () => runAction("select-compatible", async () => {
    await props.onSaveCompatibleSettings(form);
    await props.onSelectProvider("openai-compatible");
  });

  const handleSavePreferences = () => runAction("save", async () => {
    await props.onSaveCompatibleSettings(form);
  });

  const handleSaveKey = () => runAction("key", async () => {
    await props.onSaveApiKey(apiKeyDraft);
    setApiKeyDraft("");
  });

  const handleTest = () => runAction("test", async () => {
    const result = await props.onTestCompatible(form);
    setNotice(`Connection worked: ${result}`);
  });

  return (
    <section className="settings-screen" aria-labelledby="settings-title">
      <header className="settings-screen__header">
        <button type="button" className="settings-screen__back" onClick={props.onBack} aria-label="Back to workspace">
          <span aria-hidden="true">←</span> Back
        </button>
        <div>
          <p className="settings-screen__eyebrow">MAGTAR / PREFERENCES</p>
          <h1 id="settings-title">Settings</h1>
          <p className="settings-screen__intro">Choose how Magtar plans systems. Your saved model settings stay on this device.</p>
        </div>
      </header>

      <div className="settings-screen__content">
        <section className={`settings-provider-card ${props.selectedProvider === "opencode-acp" ? "is-active" : ""}`} aria-labelledby="settings-opencode-title">
          <div className="settings-provider-card__heading">
            <div>
              <p className="settings-screen__eyebrow">RECOMMENDED FOR TESTING</p>
              <h2 id="settings-opencode-title">OpenCode ACP</h2>
            </div>
            <div className="settings-provider-card__pills">
              {props.selectedProvider === "opencode-acp" && (
                <span className="settings-status is-selected">Active</span>
              )}
              <span className={`settings-status ${props.openCodeConnected ? "is-connected" : ""}`}>
                <span className="status-dot" aria-hidden="true" />
                {props.openCodeConnected ? "Connected" : "Not connected"}
              </span>
            </div>
          </div>
          <p>
            Starts OpenCode on this computer and selects <code>{activeOpenCodeModel}</code> for the current Magtar session.
            It uses the provider account already configured in OpenCode.
          </p>

          <div className="settings-opencode-model">
            <label htmlFor="settings-opencode-model">
              <span>OpenCode model</span>
              <select
                id="settings-opencode-model"
                value={activeOpenCodeModel}
                onChange={(event) => props.onChangeOpenCodeModel?.(event.target.value)}
                disabled={!props.onChangeOpenCodeModel || props.openCodeBusy || Boolean(busyAction)}
              >
                {openCodeModelOptions.map((modelOption) => (
                  <option key={modelOption} value={modelOption}>
                    {modelOption}
                  </option>
                ))}
              </select>
            </label>
            <small>
              {props.onChangeOpenCodeModel
                ? "Select the model used when OpenCode ACP plans workflows."
                : "Default OpenCode ACP model for this session."}
            </small>
          </div>

          {props.openCodeNotice && <p className="settings-provider-card__note">{props.openCodeNotice}</p>}
          <div className="settings-provider-card__actions">
            {props.openCodeConnected ? (
              <>
                <button type="button" onClick={() => void runAction("disconnect", props.onDisconnectOpenCode)} disabled={props.openCodeBusy || Boolean(busyAction)}>
                  {props.openCodeBusy || busyAction === "disconnect" ? "Disconnecting…" : "Disconnect"}
                </button>
                <button type="button" onClick={() => void handleSelectOpenCode()} disabled={Boolean(busyAction) || props.selectedProvider === "opencode-acp"}>
                  {props.selectedProvider === "opencode-acp" ? "Selected" : "Use OpenCode"}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="settings-primary"
                onClick={() => void runAction("connect", async () => {
                  await props.onConnectOpenCode();
                  if (props.selectedProvider !== "opencode-acp") {
                    await props.onSelectProvider("opencode-acp");
                  }
                })}
                disabled={props.openCodeBusy || Boolean(busyAction)}
              >
                {props.openCodeBusy || busyAction === "connect"
                  ? "Connecting…"
                  : props.selectedProvider === "opencode-acp"
                    ? "Connect OpenCode"
                    : "Connect & Use OpenCode"}
              </button>
            )}
            {props.openCodeConnected && <span className="settings-provider-card__model">{props.openCodeLabel}</span>}
          </div>
        </section>

        <section className={`settings-provider-card ${props.selectedProvider === "openai-compatible" ? "is-active" : ""}`} aria-labelledby="settings-compatible-title">
          <div className="settings-provider-card__heading">
            <div>
              <p className="settings-screen__eyebrow">LOCAL OR API-COMPATIBLE</p>
              <h2 id="settings-compatible-title">OpenAI-compatible model</h2>
            </div>
            <span className={`settings-status ${props.selectedProvider === "openai-compatible" ? "is-connected" : ""}`}>
              <span className="status-dot" aria-hidden="true" />
              {props.selectedProvider === "openai-compatible" ? "Selected" : "Optional"}
            </span>
          </div>
          <p>Use Ollama, LM Studio, or a compatible HTTPS endpoint. Local models need no API key. Remote endpoints require a key saved locally on this device.</p>

          <div className="settings-form-grid">
            <label>
              <span>API base URL</span>
              <input
                type="url"
                value={form.endpoint}
                onChange={(event) => setForm({ ...form, endpoint: event.target.value })}
                placeholder={DEFAULT_PROVIDER_PREFERENCES.openaiCompatible.endpoint}
                spellCheck={false}
                autoComplete="url"
              />
              <small>For example, http://127.0.0.1:11434/v1</small>
            </label>
            <label>
              <span>Model name</span>
              <input
                type="text"
                value={form.model}
                onChange={(event) => setForm({ ...form, model: event.target.value })}
                placeholder="For example, qwen2.5-coder:14b"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
          </div>

          <div className="settings-endpoint-presets" role="group" aria-label="Local endpoint presets">
            <span className="settings-endpoint-presets__label">Quick fill:</span>
            {LOCAL_ENDPOINT_PRESETS.map((preset) => {
              const isSelectedPreset = form.endpoint.trim().replace(/\/+$/, "") === preset.endpoint;
              return (
                <button
                  key={preset.endpoint}
                  type="button"
                  className={`settings-preset-pill${isSelectedPreset ? " is-active" : ""}`}
                  onClick={() => setForm({
                    ...form,
                    endpoint: preset.endpoint,
                    model: form.model.trim() ? form.model : preset.defaultModel,
                  })}
                  disabled={Boolean(busyAction)}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="settings-key-field">
            <label htmlFor="settings-api-key">API key</label>
            <div className="settings-key-field__row">
              <input
                id="settings-api-key"
                type="password"
                value={apiKeyDraft}
                onChange={(event) => setApiKeyDraft(event.target.value)}
                placeholder={props.apiKeyConfigured ? "Key saved locally on this device" : "Optional for local models"}
                autoComplete="new-password"
                disabled={!props.desktopCredentialStore}
              />
              <button type="button" onClick={() => void handleSaveKey()} disabled={!props.desktopCredentialStore || !apiKeyDraft.trim() || Boolean(busyAction)}>
                {busyAction === "key" ? "Saving…" : "Save key"}
              </button>
              {props.apiKeyConfigured && (
                <button type="button" onClick={() => void runAction("remove", props.onRemoveApiKey)} disabled={!props.desktopCredentialStore || Boolean(busyAction)}>
                  {busyAction === "remove" ? "Removing…" : "Remove"}
                </button>
              )}
            </div>
            <small>
              {props.credentialStoreNote
                ? props.credentialStoreNote
                : props.desktopCredentialStore
                  ? props.apiKeyConfigured
                    ? "A key is saved. Saved locally on this device (never in browser localStorage)."
                    : "Saved locally on this device (never in browser localStorage)."
                  : "API keys require Magtar Desktop or the local runtime. Browser preview supports local endpoints without a key."}
              {props.desktopCredentialStore && !props.credentialStoreNote && " Magtar sends this key only to your configured HTTPS endpoint; local model requests omit it."}
            </small>
          </div>

          <div className="settings-provider-card__actions">
            <button type="button" className="settings-primary" onClick={() => void handleSavePreferences()} disabled={Boolean(busyAction)}>
              {busyAction === "save" ? "Saving…" : "Save model settings"}
            </button>
            <button type="button" onClick={() => void handleTest()} disabled={Boolean(busyAction) || !form.model.trim()}>
              {busyAction === "test" ? "Checking…" : "Test connection"}
            </button>
            <button type="button" onClick={() => void handleSelectCompatible()} disabled={Boolean(busyAction) || !form.model.trim() || props.selectedProvider === "openai-compatible"}>
              {props.selectedProvider === "openai-compatible" ? "Selected" : "Use this model"}
            </button>
          </div>
        </section>

        {(notice || error) && (
          <p className={`settings-feedback ${error ? "is-error" : "is-success"}`} role={error ? "alert" : "status"}>
            {error || notice}
          </p>
        )}
      </div>
    </section>
  );
}
