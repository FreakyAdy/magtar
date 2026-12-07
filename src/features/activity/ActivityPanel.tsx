import type { Artifact, EntityId, Run, RunAggregate, RunEvent } from "../../domain/contracts";
import "./activity-panel.css";

export interface ActivityPanelProps {
  runs: Run[];
  selectedRun?: RunAggregate;
  onSelectRun(runId: EntityId): void;
}

export function ActivityPanel({ runs, selectedRun, onSelectRun }: ActivityPanelProps) {
  const nodes = new Map(selectedRun?.system.workflow.nodes.map((node) => [node.id, node.title]) ?? []);

  return (
    <section className="activity-panel" aria-labelledby="activity-heading">
      <header className="activity-panel__header">
        <div>
          <p className="eyebrow">LOCAL RUN LEDGER</p>
          <h1 id="activity-heading">Activity</h1>
          <p className="muted">Run progress, outputs, sources, and safe error details.</p>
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
                    <span className={`state-label state-label--${statusClass(run.status)}`}>{run.status}</span>
                    <span className="activity-panel__run-time">{formatDate(run.startedAt)}</span>
                    <span className="activity-panel__run-version">SYSTEM V{run.systemVersion}</span>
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
                  <span className={`state-label state-label--${statusClass(selectedRun.run.status)}`}>
                    {selectedRun.run.status}
                  </span>
                </div>
                <div className="report-panel__body telemetry-grid">
                  <Telemetry label="SYSTEM VERSION" value={`V${selectedRun.run.systemVersion}`} />
                  <Telemetry label="STARTED" value={formatDate(selectedRun.run.startedAt)} />
                  <Telemetry label="EVENTS" value={String(selectedRun.events.length)} />
                  <Telemetry label="OUTPUTS" value={String(selectedRun.artifacts.length)} />
                </div>
              </section>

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
  const contentText = artifactContent(artifact);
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
      <details className="activity-panel__artifact-content">
        <summary>View output</summary>
        <pre>{contentText}</pre>
      </details>
      <div className="activity-panel__sources">
        <p className="telemetry">SOURCES</p>
        {artifact.sources.length === 0 ? <p className="muted">No source references.</p> : (
          <ul>
            {artifact.sources.map((source) => (
              <li key={source.id}>
                <span>{source.title}</span>
                <span className="activity-panel__source-kind">{source.sourceKind.replaceAll("-", " ")}</span>
                {source.url ? (
                  <a href={source.url} target="_blank" rel="noreferrer">Open source</a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

function artifactContent(artifact: Artifact): string {
  if (artifact.content && typeof artifact.content === "object" && !Array.isArray(artifact.content)) {
    const content = artifact.content as Record<string, unknown>;
    if (typeof content.markdown === "string") return content.markdown;
  }
  return JSON.stringify(artifact.content, null, 2);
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

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString();
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleTimeString();
}
