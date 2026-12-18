import { useEffect, useState, type FormEvent } from "react";
import type { RunAggregate, Schedule, System } from "../../domain/contracts";
import type { RunImprovementSuggestion } from "../opencode/workflow-modifier";
import "./systems-workspace.css";

export type KeepRunningCadence = "15m" | "1h" | "daily";

export interface SystemChatEntry {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  status?: "complete" | "error";
  upgradeProposal?: {
    explanation: string;
    applied?: boolean;
  };
}

export interface SystemsWorkspaceProps {
  systems: System[];
  selectedSystemId: string | null;
  latestRun?: RunAggregate;
  schedulesBySystemId: Record<string, Schedule | undefined>;
  runningSystemId: string | null;
  chatBySystemId: Record<string, SystemChatEntry[]>;
  chatBusy: boolean;
  improvements: RunImprovementSuggestion[];
  analyzingImprovements: boolean;
  onSelectSystem(systemId: string): void;
  onRunNow(systemId: string): void | Promise<void>;
  onToggleKeepRunning(systemId: string, cadence: KeepRunningCadence): void | Promise<void>;
  onStopSystem(systemId: string): void | Promise<void>;
  onOpenInBuild(systemId: string): void;
  onSendChat(systemId: string, prompt: string): void | Promise<void>;
  onSuggestUpgrades(systemId: string): void | Promise<void>;
  onApplyUpgrade(systemId: string, suggestion: RunImprovementSuggestion): void | Promise<void>;
}

