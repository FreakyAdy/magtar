import { useState, type ReactNode } from "react";
import { ChatHistoryPanel } from "../features/chat/ChatHistoryPanel";
import type { ChatThreadSummary } from "../features/chat/chat-history";
import "./app-shell.css";

export type AppSection = "chat" | "build" | "systems" | "activity" | "settings";

export interface SavedSystemSummary {
  id: string;
  name: string;
  status: string;
  version: number;
}

export interface AppShellProps {
  section: AppSection;
  systemName: string;
  systemStatus: string;
  savedSystems: SavedSystemSummary[];
  selectedSystemId?: string;
  chatHistoryOpen: boolean;
  chatThreads: ChatThreadSummary[];
  activeChatThreadId: string | null;
  selectedProvider?: "opencode-acp" | "openai-compatible";
  localModelLabel?: string;
  openCodeConnected?: boolean;
  openCodeBusy?: boolean;
  openCodeLabel?: string;
  children: ReactNode;
  onSectionChange(section: AppSection): void;
  onOpenSettings(): void;
  onQuickConnectOpenCode?(): void;
  onSelectSystem(systemId: string): void;
  onCloseChatHistory(): void;
  onNewChat(): void;
  onSelectChat(threadId: string): void;
  onDeleteChat?(threadId: string): void;
  onDuplicateSystem?(systemId: string): void;
}

function formatAcpBadgeLabel(label?: string): string {
  const trimmed = label?.trim() || "Ready";
  const short = trimmed.includes("/") ? trimmed.split("/").slice(1).join("/") : trimmed;
  return `ACP · ${short}`;
}

const primarySections: Array<{ id: AppSection; label: string }> = [
  { id: "chat", label: "Chat" },
  { id: "build", label: "Build" },
  { id: "systems", label: "Systems" },
];

