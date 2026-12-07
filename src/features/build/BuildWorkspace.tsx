import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
  useNodesState,
} from "@xyflow/react";
import type { Edge, Node, NodeChangeset, NodeProps } from "@xyflow/react";
import type {
  BuildAggregate,
  CanvasPosition,
  EntityId,
  JsonValue,
  WorkflowNode,
} from "../../domain/contracts";
import "@xyflow/react/dist/style.css";
import "./build-workspace.css";

export interface BuildWorkspaceProps {
  build: BuildAggregate;
  selectedNodeId: EntityId | null;
  saving: boolean;
  running: boolean;
  hasUnsavedChanges: boolean;
  onGenerate(goal: string): void;
  onSelectNode(nodeId: EntityId | null): void;
  onEditNode(
    nodeId: EntityId,
    patch: { title?: string; purpose?: string; config?: Record<string, JsonValue> },
  ): void;
  onSuggestNodeEdit(
    nodeId: EntityId,
    request: string,
  ): {
    explanation: string;
    patch: { title?: string; purpose?: string; config?: Record<string, JsonValue> };
  } | null;
  onMoveNode(nodeId: EntityId, position: CanvasPosition): void;
  onSave(): void;
  onRun(): void;
  onOpenActivity(): void;
}

interface CanvasNodeData extends Record<string, unknown> {
  workflowNode: WorkflowNode;
}

type CanvasNode = Node<CanvasNodeData, "magtar-node">;
type CanvasEdge = Edge;

function MagtarNode({ data, selected }: NodeProps<CanvasNode>) {
  const node = data.workflowNode;
  const statusClass = node.status.replaceAll("_", "-");

  return (
    <article
      className={`build-node build-node--${statusClass}${selected ? " is-selected" : ""}`}
      data-state={node.status}
      aria-label={`${node.title}, ${node.status.replaceAll("-", " ")}`}
    >
      {node.inputs.map((port, index) => (
        <div className="build-node__port build-node__port--input" key={`in-${port.id}`}>
          <Handle
            id={port.id}
            type="target"
            position={Position.Left}
            style={{ top: `${((index + 1) / (node.inputs.length + 1)) * 100}%` }}
            aria-label={`Input: ${port.label}`}
          />
          <span>{port.label}</span>
        </div>
      ))}
      <div className="build-node__main">
        <div className="build-node__meta">
          <span>{node.kind.replaceAll("-", " ")}</span>
          <span className={`state-label state-label--${statusClass}`}>{node.status.replaceAll("-", " ")}</span>
        </div>
        <h3>{node.title}</h3>
        <p>{node.purpose}</p>
        <div className="build-node__ports-caption">
          <span>IN {node.inputs.length}</span>
          <span>OUT {node.outputs.length}</span>
        </div>
      </div>
      {node.outputs.map((port, index) => (
        <div className="build-node__port build-node__port--output" key={`out-${port.id}`}>
          <span>{port.label}</span>
          <Handle
            id={port.id}
            type="source"
            position={Position.Right}
            style={{ top: `${((index + 1) / (node.outputs.length + 1)) * 100}%` }}
            aria-label={`Output: ${port.label}`}
          />
        </div>
      ))}
    </article>
  );
}

const nodeTypes = { "magtar-node": MagtarNode };

function FitCompletedGraph({ ready, graphIdentity }: { ready: boolean; graphIdentity: string }) {
  const nodesInitialized = useNodesInitialized();
  const { fitView } = useReactFlow<CanvasNode, CanvasEdge>();

  useEffect(() => {
    if (!ready || !nodesInitialized) return;
    const frame = requestAnimationFrame(() => {
      void fitView({ padding: 0.24, minZoom: 0.2, maxZoom: 1.15 });
    });
    return () => cancelAnimationFrame(frame);
  }, [fitView, graphIdentity, nodesInitialized, ready]);

  return null;
}

function toCanvasNodes(nodes: WorkflowNode[], selectedNodeId: EntityId | null): CanvasNode[] {
  return nodes.map((workflowNode) => ({
    id: workflowNode.id,
    type: "magtar-node",
    position: workflowNode.position,
    selected: workflowNode.id === selectedNodeId,
    data: { workflowNode },
    ariaLabel: `${workflowNode.title}, ${workflowNode.status.replaceAll("-", " ")}`,
  }));
}

