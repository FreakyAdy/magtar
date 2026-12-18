import { useEffect, useState, type ReactNode } from "react";
import { ChatHistoryPanel } from "../features/chat/ChatHistoryPanel";
import type { ChatThreadSummary } from "../features/chat/chat-history";
import "./app-shell.css";

export type AppSection = "chat" | "build" | "systems" | "activity" | "schedules" | "settings";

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
  activeScheduleCount?: number;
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
  onNewWorkflow?(): void;
}

function formatAcpBadgeLabel(label?: string): string {
  const trimmed = label?.trim() || "Ready";
  const short = trimmed.includes("/") ? trimmed.split("/").slice(1).join("/") : trimmed;
  return `ACP · ${short}`;
}

const SECTION_LABELS: Record<AppSection, string> = {
  chat: "Chat",
  build: "Build",
  systems: "Systems",
  activity: "Activity",
  schedules: "Schedules",
  settings: "Settings",
};

function MagtarEmblem() {
  return (
    <span className="brand-glyph" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path
          d="M2.5 12V4L8 8.75L13.5 4V12"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="8" cy="12" r="1.25" fill="currentColor" />
      </svg>
    </span>
  );
}

function NavIcon({ section }: { section: AppSection }) {
  switch (section) {
    case "chat":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M2.75 3.75C2.75 3.06 3.31 2.5 4 2.5H12C12.69 2.5 13.25 3.06 13.25 3.75V9.75C13.25 10.44 12.69 11 12 11H6.25L3.25 13.5V11H4C3.31 11 2.75 10.44 2.75 9.75V3.75Z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "build":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="4" cy="4" r="1.75" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="12" cy="4" r="1.75" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="8" cy="12" r="1.75" stroke="currentColor" strokeWidth="1.4" />
          <path d="M5.4 5.1L6.9 10.5M10.6 5.1L9.1 10.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case "systems":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="2.5" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="2.5" y="9" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="9" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "activity":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
          <path d="M8 5V8.25L10.25 9.75" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "schedules":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.5" y="3.5" width="11" height="10" rx="1.75" stroke="currentColor" strokeWidth="1.4" />
          <path d="M5.25 2V4.5M10.75 2V4.5M2.5 6.75H13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="10.25" cy="10" r="1" fill="currentColor" />
        </svg>
      );
    case "settings":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="2.25" stroke="currentColor" strokeWidth="1.4" />
          <path
            d="M8 2.25V3.5M8 12.5V13.75M2.25 8H3.5M12.5 8H13.75M3.93 3.93L4.82 4.82M11.18 11.18L12.07 12.07M12.07 3.93L11.18 4.82M4.82 11.18L3.93 12.07"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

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
  activeScheduleCount = 0,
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
  onNewWorkflow,
}: AppShellProps) {
  const [desktopRailCollapsed, setDesktopRailCollapsed] = useState(false);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [buildExpanded, setBuildExpanded] = useState(false);

  const history = Array.isArray(chatThreads) ? chatThreads : [];
  const drawerOpen = mobileRailOpen || (section === "chat" && chatHistoryOpen);

  const closeDrawer = () => {
    setMobileRailOpen(false);
    if (chatHistoryOpen) {
      onCloseChatHistory();
    }
  };

  useEffect(() => {
    if (!drawerOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeDrawer();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [drawerOpen, chatHistoryOpen]);

  const handleNavSection = (nextSection: AppSection) => {
    closeDrawer();
    if (nextSection === "settings") {
      onOpenSettings();
      return;
    }
    onSectionChange(nextSection);
  };

  const handleSelectWorkflow = (systemId: string) => {
    closeDrawer();
    onSelectSystem(systemId);
  };

  const handleNewWorkflowClick = () => {
    closeDrawer();
    if (onNewWorkflow) {
      onNewWorkflow();
    } else {
      onSectionChange("build");
    }
  };

  const isLocalProviderActive = selectedProvider === "openai-compatible" && Boolean(localModelLabel?.trim());
  const isProviderConnected = isLocalProviderActive || openCodeConnected;
  const providerStatusText = isLocalProviderActive
    ? `Local · ${localModelLabel?.trim()}`
    : openCodeConnected
      ? formatAcpBadgeLabel(openCodeLabel)
      : openCodeBusy
        ? "Connecting…"
        : "Connect OpenCode";

  const canQuickConnect = !isLocalProviderActive && !openCodeConnected && Boolean(onQuickConnectOpenCode);

  const handleFooterProviderClick = () => {
    closeDrawer();
    if (canQuickConnect && onQuickConnectOpenCode) {
      onQuickConnectOpenCode();
      return;
    }
    onOpenSettings();
  };

  const workspaceSubtitle = section === "build" && systemName && systemName !== "New system"
    ? `${systemName} · ${systemStatus}`
    : "Local Workspace";

  return (
    <div
      className="app-shell"
      data-mode={section}
      data-history-open={chatHistoryOpen ? "true" : "false"}
      data-mobile-rail-open={mobileRailOpen ? "true" : "false"}
      data-rail-collapsed={desktopRailCollapsed ? "true" : "false"}
    >
      <header className="mobile-topbar">
        <div className="mobile-topbar__left">
          <button
            type="button"
            className="mobile-menu-button"
            onClick={() => {
              if (drawerOpen) {
                closeDrawer();
              } else {
                setMobileRailOpen(true);
              }
            }}
            aria-label={drawerOpen ? "Close workspace navigation" : "Open workspace navigation"}
            aria-expanded={drawerOpen}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M2.5 4.25H13.5M2.5 8H13.5M2.5 11.75H13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
          <a
            className="brand-mark"
            href="#chat"
            aria-label="Magtar home"
            onClick={(event) => {
              event.preventDefault();
              handleNavSection("chat");
            }}
          >
            <MagtarEmblem />
            <span className="brand-word">Magtar</span>
          </a>
        </div>
        <span className="mobile-section-pill">{SECTION_LABELS[section]}</span>
      </header>

      <div className="workspace-frame">
        <aside
          className={`systems-rail${section === "chat" ? " systems-rail--chat" : ""}${drawerOpen ? " is-open" : ""}`}
          aria-label="Workspace navigation"
        >
          <div className="rail-brand">
            <a
              className="brand-mark"
              href="#chat"
              aria-label="Magtar home"
              onClick={(event) => {
                event.preventDefault();
                handleNavSection("chat");
              }}
            >
              <MagtarEmblem />
              <span className="brand-word">Magtar</span>
            </a>
            <button
              type="button"
              className="rail-toggle"
              onClick={() => setDesktopRailCollapsed((collapsed) => !collapsed)}
              aria-label={desktopRailCollapsed ? "Show workspace sidebar" : "Hide workspace sidebar"}
              aria-expanded={!desktopRailCollapsed}
              title={desktopRailCollapsed ? "Show sidebar" : "Hide sidebar"}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M9.5 3.75L5.25 8L9.5 12.25M12.75 3.75L8.5 8L12.75 12.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>

          <nav className="rail-nav" aria-label="Primary sections">
            <button
              type="button"
              className={`rail-link${section === "chat" ? " is-active" : ""}`}
              aria-current={section === "chat" ? "page" : undefined}
              onClick={() => handleNavSection("chat")}
            >
              <span className="rail-link__glyph"><NavIcon section="chat" /></span>
              <span className="rail-link__label">Chat</span>
            </button>

            <div className="rail-nav__group">
              <button
                type="button"
                className={`rail-link${section === "build" ? " is-active" : ""}`}
                aria-current={section === "build" ? "page" : undefined}
                onClick={() => handleNavSection("build")}
              >
                <span className="rail-link__glyph"><NavIcon section="build" /></span>
                <span className="rail-link__label">Build</span>
              </button>
              {savedSystems.length > 0 && (
                <button
                  type="button"
                  className={`rail-nav__chevron${buildExpanded ? " is-expanded" : ""}`}
                  aria-expanded={buildExpanded}
                  aria-label={buildExpanded ? "Collapse saved workflows" : "Expand saved workflows"}
                  onClick={() => setBuildExpanded((expanded) => !expanded)}
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M4.5 6L8 9.5L11.5 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
            </div>

            {buildExpanded && savedSystems.length > 0 && (
              <ul className="rail-sublist" aria-label="Saved workflows">
                {savedSystems.map((system) => (
                  <li key={system.id}>
                    <button
                      type="button"
                      className={`rail-sublink${selectedSystemId === system.id ? " is-selected" : ""}`}
                      aria-current={selectedSystemId === system.id ? "true" : undefined}
                      onClick={() => handleSelectWorkflow(system.id)}
                      title={system.name}
                    >
                      <span className="rail-sublink__dot" aria-hidden="true" />
                      <span className="rail-sublink__name">{system.name}</span>
                      <span className="rail-sublink__version">v{system.version}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <button
              type="button"
              className={`rail-link${section === "systems" ? " is-active" : ""}`}
              aria-current={section === "systems" ? "page" : undefined}
              onClick={() => handleNavSection("systems")}
            >
              <span className="rail-link__glyph"><NavIcon section="systems" /></span>
              <span className="rail-link__label">Systems</span>
            </button>

            <button
              type="button"
              className={`rail-link${section === "activity" ? " is-active" : ""}`}
              aria-current={section === "activity" ? "page" : undefined}
              onClick={() => handleNavSection("activity")}
            >
              <span className="rail-link__glyph"><NavIcon section="activity" /></span>
              <span className="rail-link__label">Activity</span>
            </button>

            <button
              type="button"
              className={`rail-link${section === "schedules" ? " is-active" : ""}`}
              aria-current={section === "schedules" ? "page" : undefined}
              onClick={() => handleNavSection("schedules")}
            >
              <span className="rail-link__glyph"><NavIcon section="schedules" /></span>
              <span className="rail-link__label">Schedules</span>
              {activeScheduleCount > 0 && (
                <span className="rail-link__badge" aria-label={`${activeScheduleCount} active schedules`}>
                  {activeScheduleCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className={`rail-link${section === "settings" ? " is-active" : ""}`}
              aria-current={section === "settings" ? "page" : undefined}
              onClick={() => handleNavSection("settings")}
            >
              <span className="rail-link__glyph"><NavIcon section="settings" /></span>
              <span className="rail-link__label">Settings</span>
            </button>
          </nav>

          <div className="rail-context">
            {section === "chat" ? (
              <ChatHistoryPanel
                threads={history}
                activeThreadId={activeChatThreadId}
                onNewChat={() => {
                  closeDrawer();
                  onNewChat();
                }}
                onSelectThread={(threadId) => {
                  closeDrawer();
                  onSelectChat(threadId);
                }}
                onDeleteThread={onDeleteChat}
              />
            ) : (
              <div className="rail-section rail-section--systems">
                <div className="rail-heading">
                  <span>WORKFLOWS / SYSTEMS</span>
                  {savedSystems.length > 0 && (
                    <span className="rail-heading__count">{String(savedSystems.length).padStart(2, "0")}</span>
                  )}
                </div>
                {savedSystems.length === 0 ? (
                  <p className="rail-empty">Saved workflows and systems appear here.</p>
                ) : (
                  <ul className="system-list">
                    {savedSystems.map((system) => (
                      <li
                        key={system.id}
                        className={onDuplicateSystem ? "system-list__item system-list__item--duplicable" : "system-list__item"}
                      >
                        <button
                          className={`system-row${selectedSystemId === system.id ? " is-selected" : ""}`}
                          type="button"
                          aria-current={selectedSystemId === system.id ? "true" : undefined}
                          onClick={() => handleSelectWorkflow(system.id)}
                        >
                          <span className="system-row__name">{system.name}</span>
                          <span className="system-row__meta">v{system.version} · {system.status}</span>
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
            )}
          </div>

          <div className="rail-footer">
            <button
              type="button"
              className={`rail-provider-card${isProviderConnected ? " is-connected" : ""}`}
              onClick={handleFooterProviderClick}
              disabled={canQuickConnect && openCodeBusy}
              title={canQuickConnect ? "Connect OpenCode ACP in one click" : "Open model and provider settings"}
            >
              <span className="rail-provider-card__avatar" aria-hidden="true">M</span>
              <span className="rail-provider-card__info">
                <span className="rail-provider-card__title" title={workspaceSubtitle}>{workspaceSubtitle}</span>
                <span className="rail-provider-card__status">
                  <span className="rail-provider-card__dot" aria-hidden="true" />
                  <span className="rail-provider-card__status-text">{providerStatusText}</span>
                </span>
              </span>
            </button>

            <button
              type="button"
              className="rail-new-workflow primary-action"
              onClick={handleNewWorkflowClick}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 3.25V12.75M3.25 8H12.75" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
              </svg>
              <span>New workflow</span>
            </button>
          </div>
        </aside>

        {desktopRailCollapsed && (
          <button
            type="button"
            className="rail-expand-edge"
            onClick={() => setDesktopRailCollapsed(false)}
            aria-label="Show workspace sidebar"
            aria-expanded={false}
            title="Show workspace sidebar"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M6.5 3.75L10.75 8L6.5 12.25M3.25 3.75L7.5 8L3.25 12.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}

        {drawerOpen && (
          <button
            className="rail-backdrop"
            type="button"
            aria-label="Close workspace navigation"
            onClick={closeDrawer}
          />
        )}

        <main className="main-surface" id="main-content" aria-label={`${section} workspace`}>
          {children}
        </main>
      </div>
    </div>
  );
}
