import { useEffect, useState, type ReactNode } from "react";
import type { Artifact, EntityId, Run, RunAggregate, RunEvent } from "../../domain/contracts";
import "./activity-panel.css";

export interface RunImprovementSuggestion {
  id: string;
  title: string;
  rationale: string;
  targetNodeId?: string;
}

export interface ActivityPanelProps {
  runs: Run[];
  selectedRun?: RunAggregate;
  improvements?: RunImprovementSuggestion[];
  analyzingImprovements?: boolean;
  onSelectRun(runId: EntityId): void;
  onBack?(): void;
  onAnalyzeRun?(runAggregate: RunAggregate): void | Promise<void>;
  onApplyImprovement?(improvementId: string): void;
}

export function ActivityPanel({
  runs,
  selectedRun,
  improvements,
  analyzingImprovements,
  onSelectRun,
  onBack,
  onAnalyzeRun,
  onApplyImprovement,
}: ActivityPanelProps) {
  const nodes = new Map(selectedRun?.system.workflow.nodes.map((node) => [node.id, node.title]) ?? []);
  const [appliedImprovementIds, setAppliedImprovementIds] = useState<string[]>([]);
  const [analysisError, setAnalysisError] = useState("");

  useEffect(() => {
    setAppliedImprovementIds([]);
    setAnalysisError("");
  }, [selectedRun?.run.id]);

  const handleAnalyzeClick = async () => {
    if (!selectedRun || !onAnalyzeRun) return;
    setAnalysisError("");
    try {
      await onAnalyzeRun(selectedRun);
    } catch (reason) {
      setAnalysisError(reason instanceof Error ? reason.message : "Could not analyze this run.");
    }
  };

  const handleApplyClick = (improvementId: string) => {
    if (!onApplyImprovement) return;
    onApplyImprovement(improvementId);
    setAppliedImprovementIds((current) => (current.includes(improvementId) ? current : [...current, improvementId]));
  };

  const showImprovementsSection = Boolean(analyzingImprovements || (improvements && improvements.length > 0) || analysisError);

  return (
    <section className="activity-panel" aria-labelledby="activity-heading">
      <header className="activity-panel__header">
        <div className="activity-panel__header-lead">
          {onBack && (
            <button
              type="button"
              className="activity-panel__back"
              onClick={onBack}
              aria-label="Back to workspace"
            >
              <span aria-hidden="true">←</span> Back
            </button>
          )}
          <div>
            <p className="eyebrow">LOCAL RUN LEDGER</p>
            <h1 id="activity-heading">Activity</h1>
            <p className="muted">Run progress, outputs, sources, and safe error details.</p>
          </div>
        </div>
        <span className="state-label state-label--ready">{runs.length} RUN{runs.length === 1 ? "" : "S"}</span>
      </header>

      {runs.length === 0 ? (
        <div className="report-panel activity-panel__empty" role="status">
          <p className="telemetry">NO RUNS RECORDED</p>
          <h2>Activity will appear here.</h2>
          <p className="muted">Run a saved system once to keep its progress and results on this device.</p>
        </div>
      ) : (
        <div className="activity-panel__layout">
          <nav className="activity-panel__run-list" aria-label="Workflow runs">
            <p className="telemetry">RUN HISTORY</p>
            <ul>
              {runs.map((run) => (
                <li key={run.id}>
                  <button
                    type="button"
                    className={`activity-panel__run-row${selectedRun?.run.id === run.id ? " is-selected" : ""}`}
                    aria-current={selectedRun?.run.id === run.id ? "true" : undefined}
                    onClick={() => onSelectRun(run.id)}
                  >
                    <div className="activity-panel__run-row-top">
                      <span className={`state-label state-label--${statusClass(run.status)}`}>{run.status}</span>
                      <span className="activity-panel__run-version">SYSTEM V{run.systemVersion}</span>
                    </div>
                    <span className="activity-panel__run-time">{formatDate(run.startedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          {selectedRun ? (
            <div className="activity-panel__details" aria-live="polite">
              <section className="report-panel">
                <div className="report-panel__header">
                  <h2>{selectedRun.system.name}</h2>
                  <div className="activity-panel__run-header-actions">
                    {onAnalyzeRun && (
                      <button
                        type="button"
                        className="secondary-action activity-panel__analyze-btn"
                        onClick={() => void handleAnalyzeClick()}
                        disabled={Boolean(analyzingImprovements)}
                      >
                        {analyzingImprovements ? "Analyzing…" : "Suggest improvements"}
                      </button>
                    )}
                    <span className={`state-label state-label--${statusClass(selectedRun.run.status)}`}>
                      {selectedRun.run.status}
                    </span>
                  </div>
                </div>
                <div className="report-panel__body telemetry-grid">
                  <Telemetry label="SYSTEM VERSION" value={`V${selectedRun.run.systemVersion}`} />
                  <Telemetry label="STARTED" value={formatDate(selectedRun.run.startedAt)} />
                  <Telemetry label="EVENTS" value={String(selectedRun.events.length)} />
                  <Telemetry label="OUTPUTS" value={String(selectedRun.artifacts.length)} />
                </div>
              </section>

              {showImprovementsSection && (
                <section
                  className="report-panel activity-panel__section activity-panel__improvements"
                  aria-labelledby="run-improvements-heading"
                >
                  <div className="report-panel__header">
                    <h2 id="run-improvements-heading">Suggested improvements</h2>
                    <span className="telemetry">
                      {analyzingImprovements
                        ? "ANALYZING RUN…"
                        : `${improvements?.length ?? 0} SUGGESTION${(improvements?.length ?? 0) === 1 ? "" : "S"}`}
                    </span>
                  </div>
                  <div className="activity-panel__improvements-body">
                    {analysisError && <p className="error-text" role="alert">{analysisError}</p>}
                    {analyzingImprovements && (!improvements || improvements.length === 0) ? (
                      <p className="muted" role="status">Reviewing run events and outputs for workflow improvements…</p>
                    ) : improvements && improvements.length > 0 ? (
                      <ul className="activity-panel__improvement-list">
                        {improvements.map((item) => {
                          const targetTitle = item.targetNodeId ? nodes.get(item.targetNodeId) ?? item.targetNodeId : undefined;
                          const isApplied = appliedImprovementIds.includes(item.id);
                          return (
                            <li key={item.id} className="activity-panel__improvement-card">
                              <div className="activity-panel__improvement-heading">
                                <div>
                                  {targetTitle && (
                                    <p className="telemetry">TARGET · {targetTitle}</p>
                                  )}
                                  <h3>{item.title}</h3>
                                </div>
                                <button
                                  type="button"
                                  className={isApplied ? "secondary-action" : "primary-action"}
                                  disabled={!onApplyImprovement || isApplied}
                                  onClick={() => handleApplyClick(item.id)}
                                >
                                  {isApplied ? "Applied to draft" : "Apply to draft"}
                                </button>
                              </div>
                              <p className="activity-panel__improvement-rationale">{item.rationale}</p>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </div>
                </section>
              )}

              <section className="report-panel activity-panel__section" aria-labelledby="run-events-heading">
                <div className="report-panel__header">
                  <h2 id="run-events-heading">Run events</h2>
                  <span className="telemetry">ORDERED / PERSISTED</span>
                </div>
                <ol className="activity-panel__timeline">
                  {selectedRun.events.length === 0 ? (
                    <li className="muted">No run events are stored yet.</li>
                  ) : selectedRun.events.map((event) => (
                    <EventRow key={event.eventId} event={event} nodeTitle={nodeTitle(event, nodes)} />
                  ))}
                </ol>
              </section>

              <section className="report-panel activity-panel__section" aria-labelledby="run-results-heading">
                <div className="report-panel__header">
                  <h2 id="run-results-heading">Results</h2>
                  <span className="telemetry">{selectedRun.artifacts.length} ARTIFACTS</span>
                </div>
                <div className="activity-panel__results">
                  {selectedRun.artifacts.length === 0 ? (
                    <p className="muted">No outputs were produced before this run stopped.</p>
                  ) : selectedRun.artifacts.map((artifact) => <ArtifactCard key={artifact.id} artifact={artifact} />)}
                </div>
              </section>
            </div>
          ) : (
            <div className="report-panel activity-panel__empty-detail" role="status">
              <p className="muted">Select a run to inspect its events and results.</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Telemetry({ label, value }: { label: string; value: string }) {
  return (
    <div className="telemetry-field">
      <span className="telemetry-field__label">{label}</span>
      <span className="telemetry-field__value">{value}</span>
    </div>
  );
}

function EventRow({ event, nodeTitle }: { event: RunEvent; nodeTitle?: string }) {
  const message = eventMessage(event, nodeTitle);
  const status = event.type === "run.failed" || event.type === "node.failed" ? "failed"
    : event.type === "run.completed" ? "complete"
      : event.type === "approval.required" ? "needs-approval"
        : event.type === "run.cancelled" ? "paused"
          : event.type === "run.interrupted" ? "blocked"
          : event.type === "node.started" ? "running" : "ready";

  return (
    <li className="activity-panel__event">
      <span className={`activity-panel__event-marker state-label--${status}`} aria-hidden="true" />
      <div className="activity-panel__event-copy">
        <div className="activity-panel__event-heading">
          <span className={`state-label state-label--${status}`}>{event.type.replaceAll(".", " ")}</span>
          <time dateTime={event.occurredAt}>{formatTime(event.occurredAt)}</time>
        </div>
        <p>{message}</p>
        {event.type === "node.failed" || event.type === "run.failed" ? (
          <p className="error-text">{event.payload.error.message}</p>
        ) : null}
        <details>
          <summary>Event details · {event.eventId}</summary>
          <pre>{JSON.stringify(event, null, 2)}</pre>
        </details>
      </div>
    </li>
  );
}

function eventMessage(event: RunEvent, nodeTitle?: string): string {
  switch (event.type) {
    case "run.started":
      return `Started from saved system version ${event.payload.systemVersion}.`;
    case "node.started":
      return `${nodeTitle ?? "Workflow step"} started (attempt ${event.payload.attempt}).`;
    case "node.completed":
      return event.payload.summary;
    case "node.failed":
      return `${nodeTitle ?? "Workflow step"} failed (attempt ${event.payload.attempt}).`;
    case "approval.required":
      return event.payload.approval.userVisibleSummary;
    case "run.cancelled":
      return event.payload.reason;
    case "run.interrupted":
      return event.payload.reason;
    case "run.failed":
      return `${nodeTitle ?? "Workflow step"} failed and stopped this run.`;
    case "run.completed":
      return event.payload.summary;
  }
}

function nodeTitle(event: RunEvent, nodes: Map<EntityId, string>): string | undefined {
  if (event.type === "node.started" || event.type === "node.completed" || event.type === "node.failed") {
    return nodes.get(event.payload.nodeId);
  }
  if (event.type === "run.failed") return nodes.get(event.payload.nodeId);
  return undefined;
}

function ArtifactCard({ artifact }: { artifact: Artifact }) {
  const markdown = extractArtifactMarkdown(artifact);
  const rawJson = JSON.stringify(artifact.content, null, 2);
  return (
    <article className="activity-panel__artifact">
      <div className="activity-panel__artifact-heading">
        <div>
          <p className="telemetry">{artifact.kind}</p>
          <h3>{artifact.title}</h3>
        </div>
        <time dateTime={artifact.createdAt}>{formatTime(artifact.createdAt)}</time>
      </div>
      <p>{artifact.summary}</p>
      {markdown !== null && (
        <div className="activity-panel__artifact-brief">
          <ArtifactMarkdown markdown={markdown} />
        </div>
      )}
      <details className="activity-panel__artifact-content">
        <summary>Raw JSON</summary>
        <pre>{rawJson}</pre>
      </details>
      <div className="activity-panel__sources">
        <p className="telemetry">SOURCES</p>
        {artifact.sources.length === 0 ? <p className="muted">No source references.</p> : (
          <ul>
            {artifact.sources.map((source) => (
              <li key={source.id}>
                <span className="activity-panel__source-title">{source.title}</span>
                <span className={`activity-panel__source-kind is-${source.sourceKind}`}>
                  {source.sourceKind.replaceAll("-", " ")}
                </span>
                {isSafeHttpUrl(source.url) ? (
                  <a href={source.url} target="_blank" rel="noopener noreferrer">Open source</a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

function extractArtifactMarkdown(artifact: Artifact): string | null {
  if (artifact.content && typeof artifact.content === "object" && !Array.isArray(artifact.content)) {
    const content = artifact.content as Record<string, unknown>;
    if (typeof content.markdown === "string" && content.markdown.trim()) {
      return content.markdown;
    }
  }
  return null;
}

type ArtifactBlock =
  | { type: "heading"; depth: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "quote"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; text: string };

function ArtifactMarkdown({ markdown }: { markdown: string }) {
  const blocks = parseArtifactMarkdown(markdown);
  return (
    <div className="activity-panel__markdown">
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          const Heading = block.depth <= 1 ? "h4" : block.depth === 2 ? "h5" : "h6";
          return <Heading key={index}>{renderMarkdownInline(block.text)}</Heading>;
        }
        if (block.type === "paragraph") {
          return <p key={index}>{renderMarkdownInline(block.text)}</p>;
        }
        if (block.type === "quote") {
          return <blockquote key={index}>{renderMarkdownInline(block.text)}</blockquote>;
        }
        if (block.type === "code") {
          return <pre key={index}><code>{block.text}</code></pre>;
        }
        const List = block.ordered ? "ol" : "ul";
        return (
          <List key={index}>
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{renderMarkdownInline(item)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}

function parseArtifactMarkdown(markdown: string): ArtifactBlock[] {
  const lines = markdown.replace(/\r/g, "").split("\n");
  const blocks: ArtifactBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (/^\s*```/.test(line)) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        codeLines.push(lines[index++]);
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", text: codeLines.join("\n") });
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      blocks.push({ type: "heading", depth: heading[1].length, text: heading[2] });
      index += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quote.push(lines[index++].replace(/^\s*>\s?/, ""));
      }
      blocks.push({ type: "quote", text: quote.join(" ") });
      continue;
    }

    const listItem = line.match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/);
    if (listItem) {
      const ordered = Boolean(listItem[2]);
      const items: string[] = [];
      while (index < lines.length) {
        const nextItem = lines[index].match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/);
        if (!nextItem || Boolean(nextItem[2]) !== ordered) break;
        items.push(nextItem[3]);
        index += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paragraph: string[] = [line.trim()];
    index += 1;
    while (
      index < lines.length
      && lines[index].trim()
      && !/^\s{0,3}(?:#{1,4}\s|```|>|(?:[-+*]|\d+[.)])\s)/.test(lines[index])
    ) {
      paragraph.push(lines[index++].trim());
    }
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
  }

  return blocks;
}

function renderMarkdownInline(text: string): ReactNode[] {
  const tokenPattern = /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|`[^`]+`|\*\*.+?\*\*|\*[^*\n]+\*)/g;
  return text.split(tokenPattern).map((token, index) => {
    const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (link) {
      return <a key={index} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
    }
    if (token.startsWith("**") && token.endsWith("**")) {
      return <strong key={index}>{token.slice(2, -2)}</strong>;
    }
    if (token.startsWith("*") && token.endsWith("*")) {
      return <em key={index}>{token.slice(1, -1)}</em>;
    }
    if (token.startsWith("`") && token.endsWith("`")) {
      return <code key={index}>{token.slice(1, -1)}</code>;
    }
    return <span key={index}>{token}</span>;
  });
}

function statusClass(status: Run["status"]): string {
  switch (status) {
    case "completed": return "complete";
    case "failed": return "failed";
    case "cancelled": return "paused";
    case "waiting": return "needs-approval";
    case "running": return "running";
    case "queued": return "proposed";
    case "interrupted": return "blocked";
  }
}

function isSafeHttpUrl(value?: string): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString();
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleTimeString();
}