export function AppShell({
  section,
  systemName,
  systemStatus,
  savedSystems,
  selectedSystemId,
  chatHistoryOpen,
  chatThreads,
  activeChatThreadId,
  selectedProvider = "opencode-acp",
  localModelLabel,
  openCodeConnected = false,
  openCodeBusy = false,
  openCodeLabel,
  children,
  onSectionChange,
  onOpenSettings,
  onQuickConnectOpenCode,
  onSelectSystem,
  onCloseChatHistory,
  onNewChat,
  onSelectChat,
  onDeleteChat,
  onDuplicateSystem,
}: AppShellProps) {
  const [desktopRailCollapsed, setDesktopRailCollapsed] = useState(false);
  const history = Array.isArray(chatThreads) ? chatThreads : [];
  return (
    <div
      className="app-shell"
      data-mode={section}
      data-history-open={chatHistoryOpen ? "true" : "false"}
      data-rail-collapsed={desktopRailCollapsed ? "true" : "false"}
    >
      <header className="topbar">
        <div className="topbar__brand">
          <a className="brand-mark" href="#chat" aria-label="Magtar home" onClick={(event) => {
            event.preventDefault();
            onSectionChange("chat");
          }}>
            <span className="brand-glyph" aria-hidden="true">M</span>
            <span className="brand-word">MAGTAR</span>
          </a>
          <button
            type="button"
            className="rail-toggle"
            onClick={() => setDesktopRailCollapsed((collapsed) => !collapsed)}
            aria-label={desktopRailCollapsed ? "Show workspace sidebar" : "Hide workspace sidebar"}
            aria-expanded={!desktopRailCollapsed}
            title={desktopRailCollapsed ? "Show sidebar" : "Hide sidebar"}
          >
            <span aria-hidden="true">{desktopRailCollapsed ? "»" : "«"}</span>
          </button>
        </div>

        <div className="topbar__main">
          <div className="topbar__spacer" aria-hidden="true" />
          <nav className="primary-nav" aria-label="Primary sections">
            {primarySections.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`primary-nav__item${section === item.id ? " is-active" : ""}`}
                aria-current={section === item.id ? "page" : undefined}
                onClick={() => onSectionChange(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="topbar__actions">
            {section === "build" && systemName !== "New system" && (
              <div className="workspace-identity" aria-live="polite">
                <span className="workspace-identity__label">SYSTEM</span>
                <span className="workspace-identity__name">{systemName}</span>
                <span className={`status-chip status-chip--${systemStatus.toLowerCase().replaceAll(" ", "-")}`}>
                  <span className="status-chip__dot" aria-hidden="true" />
                  {systemStatus}
                </span>
              </div>
            )}
            {selectedProvider === "openai-compatible" && localModelLabel?.trim() ? (
              <button
                className="acp-quick-button is-connected"
                type="button"
                onClick={onOpenSettings}
                title={`Local/API model active (${localModelLabel.trim()}). Click to manage in Settings.`}
              >
                <span className="acp-quick-button__dot" aria-hidden="true" />
                <span className="acp-quick-button__text">{`Local · ${localModelLabel.trim()}`}</span>
              </button>
            ) : onQuickConnectOpenCode && (
              openCodeConnected ? (
                <button
                  className="acp-quick-button is-connected"
                  type="button"
                  onClick={onOpenSettings}
                  title={`OpenCode ACP connected (${openCodeLabel || "Ready"}). Click to switch model or provider.`}
                >
                  <span className="acp-quick-button__dot" aria-hidden="true" />
                  <span className="acp-quick-button__text">{formatAcpBadgeLabel(openCodeLabel)}</span>
                </button>
              ) : (
                <button
                  className="acp-quick-button"
                  type="button"
                  onClick={onQuickConnectOpenCode}
                  disabled={openCodeBusy}
                  title="Connect OpenCode ACP in one click"
                >
                  <span className="acp-quick-button__dot" aria-hidden="true" />
                  <span className="acp-quick-button__text">{openCodeBusy ? "Connecting…" : "Connect OpenCode"}</span>
                </button>
              )
            )}
            <button className="settings-button" type="button" onClick={onOpenSettings} aria-label="Open Settings">
              <span aria-hidden="true">⚙</span>
              Settings
            </button>
          </div>
        </div>
      </header>

      <div className="workspace-frame">
        <aside className={`systems-rail${section === "chat" ? ` systems-rail--chat${chatHistoryOpen ? " is-open" : ""}` : ""}`} aria-label="Workspace navigation">
          {section === "chat" ? (
            <>
              <ChatHistoryPanel
                threads={history}
                activeThreadId={activeChatThreadId}
                onNewChat={onNewChat}
                onSelectThread={onSelectChat}
                onDeleteThread={onDeleteChat}
              />
              <button className="rail-link" type="button" onClick={() => onSectionChange("activity")}>
                <span className="rail-link__glyph" aria-hidden="true">◷</span>
                Activity
              </button>
            </>
          ) : (
            <>
              <div className="rail-section">
                <div className="rail-heading"><span>WORKSPACE</span></div>
                <button
                  type="button"
                  className={`rail-link${section === "activity" ? " is-active" : ""}`}
                  aria-current={section === "activity" ? "page" : undefined}
                  onClick={() => onSectionChange("activity")}
                >
                  <span className="rail-link__glyph" aria-hidden="true">◷</span>
                  Activity
                </button>
              </div>

              <div className="rail-section rail-section--systems">
                <div className="rail-heading">
                  <span>SYSTEMS</span>
                </div>
                {savedSystems.length === 0 ? (
                  <p className="rail-empty">Saved systems <br />appear here.</p>
                ) : (
                  <ul className="system-list">
                    {savedSystems.map((system) => (
                      <li key={system.id} className={onDuplicateSystem ? "system-list__item system-list__item--duplicable" : "system-list__item"}>
                        <button
                          className={`system-row${selectedSystemId === system.id ? " is-selected" : ""}`}
                          type="button"
                          aria-current={selectedSystemId === system.id ? "true" : undefined}
                          onClick={() => onSelectSystem(system.id)}
                        >
                          <span className="system-row__name">{system.name}</span>
                          <span className="system-row__meta">V{system.version} · {system.status}</span>
                        </button>
                        {onDuplicateSystem && (
                          <button
                            className="system-row__duplicate"
                            type="button"
                            aria-label={`Duplicate ${system.name}`}
                            title={`Duplicate ${system.name}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              onDuplicateSystem(system.id);
                            }}
                          >
                            <span aria-hidden="true">⧉</span>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

        </aside>
        {section === "chat" && chatHistoryOpen && (
          <button className="chat-history-backdrop" type="button" aria-label="Close chat history" onClick={onCloseChatHistory} />
        )}

        <main className="main-surface" id="main-content" aria-label={`${section} workspace`}>
          {children}
        </main>
      </div>

    </div>
  );
}