function toCanvasEdges(build: BuildAggregate): CanvasEdge[] {
  return build.system.workflow.connections.map((connection) => ({
    id: connection.id,
    source: connection.sourceNodeId,
    sourceHandle: connection.sourcePortId,
    target: connection.targetNodeId,
    targetHandle: connection.targetPortId,
    label: connection.label,
    type: "smoothstep",
    animated: build.status === "building",
    markerEnd: { type: MarkerType.ArrowClosed, color: "#B8FFE9" },
    style: { stroke: "#B8FFE9", strokeWidth: 1.5 },
    labelStyle: { fill: "#E8F0ED", fontSize: 10, fontFamily: "monospace" },
    labelBgStyle: { fill: "#0B0E0F", fillOpacity: 0.96 },
  }));
}

function humanStatus(status: string): string {
  return status.replaceAll("-", " ").toUpperCase();
}

export function BuildWorkspace({
  build,
  selectedNodeId,
  saving,
  running,
  hasUnsavedChanges,
  onGenerate,
  onSelectNode,
  onEditNode,
  onSuggestNodeEdit,
  onMoveNode,
  onSave,
  onRun,
  onOpenActivity,
}: BuildWorkspaceProps) {
  const workflowNodes = build.system.workflow.nodes;
  const graphIdentity = workflowNodes.map((node) => node.id).join(":");
  const projectedNodes = useMemo(
    () => toCanvasNodes(workflowNodes, selectedNodeId),
    [workflowNodes, selectedNodeId],
  );
  const projectedEdges = useMemo(() => toCanvasEdges(build), [build.system.workflow.connections, build.status]);
  const [nodes, setNodes] = useNodesState<CanvasNode>(projectedNodes);
  const [goalDraft, setGoalDraft] = useState(build.system.goal);
  const [selectedTitle, setSelectedTitle] = useState("");
  const [selectedPurpose, setSelectedPurpose] = useState("");
  const [selectedConfig, setSelectedConfig] = useState("{}");
  const [configError, setConfigError] = useState("");
  const [editNotice, setEditNotice] = useState("");
  const [editRequest, setEditRequest] = useState("");
  const [editProposal, setEditProposal] = useState<{
    explanation: string;
    patch: { title?: string; purpose?: string; config?: Record<string, JsonValue> };
  } | null>(null);
  const [editProposalError, setEditProposalError] = useState("");
  const selectedNode = workflowNodes.find((node) => node.id === selectedNodeId);

  useEffect(() => {
    setNodes(projectedNodes);
  }, [projectedNodes, setNodes]);

  useEffect(() => {
    setGoalDraft(build.system.goal);
  }, [build.system.goal]);

  useEffect(() => {
    setSelectedTitle(selectedNode?.title ?? "");
    setSelectedPurpose(selectedNode?.purpose ?? "");
    setSelectedConfig(JSON.stringify(selectedNode?.config ?? {}, null, 2));
    setConfigError("");
    setEditNotice("");
    setEditRequest("");
    setEditProposal(null);
    setEditProposalError("");
  }, [selectedNode?.id]);

  const handleNodeChanges = useCallback(
    (changes: NodeChangeset<CanvasNode>) => {
      setNodes((current) => changes.applyTo(current));
    },
    [setNodes],
  );

  const handleGenerate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const goal = goalDraft.trim();
    if (goal) onGenerate(goal);
  };

  const handleApplyEdit = () => {
    if (!selectedNode) return;

    let parsedConfig: unknown;
    try {
      parsedConfig = JSON.parse(selectedConfig);
    } catch {
      setConfigError("Configuration must be valid JSON.");
      return;
    }
    if (!parsedConfig || typeof parsedConfig !== "object" || Array.isArray(parsedConfig)) {
      setConfigError("Configuration must be a JSON object.");
      return;
    }

    setConfigError("");
    onEditNode(selectedNode.id, {
      title: selectedTitle.trim() || selectedNode.title,
      purpose: selectedPurpose.trim() || selectedNode.purpose,
      config: parsedConfig as Record<string, JsonValue>,
    });
    setEditNotice(`Updated ${selectedNode.title}. Other steps were left as they are.`);
  };

  const handleSuggestEdit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedNode || !editRequest.trim()) return;
    setEditNotice("");
    const proposal = onSuggestNodeEdit(selectedNode.id, editRequest.trim());
    if (!proposal) {
      setEditProposal(null);
      setEditProposalError("No built-in edit matches that request yet. You can update the step fields above directly.");
      return;
    }
    setEditProposal(proposal);
    setEditProposalError("");
  };

  const handleApplySuggestion = () => {
    if (!selectedNode || !editProposal) return;
    onEditNode(selectedNode.id, editProposal.patch);
    setSelectedTitle(editProposal.patch.title ?? selectedTitle);
    setSelectedPurpose(editProposal.patch.purpose ?? selectedPurpose);
    setSelectedConfig(JSON.stringify({ ...selectedNode.config, ...editProposal.patch.config }, null, 2));
    setEditNotice(editProposal.explanation);
    setEditProposal(null);
    setEditRequest("");
  };

  const handleNodeDragStop = (_event: unknown, node: CanvasNode) => {
    onMoveNode(node.id, node.position);
  };

  const planCount = build.plan?.components.length ?? workflowNodes.length;
  const completedCount = workflowNodes.filter((node) => node.status === "ready" || node.status === "complete").length;
  const systemReady = build.status === "ready" && workflowNodes.length >= 3;
  const primaryRunLabel = hasUnsavedChanges ? "Save & run once" : "Run once";
  const runPermissions = build.system.permissions;
  const pendingRunPermissions = runPermissions.filter((permission) => permission.state !== "granted");
  const runAccessLabel = runPermissions.length === 0
    ? "Read-only · local sample data"
    : pendingRunPermissions.length
      ? `${pendingRunPermissions.length} to review`
      : `${runPermissions.length} granted`;

  return (
    <section className="build-workspace" aria-labelledby="build-title">
      <header className="build-workspace__header">
        <div className="build-workspace__heading">
          <p className="eyebrow">MAGTAR / BUILD</p>
          <h1 id="build-title">{build.system.name}</h1>
          <span className={`state-label state-label--${build.status}`}>{humanStatus(build.status)}</span>
        </div>
        <div className="build-workspace__actions">
          <button type="button" className="secondary-action" onClick={onOpenActivity}>
            View activity
          </button>
          <button type="button" className="secondary-action" onClick={onSave} disabled={saving || build.status !== "ready"}>
            {saving ? "Saving…" : hasUnsavedChanges ? "Save system" : `Saved v${build.system.version}`}
          </button>
          <button type="button" className="primary-action" onClick={onRun} disabled={!systemReady || running || saving}>
            {running ? "Running…" : primaryRunLabel}
          </button>
        </div>
      </header>

      <div className="build-workspace__columns workspace-grid">
        <aside className="build-steps-panel report-panel" data-workspace-drawer="steps" aria-label="Workflow steps">
          <div className="report-panel__header">
            <span className="telemetry">STEPS</span>
            <span className={`state-label state-label--${build.status}`}>{humanStatus(build.status)}</span>
          </div>
          <div className="report-panel__body build-steps-panel__body">
            <details className="build-run-access">
              <summary>
                <span className="telemetry">RUN ACCESS</span>
                <span className={runPermissions.length === 0 ? "build-run-access__scope" : undefined}>{runAccessLabel}</span>
              </summary>
              {runPermissions.length === 0 ? (
                <p>Workflow runs read bundled opportunity sample data. They do not contact outside sources or take external actions.</p>
              ) : (
                <>
                  <p>These are the access grants declared by this workflow:</p>
                  <ul>
                    {runPermissions.map((permission) => (
                      <li key={permission.id}>
                        <span>{permission.operation} · {permission.resourceScope}</span>
                        <span className={`build-run-access__state build-run-access__state--${permission.state}`}>{permission.state}</span>
                        <small>{permission.purpose}</small>
                      </li>
                    ))}
                  </ul>
                  {pendingRunPermissions.length > 0 && (
                    <p className="build-run-access__notice">Requested, denied, or revoked access is stopped by the runner and recorded in Activity.</p>
                  )}
                  {runPermissions.some((permission) => ["write", "submit", "spend", "delete"].includes(permission.operation)) && (
                    <p className="build-run-access__notice">Consequential operations require a separate approval for each run.</p>
                  )}
                </>
              )}
            </details>

            {build.plan && (
              <details className="build-operator__plan">
                <summary>Build plan <span>{build.plan.components.length} steps</span></summary>
                <ol>
                  {build.plan.components.map((component) => (
                    <li key={component.id}>{component.title}</li>
                  ))}
                </ol>
              </details>
            )}

            <section className="build-operator__sequence" aria-label="Step index">
              {workflowNodes.length ? (
                <ol>
                  {workflowNodes.map((node, index) => (
                    <li key={node.id}>
                      <button
                        className={node.id === selectedNodeId ? "is-selected" : ""}
                        type="button"
                        onClick={() => onSelectNode(node.id)}
                        aria-current={node.id === selectedNodeId ? "step" : undefined}
                      >
                        <span>{String(index + 1).padStart(2, "0")}</span>
                        <span>{node.title}</span>
                        <span className={`state-label state-label--${node.status}`}>{humanStatus(node.status)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="muted">Steps will appear here as the system is constructed.</p>
              )}
            </section>

          </div>
        </aside>

        <section className="build-canvas-column" aria-label="Workflow system map">
          <div className="build-canvas-column__toolbar">
            <div>
              <p className="telemetry">WORKFLOW</p>
              <p className="build-canvas-column__progress" aria-live="polite">
                {build.status === "building"
                  ? planCount ? `${completedCount} of ${planCount} steps ready` : "Preparing plan…"
                  : build.status === "ready"
                    ? `${workflowNodes.length} steps · ${build.system.workflow.connections.length} connections`
                    : workflowNodes.length
                      ? `${workflowNodes.length} partial steps · inspect or retry`
                      : "No components constructed yet"}
              </p>
            </div>
          </div>

          <div className="canvas-surface build-canvas" role="region" aria-label="Workflow canvas">
            {workflowNodes.length ? (
              <ReactFlow<CanvasNode, CanvasEdge>
                nodes={nodes}
                edges={projectedEdges}
                nodeTypes={nodeTypes}
                onNodesChange={handleNodeChanges}
                onNodeClick={(_event, node) => onSelectNode(node.id)}
                onNodeDragStop={handleNodeDragStop}
                nodesFocusable
                edgesFocusable
                nodesDraggable={!running}
                edgesReconnectable={false}
                minZoom={0.2}
                deleteKeyCode={null}
                panOnScroll
                ariaLabelConfig={{
                  'node.a11yDescription.default': '{label}, {type} node, {selected}, {position}',
                  'edge.a11yDescription.default': 'Edge from {source} to {target}',
                }}
              >
                <FitCompletedGraph ready={build.status === "ready"} graphIdentity={graphIdentity} />
                <Background color="#26312F" gap={22} size={1} />
                <Controls position="bottom-left" showInteractive={false} />
              </ReactFlow>
            ) : (
              <div className="build-canvas__empty">
                <div className="build-canvas__empty-mark" aria-hidden="true"><span /><span /><span /></div>
                <p className="telemetry">SYSTEM MAP / STANDBY</p>
                <h2>{build.status === "building" ? "Planning your workflow…" : "Your workflow will appear here."}</h2>
                <p>{build.status === "building"
                  ? "Preparing a reviewable plan. Nothing will run until you choose to run it."
                  : "Describe the system you want to build in the composer below."}</p>
              </div>
            )}
          </div>

          {build.error && (
            <div className="build-error" role="alert">
              <strong>BUILD FAILED · {build.error.code}</strong>
              <span>{build.error.message}</span>
              <span>The partial workflow remains available above.</span>
            </div>
          )}

        </section>

        <aside className="build-inspector report-panel" data-workspace-drawer="inspector" aria-label="Selected component inspector">
          <div className="report-panel__header">
            <span className="telemetry">INSPECTOR</span>
            {selectedNode && <span className={`state-label state-label--${selectedNode.status}`}>{humanStatus(selectedNode.status)}</span>}
          </div>
          <div className="report-panel__body build-inspector__body">
            {selectedNode ? (
              <>
                <p className="build-inspector__node-type">{selectedNode.kind.replaceAll("-", " ")}</p>
                <h2>{selectedNode.title}</h2>
                <label htmlFor="inspector-title">STEP NAME</label>
                <input id="inspector-title" value={selectedTitle} onChange={(event) => setSelectedTitle(event.target.value)} />
                <label htmlFor="inspector-purpose">PURPOSE</label>
                <textarea id="inspector-purpose" value={selectedPurpose} onChange={(event) => setSelectedPurpose(event.target.value)} rows={4} />
                <button className="secondary-action" type="button" onClick={handleApplyEdit}>
                  Apply change to this step
                </button>
                {editNotice && <p className="success-text" role="status">{editNotice}</p>}

                <section className="build-inspector__operator-edit" aria-labelledby="operator-edit-heading">
                  <p className="telemetry" id="operator-edit-heading">QUICK EDIT</p>
                  <p className="muted">Preview a supported change before applying it to this step.</p>
                  <form onSubmit={handleSuggestEdit}>
                    <label htmlFor="node-edit-request">CHANGE REQUEST</label>
                    <textarea
                      id="node-edit-request"
                      value={editRequest}
                      onChange={(event) => {
                        setEditRequest(event.target.value);
                        setEditProposal(null);
                        setEditProposalError("");
                      }}
                      placeholder="For example: only keep listings with deadlines at least two weeks away."
                      rows={3}
                    />
                    <button className="secondary-action" type="submit" disabled={!editRequest.trim()}>
                      Preview change
                    </button>
                  </form>
                  {editProposalError && <p className="error-text" role="alert">{editProposalError}</p>}
                  {editProposal && (
                    <div className="build-inspector__proposal" role="region" aria-label="Proposed node change">
                      <strong>PROPOSED CHANGE</strong>
                      <p>{editProposal.explanation}</p>
                      <pre>{JSON.stringify(editProposal.patch, null, 2)}</pre>
                      <button className="primary-action" type="button" onClick={handleApplySuggestion}>
                        Apply this scoped edit
                      </button>
                    </div>
                  )}
                </section>

                <details className="build-inspector__advanced">
                  <summary>Advanced configuration</summary>
                  <label htmlFor="inspector-config">CONFIGURATION / JSON</label>
                  <textarea
                    id="inspector-config"
                    className="build-inspector__config"
                    value={selectedConfig}
                    onChange={(event) => setSelectedConfig(event.target.value)}
                    rows={7}
                    spellCheck={false}
                  />
                  {configError && <p className="error-text" role="alert">{configError}</p>}
                  <section className="build-inspector__details">
                    <h3>Data ports and access</h3>
                  <div className="build-inspector__port-group">
                    <strong>Inputs</strong>
                    {selectedNode.inputs.length ? selectedNode.inputs.map((port) => <span key={port.id}>{port.label} · {port.dataType}</span>) : <span>None</span>}
                  </div>
                  <div className="build-inspector__port-group">
                    <strong>Outputs</strong>
                    {selectedNode.outputs.length ? selectedNode.outputs.map((port) => <span key={port.id}>{port.label} · {port.dataType}</span>) : <span>None</span>}
                  </div>
                  <div className="build-inspector__port-group">
                    <strong>Access</strong>
                    {selectedNode.permissionIds.length ? (
                      selectedNode.permissionIds.map((permissionId) => {
                        const permission = build.system.permissions.find((item) => item.id === permissionId);
                        return <span key={permissionId}>{permission?.operation ?? "read"} · {permission?.resourceScope ?? "local fixture"} · {permission?.state ?? "requested"}</span>;
                      })
                      ) : <span>None requested · bundled fixture data</span>}
                  </div>
                  <div className="build-inspector__port-group">
                    <strong>Latest result</strong>
                    <span>{selectedNode.latestArtifactId ? `Artifact ${selectedNode.latestArtifactId}` : "No run output yet"}</span>
                  </div>
                  </section>
                </details>
              </>
            ) : (
              <div className="build-inspector__empty">
                <p className="telemetry">COMPONENT / NONE SELECTED</p>
                <h2>Inspect a step</h2>
                <p>Choose a node on the canvas or a step in the index. Its inputs, outputs, access, and configuration will appear here.</p>
              </div>
            )}
          </div>
        </aside>
      </div>

      <form className="build-operator-composer" onSubmit={handleGenerate} aria-label="Operator">
        <div className="build-operator-composer__meta">
          <span className="telemetry">OPERATOR</span>
          <span role="status" aria-live="polite">
            {build.status === "building"
              ? planCount ? `${completedCount} of ${planCount} steps built.` : "Preparing plan…"
              : build.status === "failed"
                ? build.error?.message ?? "Construction stopped. The partial workflow is still available."
                : build.status === "ready"
                  ? "Ready to review or run."
                  : "Describe the system you want to build."}
          </span>
        </div>
        <div className="build-operator-composer__field">
          <textarea
            id="build-goal"
            value={goalDraft}
            onChange={(event) => setGoalDraft(event.target.value)}
            placeholder="Describe a new system or update this one…"
            rows={1}
            disabled={build.status === "building" || running}
          />
          <button className="primary-action" type="submit" disabled={!goalDraft.trim() || build.status === "building" || running}>
            {workflowNodes.length ? "Rebuild" : "Build system"}
          </button>
        </div>
      </form>
    </section>
  );
}
