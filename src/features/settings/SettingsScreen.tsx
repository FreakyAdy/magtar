import { useEffect, useState } from "react";
import {
  DEFAULT_PROVIDER_PREFERENCES,
  type OpenAICompatibleSettings,
  type ProviderChoice,
} from "./provider-settings";
import "./settings-screen.css";

export interface SettingsScreenProps {
  selectedProvider: ProviderChoice;
  compatibleSettings: OpenAICompatibleSettings;
  apiKeyConfigured: boolean;
  desktopCredentialStore: boolean;
  openCodeConnected: boolean;
  openCodeBusy: boolean;
  openCodeLabel: string;
  openCodeNotice: string;
  onBack(): void;
  onSelectProvider(provider: ProviderChoice): Promise<void> | void;
  onSaveCompatibleSettings(settings: OpenAICompatibleSettings): Promise<void>;
  onSaveApiKey(apiKey: string): Promise<void>;
  onRemoveApiKey(): Promise<void>;
  onTestCompatible(settings: OpenAICompatibleSettings): Promise<string>;
  onConnectOpenCode(): Promise<void>;
  onDisconnectOpenCode(): Promise<void>;
}

export function SettingsScreen(props: SettingsScreenProps) {
  const [form, setForm] = useState<OpenAICompatibleSettings>(props.compatibleSettings);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => setForm(props.compatibleSettings), [props.compatibleSettings]);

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
            <span className={`settings-status ${props.openCodeConnected ? "is-connected" : ""}`}>
              {props.openCodeConnected ? "Connected" : "Not connected"}
            </span>
          </div>
          <p>Starts OpenCode on this computer and selects Big Pickle for the current Magtar session. It uses the provider account already configured in OpenCode.</p>
          {props.openCodeNotice && <p className="settings-provider-card__note">{props.openCodeNotice}</p>}
          <div className="settings-provider-card__actions">
            {props.openCodeConnected ? (
              <button type="button" onClick={() => void runAction("disconnect", props.onDisconnectOpenCode)} disabled={props.openCodeBusy || Boolean(busyAction)}>
                {props.openCodeBusy || busyAction === "disconnect" ? "Disconnecting…" : "Disconnect"}
              </button>
            ) : (
              <button type="button" className="settings-primary" onClick={() => void runAction("connect", props.onConnectOpenCode)} disabled={props.openCodeBusy || Boolean(busyAction)}>
                {props.openCodeBusy || busyAction === "connect" ? "Connecting…" : "Connect OpenCode"}
              </button>
            )}
            <button type="button" onClick={() => void props.onSelectProvider("opencode-acp")} disabled={!props.openCodeConnected || busyAction !== "" || props.selectedProvider === "opencode-acp"}>
              {props.selectedProvider === "opencode-acp" ? "Selected" : "Use OpenCode"}
            </button>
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
              {props.selectedProvider === "openai-compatible" ? "Selected" : "Optional"}
            </span>
          </div>
          <p>Use Ollama, LM Studio, or a compatible HTTPS endpoint. Local models need no API key. Remote endpoints require a key saved in the desktop credential store.</p>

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

          <div className="settings-key-field">
            <label htmlFor="settings-api-key">API key</label>
            <div className="settings-key-field__row">
              <input
                id="settings-api-key"
                type="password"
                value={apiKeyDraft}
                onChange={(event) => setApiKeyDraft(event.target.value)}
                placeholder={props.apiKeyConfigured ? "Key saved in this device’s credential store" : "Optional for local models"}
                autoComplete="new-password"
                disabled={!props.desktopCredentialStore}
              />
              <button type="button" onClick={() => void handleSaveKey()} disabled={!props.desktopCredentialStore || !apiKeyDraft.trim() || Boolean(busyAction)}>
                {busyAction === "key" ? "Saving…" : "Save key"}
              </button>
              {props.apiKeyConfigured && <button type="button" onClick={() => void runAction("remove", props.onRemoveApiKey)} disabled={!props.desktopCredentialStore || Boolean(busyAction)}>
                {busyAction === "remove" ? "Removing…" : "Remove"}
              </button>}
            </div>
            <small>
              {props.desktopCredentialStore
                ? props.apiKeyConfigured ? "A key is saved. Magtar never displays or stores it in app settings." : "Saved to the operating system credential store. It is never written to browser storage."
                : "API keys require Magtar Desktop. Browser preview supports local endpoints without a key."}
              {props.desktopCredentialStore && " Magtar sends this key only to your configured HTTPS endpoint; local model requests omit it."}
            </small>
          </div>

          <div className="settings-provider-card__actions">
            <button type="button" className="settings-primary" onClick={() => void handleSavePreferences()} disabled={Boolean(busyAction)}>
              {busyAction === "save" ? "Saving…" : "Save model settings"}
            </button>
            <button type="button" onClick={() => void handleTest()} disabled={Boolean(busyAction) || !form.model.trim()}>
              {busyAction === "test" ? "Checking…" : "Test connection"}
            </button>
            <button type="button" onClick={() => void props.onSelectProvider("openai-compatible")} disabled={Boolean(busyAction) || !form.model.trim() || props.selectedProvider === "openai-compatible"}>
              {props.selectedProvider === "openai-compatible" ? "Selected" : "Use this model"}
            </button>
          </div>
        </section>

        {(notice || error) && <p className={`settings-feedback ${error ? "is-error" : "is-success"}`} role={error ? "alert" : "status"}>{error || notice}</p>}
      </div>
    </section>
  );
}