export function SystemsWorkspace({
  systems,
  selectedSystemId,
  latestRun,
  schedulesBySystemId,
  runningSystemId,
  chatBySystemId,
  chatBusy,
  improvements,
  analyzingImprovements,
  onSelectSystem,
  onRunNow,
  onToggleKeepRunning,
  onStopSystem,
  onOpenInBuild,
  onSendChat,
  onSuggestUpgrades,
  onApplyUpgrade,
}: SystemsWorkspaceProps) {
  const [cadence, setCadence] = useState<KeepRunningCadence>("1h");
  const [draft, setDraft] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [appliedIds, setAppliedIds] = useState<string[]>([]);

  const selectedSystem = systems.find((item) => item.id === selectedSystemId) ?? systems[0] ?? null;
  const scopedLatestRun = latestRun && selectedSystem && latestRun.run.systemId === selectedSystem.id
    ? latestRun
    : undefined;
  const scopedImprovements = scopedLatestRun ? improvements : [];

  useEffect(() => {
    setAppliedIds([]);
  }, [selectedSystem?.id, scopedLatestRun?.run.id]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredSystems = normalizedQuery
    ? systems.filter((item) =>
        item.name.toLowerCase().includes(normalizedQuery) || item.goal.toLowerCase().includes(normalizedQuery),
      )
    : systems;
  const activeSchedule = selectedSystem ? schedulesBySystemId[selectedSystem.id] : undefined;
  const isKeepingRunning = Boolean(activeSchedule && activeSchedule.state === "active");
  const isRunning = Boolean(selectedSystem && runningSystemId === selectedSystem.id);
  const messages = selectedSystem ? (chatBySystemId[selectedSystem.id] ?? []) : [];
  const briefArtifact = scopedLatestRun?.artifacts.find((item) => item.kind === "research-brief") ?? scopedLatestRun?.artifacts[0];
  const rawBriefContent = briefArtifact?.content;
  const markdownText = typeof rawBriefContent === "string"
    ? rawBriefContent
    : rawBriefContent && typeof rawBriefContent === "object" && !Array.isArray(rawBriefContent) && typeof (rawBriefContent as { markdown?: unknown }).markdown === "string"
      ? (rawBriefContent as { markdown: string }).markdown
      : rawBriefContent !== undefined
        ? JSON.stringify(rawBriefContent, null, 2)
        : "";
  const richestListArtifact = scopedLatestRun?.artifacts
    .filter((item) => Array.isArray(item.content) && item.content.length > 0)
    .sort((a, b) => (Array.isArray(b.content) ? b.content.length : 0) - (Array.isArray(a.content) ? a.content.length : 0))[0];
  const fetchedItemsDigest = Array.isArray(richestListArtifact?.content)
    ? richestListArtifact.content.slice(0, 8).map((entry, idx) => {
        const rec = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
        return `${idx + 1}. ${String(rec.title ?? "Untitled")}${rec.url ? ` — ${String(rec.url)}` : ""}`;
      }).join("\n")
    : "";
  const briefText = [markdownText, fetchedItemsDigest ? `\nFetched records (${richestListArtifact?.title ?? "source"}):\n${fetchedItemsDigest}` : ""]
    .filter(Boolean)
    .join("\n");

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const prompt = draft.trim();
    if (!prompt || !selectedSystem || chatBusy) return;
    setDraft("");
    await onSendChat(selectedSystem.id, prompt);
  };

  return (
    <section className="systems-workspace" aria-labelledby="systems-heading">
      <aside className="systems-workspace__list" aria-label="Saved systems">
        <div className="systems-workspace__list-header">
          <h1 id="systems-heading">Systems</h1>
          <span className="systems-workspace__count">{String(systems.length).padStart(2, "0")}</span>
        </div>
        {systems.length > 0 && (
          <div className="systems-workspace__search">
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Filter systems…"
              aria-label="Filter saved systems"
            />
          </div>
        )}
        {systems.length === 0 ? (
          <p className="systems-workspace__empty-list">
            No saved systems yet. Create and save a workflow in <strong>Build</strong> to run and monitor it here.
          </p>
        ) : filteredSystems.length === 0 ? (
          <p className="systems-workspace__empty-list">
            No systems match &ldquo;{searchQuery.trim()}&rdquo;.
          </p>
        ) : (
          <ul className="systems-workspace__items">
            {filteredSystems.map((system) => {
              const schedule = schedulesBySystemId[system.id];
              const keeping = Boolean(schedule && schedule.state === "active");
              const running = runningSystemId === system.id;
              const isLive = running || keeping;
              const statusLabel = running ? "Running" : keeping ? "Active" : system.status;
              return (
                <li key={system.id}>
                  <button
                    type="button"
                    className={`systems-workspace__item${selectedSystem?.id === system.id ? " is-selected" : ""}`}
                    onClick={() => onSelectSystem(system.id)}
                  >
                    <div className="systems-workspace__item-top">
                      <span className="systems-workspace__item-title-wrap">
                        {isLive && <span className="systems-workspace__live-dot" aria-hidden="true" />}
                        <span className="systems-workspace__item-name">{system.name}</span>
                      </span>
                      <span className={`systems-workspace__badge${isLive ? " is-live" : ""}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <span className="systems-workspace__item-meta">
                      v{system.version} · {system.workflow.nodes.length} steps
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      <div className="systems-workspace__main">
        {!selectedSystem ? (
          <div className="systems-workspace__blank">
            <h2>Select or build a system</h2>
            <p>Saved orchestrations appear here so you can keep them running, inspect updates, chat with their outputs, and apply AI upgrades.</p>
          </div>
        ) : (
          <>
            <header className="systems-workspace__header">
              <div className="systems-workspace__title-block">
                <div className="systems-workspace__title-row">
                  <h2>{selectedSystem.name}</h2>
                  <span className="systems-workspace__version">v{selectedSystem.version}</span>
                  {(isRunning || isKeepingRunning) && (
                    <span className="systems-workspace__live-pill">
                      <span className="systems-workspace__live-dot" aria-hidden="true" />
                      {isRunning ? "Running now" : "Keeping running"}
                    </span>
                  )}
                </div>
                <p className="systems-workspace__goal">{selectedSystem.goal}</p>
              </div>

              <div className="systems-workspace__controls">
                <button
                  type="button"
                  className="systems-btn systems-btn--primary"
                  disabled={isRunning}
                  onClick={() => { void onRunNow(selectedSystem.id); }}
                >
                  {isRunning ? "Running…" : "Run now"}
                </button>

                <div className="systems-keep-group">
                  <select
                    aria-label="Keep running cadence"
                    className="systems-select"
                    value={cadence}
                    onChange={(event) => setCadence(event.target.value as KeepRunningCadence)}
                    disabled={isKeepingRunning}
                  >
                    <option value="15m">Every 15m</option>
                    <option value="1h">Every 1h</option>
                    <option value="daily">Daily</option>
                  </select>
                  {isKeepingRunning || isRunning ? (
                    <button
                      type="button"
                      className="systems-btn systems-btn--danger"
                      onClick={() => { void onStopSystem(selectedSystem.id); }}
                    >
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="systems-btn"
                      onClick={() => { void onToggleKeepRunning(selectedSystem.id, cadence); }}
                    >
                      Keep running
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  className="systems-btn"
                  onClick={() => onOpenInBuild(selectedSystem.id)}
                >
                  Open in Build
                </button>
              </div>
            </header>

            <div className="systems-workspace__body">
              <section className="systems-output-card" aria-label="Latest orchestration output">
                <div className="systems-output-card__header">
                  <div>
                    <span className="systems-eyebrow">ORCHESTRATION UPDATES</span>
                    <h3>Latest output</h3>
                  </div>
                  <div className="systems-output-card__actions">
                    {scopedLatestRun && (
                      <span className="systems-output-card__meta">
                        {scopedLatestRun.run.status.toUpperCase()} · {new Date(scopedLatestRun.run.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    )}
                    <button
                      type="button"
                      className="systems-btn"
                      disabled={analyzingImprovements || !scopedLatestRun}
                      onClick={() => { void onSuggestUpgrades(selectedSystem.id); }}
                    >
                      {analyzingImprovements ? "Analyzing…" : "Suggest upgrades"}
                    </button>
                  </div>
                </div>

                {briefText ? (
                  <pre className="systems-output-card__brief">{briefText}</pre>
                ) : (
                  <p className="systems-output-card__empty">
                    No run output yet. Click <strong>Run now</strong> or <strong>Keep running</strong> to execute this orchestration and stream updates here.
                  </p>
                )}

                {scopedImprovements.length > 0 && (
                  <div className="systems-upgrades" aria-label="AI upgrade recommendations">
                    <span className="systems-eyebrow">AI RECOMMENDATIONS</span>
                    <div className="systems-upgrades__list">
                      {scopedImprovements.map((item) => {
                        const applied = appliedIds.includes(item.id);
                        return (
                          <div key={item.id} className={`systems-upgrade-card${applied ? " is-applied" : ""}`}>
                            <div>
                              <strong>{item.title}</strong>
                              <p>{item.rationale}</p>
                            </div>
                            <button
                              type="button"
                              className={`systems-btn ${applied ? "systems-btn--emerald" : "systems-btn--accent"}`}
                              disabled={applied}
                              onClick={() => {
                                setAppliedIds((prev) => [...prev, item.id]);
                                void onApplyUpgrade(selectedSystem.id, item);
                              }}
                            >
                              {applied ? "Applied" : "Apply upgrade"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>

              <section className="systems-chat" aria-label="System chat">
                <div className="systems-chat__header">
                  <span className="systems-eyebrow">SYSTEM CHAT</span>
                </div>
                <div className="systems-chat__messages">
                  {messages.length === 0 ? (
                    <p className="systems-chat__placeholder">
                      Ask about this system&apos;s latest output (e.g. &ldquo;Summarize top matches&rdquo;) or request a modification (e.g. &ldquo;Add a filter for remote Python internships&rdquo;).
                    </p>
                  ) : (
                    messages.map((msg) => (
                      <article
                        key={msg.id}
                        className={`systems-chat__msg systems-chat__msg--${msg.role}${msg.status === "error" ? " systems-chat__entry--error" : ""}`}
                      >
                        <div className="systems-chat__bubble">
                          <p>{msg.content}</p>
                        </div>
                      </article>
                    ))
                  )}
                </div>

                <form className="systems-chat__composer" onSubmit={(e) => { void handleSubmit(e); }}>
                  <input
                    type="text"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    placeholder={`Message ${selectedSystem.name} or ask to modify it…`}
                    disabled={chatBusy}
                  />
                  <button
                    type="submit"
                    className="systems-btn systems-btn--primary"
                    disabled={chatBusy || !draft.trim()}
                  >
                    {chatBusy ? "Thinking…" : "Send"}
                  </button>
                </form>
              </section>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
