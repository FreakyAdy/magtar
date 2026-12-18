import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import {
  Background,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
} from "@xyflow/react";
import type { Connection as FlowConnection, Edge, Node, NodeChangeset, NodeProps } from "@xyflow/react";
import type {
  Agent,
  AgentRole,
  Approval,
  BuildAggregate,
  CanvasPosition,
  EntityId,
  JsonValue,
  NodeKind,
  PermissionOperation,
  Run,
  RunAggregate,
  System,
  SystemVersion,
  WorkflowNode,
} from "../../domain/contracts";
import { validateSystem } from "../../domain/validator";
import type { RunImprovementSuggestion } from "../opencode/workflow-modifier";
import {
  addAgentToolToConfig,
  buildProactiveCollaborationHint,
  projectLiveExecutionLogs,
  readNodeEditorMetadata,
  removeAgentToolFromConfig,
  resolveNodeVisualRole,
  type AgentToolItem,
  type BuildCollaborationMessage,
  type BuildEditorTab,
  type CanvasNodeVisualRole,
  type LiveExecutionStepLog,
} from "./build-helpers";
import "@xyflow/react/dist/style.css";
import "./build-workspace.css";

export interface AiNodeEditProposal {
  explanation: string;
  action: string;
  patch?: unknown;
  applyProposal?: () => void;
}

export interface WorkflowModifyResult {
  explanation: string;
  applied: boolean;
}

export interface BuildWorkspaceProps {
  build: BuildAggregate;
  selectedNodeId: EntityId | null;
  saving: boolean;
  running: boolean;
  hasUnsavedChanges: boolean;
  pendingApproval?: Approval | null;
  versions?: SystemVersion[];
  scheduleSlot?: ReactNode;
  hasSavedVersion?: boolean;
  executionMode?: "live" | "fixture";
  latestRun?: RunAggregate;
  runs?: Run[];
  improvements?: RunImprovementSuggestion[];
  defaultModelLabel?: string;
  workflowActive?: boolean;
  collaborationMessages?: BuildCollaborationMessage[];
  onChangeExecutionMode?(mode: "live" | "fixture"): void;
  onRenameSystem?(name: string): void;
  onDeleteSystem?(): void;
  onGenerate(goal: string): void;
  onModifyWorkflow?(request: string): void | WorkflowModifyResult | Promise<void | WorkflowModifyResult>;
  onSelectNode(nodeId: EntityId | null): void;
  onSelectRun?(runId: EntityId): void;
  onApplyImprovement?(improvementId: string): void;
  onToggleActive?(active: boolean): void | Promise<void>;
  onSendCollaborationMessage?(message: string): void | Promise<void>;
  onAddNode?(kind: NodeKind): void;
  onDeleteNode?(nodeId: EntityId): void;
  onConnectNodes?(sourceNodeId: EntityId, sourcePortId: string, targetNodeId: EntityId, targetPortId: string): void;
  onDisconnectEdge?(connectionId: EntityId): void;
  onEditNode(
    nodeId: EntityId,
    patch: { title?: string; purpose?: string; config?: Record<string, JsonValue>; replaceConfig?: boolean },
  ): void;
  onSuggestNodeEdit(
    nodeId: EntityId,
    request: string,
  ): {
    explanation: string;
    patch: { title?: string; purpose?: string; config?: Record<string, JsonValue> };
  } | null;
  onAiSuggestNodeEdit?(nodeId: EntityId, request: string): Promise<AiNodeEditProposal | null>;
  onMoveNode(nodeId: EntityId, position: CanvasPosition): void;
  onUpdateAgents?(agents: Agent[]): void;
  onAssignNodeAgent?(nodeId: EntityId, agentId: EntityId | undefined): void;
  onSave(): void;
  onRun(): void;
  onOpenActivity(): void;
  onBackToChat?(): void;
  onPauseBuild?(): void;
  onCancelRun?(): void;
  onDuplicate?(): void;
  onApprovePermission?(approval: Approval): void;
  onDenyPermission?(approval: Approval): void;
  onToggleNodePermission?(nodeId: EntityId): void;
  onRequestPermissionTest?(nodeId: EntityId): void;
  onExportJson?(): string;
  onImportJson?(rawJson: string): void | Promise<void>;
  onRestoreVersion?(version: number): void;
}

type ActiveDrawer = "json" | "versions" | "schedule" | "agents" | null;

type UndoAction =
  | { kind: "move"; nodeId: EntityId; position: CanvasPosition }
  | { kind: "edit"; nodeId: EntityId; patch: { title: string; purpose: string; config: Record<string, JsonValue> } };

const ADD_STEP_OPTIONS: Array<{ kind: NodeKind; label: string; description: string }> = [
  { kind: "source-search", label: "Source search", description: "Gather or fetch candidate items" },
  { kind: "normalize", label: "Normalize", description: "Standardize fields, dates, and URLs" },
  { kind: "eligibility-filter", label: "Eligibility filter", description: "Apply rules and threshold checks" },
  { kind: "rank", label: "Rank", description: "Score and prioritize matched items" },
  { kind: "prepare-brief", label: "Prepare brief", description: "Synthesize a reviewable output" },
];

const TOOL_PRESETS: Array<{ label: string; kind: AgentToolItem["kind"] }> = [
  { label: "Web search", kind: "search" },
  { label: "CRM lookup", kind: "lookup" },
  { label: "Calculator", kind: "calculator" },
  { label: "Chat history", kind: "memory" },
];

const CHAT_MODEL_OPTIONS = [
  "opencode/big-pickle",
  "GPT-4o",
  "Claude 3.5 Sonnet",
  "Local Ollama",
];

const AGENT_ROLES: AgentRole[] = ["operator", "analyst", "guardian", "advocate", "executor"];
const CONSEQUENTIAL_OPS = new Set<PermissionOperation>(["write", "submit", "spend", "delete"]);

interface ResolvedPermissionCard {
  approval: Approval;
  nodeTitle: string;
  operation: PermissionOperation;
  resourceScope: string;
  summary: string;
  requestedCount: number;
}

interface CanvasNodeData extends Record<string, unknown> {
  workflowNode: WorkflowNode;
  visualRole: CanvasNodeVisualRole;
  agentTools: AgentToolItem[];
  disabled: boolean;
  onSelectNode: (nodeId: EntityId) => void;
  onAddAgentTool: (nodeId: EntityId, label: string, kind: AgentToolItem["kind"]) => void;
  onRemoveAgentTool: (nodeId: EntityId, toolId: string) => void;
}

type CanvasNode = Node<CanvasNodeData, "magtar-node">;
type CanvasEdge = Edge;

function ToolKindIcon({ kind }: { kind: AgentToolItem["kind"] }) {
  switch (kind) {
    case "search":
      return (
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4" />
          <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case "lookup":
      return (
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <ellipse cx="8" cy="4" rx="5" ry="2" stroke="currentColor" strokeWidth="1.35" />
          <path d="M3 4V8C3 9.1 5.24 10 8 10C10.76 10 13 9.1 13 8V4" stroke="currentColor" strokeWidth="1.35" />
          <path d="M3 8V12C3 13.1 5.24 14 8 14C10.76 14 13 13.1 13 12V8" stroke="currentColor" strokeWidth="1.35" />
        </svg>
      );
    case "calculator":
      return (
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="3" y="2" width="10" height="12" rx="1.6" stroke="currentColor" strokeWidth="1.35" />
          <path d="M5.5 5H10.5M5.5 8H7M9 8H10.5M5.5 11H7M9 11H10.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
        </svg>
      );
    case "memory":
      return (
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 4C3 3.17 3.67 2.5 4.5 2.5H11.5C12.33 2.5 13 3.17 13 4V9.5C13 10.33 12.33 11 11.5 11H6.5L3.5 13.5V11H4.5C3.67 11 3 10.33 3 9.5V4Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
        </svg>
      );
    default:
      return (
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2.25L9.4 6.1L13.5 6.4L10.3 8.9L11.4 13L8 10.7L4.6 13L5.7 8.9L2.5 6.4L6.6 6.1L8 2.25Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
      );
  }
}

function NodeRoleIcon({ role }: { role: CanvasNodeVisualRole }) {
  if (role === "trigger") {
    return (
      <span className="build-node__role-icon build-node__role-icon--trigger" aria-hidden="true">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
          <path d="M9.2 1.8L3.5 9H8L6.8 14.2L12.5 7H8L9.2 1.8Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      </span>
    );
  }
  if (role === "agent") {
    return (
      <span className="build-node__role-icon build-node__role-icon--agent" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M8 2L9.3 6.2L13.5 7.5L9.3 8.8L8 13L6.7 8.8L2.5 7.5L6.7 6.2L8 2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <circle cx="12.5" cy="3.5" r="1" fill="currentColor" />
        </svg>
      </span>
    );
  }
  return (
    <span className="build-node__role-icon build-node__role-icon--action" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
        <rect x="2.5" y="3" width="11" height="10" rx="2" stroke="currentColor" strokeWidth="1.35" />
        <path d="M5.5 6.5H10.5M5.5 9.5H8.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function MagtarNode({ data, selected }: NodeProps<CanvasNode>) {
  const { workflowNode: node, visualRole, agentTools, disabled, onSelectNode, onAddAgentTool, onRemoveAgentTool } = data;
  const statusClass = node.status.replaceAll("_", "-");
  const [addingTool, setAddingTool] = useState(false);
  const [customToolDraft, setCustomToolDraft] = useState("");

  const handleSubmitNewTool = (label: string, kind: AgentToolItem["kind"] = "custom") => {
    const trimmed = label.trim();
    if (!trimmed) return;
    onAddAgentTool(node.id, trimmed, kind);
    setCustomToolDraft("");
    setAddingTool(false);
  };

  return (
    <article
      className={`build-node build-node--${statusClass} build-node--role-${visualRole}${selected ? " is-selected" : ""}`}
      data-state={node.status}
      data-role={visualRole}
      aria-label={`${node.title}, ${node.status.replaceAll("-", " ")}`}
    >
      {node.inputs.map((port, index) => (
        <Handle
          key={`in-${port.id}`}
          id={port.id}
          type="target"
          position={Position.Left}
          className="build-node__handle build-node__handle--input"
          style={{ top: `${((index + 1) / (node.inputs.length + 1)) * 100}%` }}
          aria-label={`Input: ${port.label}`}
        />
      ))}

      {visualRole === "agent" ? (
        <div className="build-node__agent-body">
          <div className="build-node__agent-header">
            <div className="build-node__agent-title-wrap">
              <NodeRoleIcon role="agent" />
              <h3>{node.title}</h3>
            </div>
            <span className="build-node__main-badge">MAIN</span>
          </div>
          <p className="build-node__agent-subtitle">{node.purpose}</p>

          <div className="build-node__tools-section">
            <div className="build-node__tools-label">
              <span>AI AGENT TOOLS</span>
              <span className={`state-label state-label--${statusClass}`}>{node.status.replaceAll("-", " ")}</span>
            </div>
            <div className="build-node__tools-list">
              {agentTools.map((tool, index) => (
                <div
                  key={tool.id}
                  className="build-node__tool-row nodrag nopan"
                  role="button"
                  tabIndex={0}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectNode(node.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      event.stopPropagation();
                      onSelectNode(node.id);
                    }
                  }}
                >
                  <span className="build-node__tool-icon" aria-hidden="true">
                    <ToolKindIcon kind={tool.kind} />
                  </span>
                  <span className="build-node__tool-text">
                    Tool #{index + 1}: {tool.label}
                  </span>
                  {!disabled && (
                    <button
                      type="button"
                      className="build-node__tool-remove nodrag nopan"
                      aria-label={`Remove ${tool.label}`}
                      title={`Remove ${tool.label}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRemoveAgentTool(node.id, tool.id);
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>

            {!disabled && (
              addingTool ? (
                <div
                  className="build-node__add-tool-popover nodrag nopan"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="build-node__add-tool-presets">
                    {TOOL_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className="build-node__add-tool-chip nodrag nopan"
                        onClick={() => handleSubmitNewTool(preset.label, preset.kind)}
                      >
                        + {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="build-node__add-tool-form">
                    <input
                      type="text"
                      className="nodrag nopan"
                      value={customToolDraft}
                      onChange={(event) => setCustomToolDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          handleSubmitNewTool(customToolDraft, "custom");
                        } else if (event.key === "Escape") {
                          setAddingTool(false);
                        }
                      }}
                      placeholder="Custom tool name…"
                      aria-label="Custom tool name"
                    />
                    <button
                      type="button"
                      className="primary-action nodrag nopan"
                      onClick={() => handleSubmitNewTool(customToolDraft, "custom")}
                      disabled={!customToolDraft.trim()}
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      className="secondary-action nodrag nopan"
                      onClick={() => setAddingTool(false)}
                      aria-label="Cancel adding tool"
                    >
                      ×
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="build-node__add-tool-btn nodrag nopan"
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectNode(node.id);
                    setAddingTool(true);
                  }}
                >
                  + Add tool
                </button>
              )
            )}
          </div>
        </div>
      ) : (
        <div className="build-node__main">
          <div className="build-node__meta">
            <span className="build-node__role-tag">
              <NodeRoleIcon role={visualRole} />
              <span>{visualRole === "trigger" ? "TRIGGER" : "ACTION"}</span>
            </span>
            <span className={`state-label state-label--${statusClass}`}>{node.status.replaceAll("-", " ")}</span>
          </div>
          <h3>{node.title}</h3>
          <p>{node.purpose}</p>
        </div>
      )}

      {node.outputs.map((port, index) => (
        <Handle
          key={`out-${port.id}`}
          id={port.id}
          type="source"
          position={Position.Right}
          className="build-node__handle build-node__handle--output"
          style={{ top: `${((index + 1) / (node.outputs.length + 1)) * 100}%` }}
          aria-label={`Output: ${port.label}`}
        />
      ))}
    </article>
  );
}

const nodeTypes = { "magtar-node": MagtarNode };

function FitCompletedGraph({ ready, building, graphIdentity }: { ready: boolean; building: boolean; graphIdentity: string }) {
  const nodesInitialized = useNodesInitialized();
  const { fitView } = useReactFlow<CanvasNode, CanvasEdge>();

  useEffect(() => {
    if ((!ready && !building) || !nodesInitialized) return;
    const frame = requestAnimationFrame(() => {
      void fitView({ padding: 0.24, minZoom: 0.2, maxZoom: 1.05 });
    });
    return () => cancelAnimationFrame(frame);
  }, [building, fitView, graphIdentity, nodesInitialized, ready]);

  return null;
}

interface CanvasFloatingControlsProps {
  canUndo: boolean;
  canDelete: boolean;
  confirmDeleteLabel?: string;
  onUndo: () => void;
  onDeleteSelected: () => void;
}

function CanvasFloatingControls({
  canUndo,
  canDelete,
  confirmDeleteLabel,
  onUndo,
  onDeleteSelected,
}: CanvasFloatingControlsProps) {
  const { fitView } = useReactFlow<CanvasNode, CanvasEdge>();

  return (
    <Panel position="bottom-left" className="build-canvas-floating-panel">
      <div className="build-canvas-floating-controls" role="toolbar" aria-label="Canvas controls">
        <button
          type="button"
          className="build-canvas-floating-btn"
          title="Fit workflow to view"
          aria-label="Fit view"
          onClick={() => void fitView({ padding: 0.24, minZoom: 0.2, maxZoom: 1.05 })}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2.5 5.5V3.5C2.5 2.95 2.95 2.5 3.5 2.5H5.5M10.5 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V5.5M13.5 10.5V12.5C13.5 13.05 13.05 13.5 12.5 13.5H10.5M5.5 13.5H3.5C2.95 13.5 2.5 13.05 2.5 12.5V10.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          className="build-canvas-floating-btn"
          title="Undo last node move or edit"
          aria-label="Undo"
          disabled={!canUndo}
          onClick={onUndo}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M5.5 4.25L2.5 7.25L5.5 10.25M3 7.25H9.5C11.71 7.25 13.5 9.04 13.5 11.25V12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          type="button"
          className={`build-canvas-floating-btn${confirmDeleteLabel ? " is-danger-armed" : ""}`}
          title={confirmDeleteLabel ?? "Delete selected node or edge"}
          aria-label={confirmDeleteLabel ?? "Delete selected"}
          disabled={!canDelete}
          onClick={onDeleteSelected}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3 4.5H13M6 4.5V3C6 2.72 6.22 2.5 6.5 2.5H9.5C9.78 2.5 10 2.72 10 3V4.5M4.5 4.5L5.2 12.8C5.24 13.2 5.57 13.5 5.97 13.5H10.03C10.43 13.5 10.76 13.2 10.8 12.8L11.5 4.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      {confirmDeleteLabel && (
        <span className="build-canvas-floating-hint" role="status">
          {confirmDeleteLabel}
        </span>
      )}
    </Panel>
  );
}

function toCanvasNodes(
  nodes: WorkflowNode[],
  selectedNodeId: EntityId | null,
  defaultModelLabel: string | undefined,
  disabled: boolean,
  onSelectNode: (nodeId: EntityId) => void,
  onAddAgentTool: (nodeId: EntityId, label: string, kind: AgentToolItem["kind"]) => void,
  onRemoveAgentTool: (nodeId: EntityId, toolId: string) => void,
): CanvasNode[] {
  return nodes.map((workflowNode) => {
    const visualRole = resolveNodeVisualRole(workflowNode, nodes);
    const metadata = readNodeEditorMetadata(workflowNode, defaultModelLabel, nodes);
    return {
      id: workflowNode.id,
      type: "magtar-node",
      position: workflowNode.position,
      selected: workflowNode.id === selectedNodeId,
      style: { width: visualRole === "agent" ? 280 : 236 },
      data: {
        workflowNode,
        visualRole,
        agentTools: metadata.agentTools,
        disabled,
        onSelectNode,
        onAddAgentTool,
        onRemoveAgentTool,
      },
      ariaLabel: `${workflowNode.title}, ${workflowNode.status.replaceAll("-", " ")}`,
    };
  });
}

function toCanvasEdges(build: BuildAggregate, selectedEdgeId: EntityId | null, running: boolean): CanvasEdge[] {
  const isLiveAnimated = build.status === "building" || running;
  return build.system.workflow.connections.map((connection) => {
    const isSelected = connection.id === selectedEdgeId;
    const strokeColor = isSelected ? "#A78BFA" : isLiveAnimated ? "#22C55E" : "#4B5563";
    return {
      id: connection.id,
      source: connection.sourceNodeId,
      sourceHandle: connection.sourcePortId,
      target: connection.targetNodeId,
      targetHandle: connection.targetPortId,
      label: connection.label,
      selected: isSelected,
      type: "smoothstep",
      animated: isLiveAnimated,
      markerEnd: { type: MarkerType.ArrowClosed, color: strokeColor },
      style: { stroke: strokeColor, strokeWidth: isSelected ? 2.25 : 1.6 },
      labelStyle: { fill: "#C7CBD6", fontSize: 10, fontFamily: "var(--font-mono)" },
      labelBgStyle: { fill: "#111116", fillOpacity: 0.94 },
    };
  });
}

function humanStatus(status: string): string {
  return status.replaceAll("-", " ").toUpperCase();
}

function formatShortId(id: string): string {
  if (id.length <= 12) return id;
  return `${id.slice(0, 5)}_${id.slice(-4)}`;
}

const VALID_OPERATIONS: PermissionOperation[] = ["read", "draft", "write", "submit", "spend", "delete"];

function inferOperationFromDigest(digest: string): PermissionOperation {
  const lower = digest.toLowerCase();
  return VALID_OPERATIONS.find((op) => lower.includes(op)) ?? "write";
}

function resolvePermissionCard(
  build: BuildAggregate,
  pendingApproval?: Approval | null,
): ResolvedPermissionCard | null {
  const workflowNodes = build.system.workflow.nodes;
  const requestedPermissions = build.system.permissions.filter((permission) => permission.state === "requested");

  if (pendingApproval && pendingApproval.state === "pending" && pendingApproval.systemId === build.system.id) {
    const targetNode = workflowNodes.find((node) => node.id === pendingApproval.nodeId);
    const linkedPermission = build.system.permissions.find(
      (permission) =>
        permission.nodeId === pendingApproval.nodeId ||
        targetNode?.permissionIds.includes(permission.id),
    );
    return {
      approval: pendingApproval,
      nodeTitle: targetNode?.title ?? "Workflow step",
      operation: linkedPermission?.operation ?? inferOperationFromDigest(pendingApproval.actionDigest),
      resourceScope: linkedPermission?.resourceScope ?? "workflow action",
      summary: pendingApproval.userVisibleSummary || linkedPermission?.purpose || "Approve this action to continue running.",
      requestedCount: Math.max(1, requestedPermissions.length),
    };
  }

  const firstRequested = requestedPermissions[0];
  if (!firstRequested) return null;

  const targetNode = workflowNodes.find(
    (node) => node.id === firstRequested.nodeId || node.permissionIds.includes(firstRequested.id),
  );
  return {
    approval: {
      id: `approval-request-${firstRequested.id}`,
      runId: build.system.id,
      systemId: build.system.id,
      systemVersion: 0,
      nodeId: targetNode?.id ?? firstRequested.nodeId ?? "",
      actionDigest: `${firstRequested.operation}:${firstRequested.resourceScope}`,
      userVisibleSummary: firstRequested.purpose,
      state: "pending",
    },
    nodeTitle: targetNode?.title ?? "Workflow step",
    operation: firstRequested.operation,
    resourceScope: firstRequested.resourceScope,
    summary: firstRequested.purpose || "Approval is required before this step can execute.",
    requestedCount: requestedPermissions.length,
  };
}

function formatSavedTimestamp(isoDate: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(isoDate));
  } catch {
    return isoDate;
  }
}

function parsePlainJsonObject(raw: string): Record<string, JsonValue> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, JsonValue>;
    }
    return null;
  } catch {
    return null;
  }
}

function serializeAgentToolsForConfig(tools: AgentToolItem[]): JsonValue[] {
  return tools.map((tool) => ({
    id: tool.id,
    label: tool.label,
    kind: tool.kind,
    ...(tool.description ? { description: tool.description } : {}),
  }));
}

function renderColoredJsonLines(jsonText: string): ReactNode[] {
  return jsonText.split("\n").map((line, index) => {
    const keyValMatch = line.match(/^(\s*)"([^"]+)"(\s*:\s*)(.*)$/);
    if (keyValMatch) {
      const [, indent, key, colon, valuePart] = keyValMatch;
      const isStringVal = /^\s*"/.test(valuePart);
      return (
        <div key={`line-${index}`} className="build-logs__json-line">
          <span>{indent}</span>
          <span className="build-logs__json-key">"{key}"</span>
          <span className="build-logs__json-punct">{colon}</span>
          <span className={isStringVal ? "build-logs__json-str" : "build-logs__json-val"}>{valuePart}</span>
        </div>
      );
    }
    const arrayStringMatch = line.match(/^(\s*)(".*")(,?)$/);
    if (arrayStringMatch) {
      const [, indent, strVal, comma] = arrayStringMatch;
      return (
        <div key={`line-${index}`} className="build-logs__json-line">
          <span>{indent}</span>
          <span className="build-logs__json-str">{strVal}</span>
          <span>{comma}</span>
        </div>
      );
    }
    return (
      <div key={`line-${index}`} className="build-logs__json-line">
        {line}
      </div>
    );
  });
}

function StepLogStatusGlyph({ status }: { status: LiveExecutionStepLog["status"] }) {
  switch (status) {
    case "complete":
      return <span className="build-logs__glyph build-logs__glyph--complete" aria-hidden="true">✓</span>;
    case "running":
      return <span className="build-logs__glyph build-logs__glyph--running" aria-hidden="true">↻</span>;
    case "needs-approval":
      return <span className="build-logs__glyph build-logs__glyph--approval" aria-hidden="true">!</span>;
    case "failed":
      return <span className="build-logs__glyph build-logs__glyph--failed" aria-hidden="true">✕</span>;
    default:
      return <span className="build-logs__glyph build-logs__glyph--queued" aria-hidden="true">•</span>;
  }
}

export function BuildWorkspace({
  build,
  selectedNodeId,
  saving,
  running,
  hasUnsavedChanges,
  pendingApproval,
  versions,
  scheduleSlot,
  hasSavedVersion,
  executionMode,
  latestRun,
  runs,
  improvements,
  defaultModelLabel,
  workflowActive = false,
  collaborationMessages,
  onChangeExecutionMode,
  onRenameSystem,
  onDeleteSystem,
  onGenerate,
  onModifyWorkflow,
  onSelectNode,
  onSelectRun,
  onApplyImprovement,
  onToggleActive,
  onSendCollaborationMessage,
  onAddNode,
  onDeleteNode,
  onConnectNodes,
  onDisconnectEdge,
  onEditNode,
  onSuggestNodeEdit,
  onAiSuggestNodeEdit,
  onMoveNode,
  onUpdateAgents,
  onAssignNodeAgent,
  onSave,
  onRun,
  onOpenActivity,
  onBackToChat,
  onPauseBuild,
  onCancelRun,
  onDuplicate,
  onApprovePermission,
  onDenyPermission,
  onToggleNodePermission,
  onRequestPermissionTest,
  onExportJson,
  onImportJson,
  onRestoreVersion,
}: BuildWorkspaceProps) {
  const workflowNodes = build.system.workflow.nodes;
  const scopedRuns = useMemo(
    () => (runs ?? []).filter((item) => item.systemId === build.system.id),
    [build.system.id, runs],
  );
  const scopedLatestRun = latestRun && latestRun.run.systemId === build.system.id ? latestRun : undefined;
  const scopedImprovements = useMemo(() => {
    if (latestRun && latestRun.run.systemId !== build.system.id) return [];
    const nodeIds = new Set(workflowNodes.map((node) => node.id));
    return (improvements ?? []).filter((item) => !item.targetNodeId || nodeIds.has(item.targetNodeId));
  }, [build.system.id, improvements, latestRun, workflowNodes]);

  const [activeTab, setActiveTab] = useState<BuildEditorTab>("editor");
  const [stepsDrawerOpen, setStepsDrawerOpen] = useState(false);
  const [propertiesCollapsed, setPropertiesCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 960px)").matches
      : window.innerWidth <= 960;
  });
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const overflowMenuRef = useRef<HTMLDivElement | null>(null);

  const [selectedEdgeId, setSelectedEdgeId] = useState<EntityId | null>(null);
  const [confirmDeleteSelectedArm, setConfirmDeleteSelectedArm] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const graphIdentity = workflowNodes.map((node) => node.id).join(":");

  const [goalDraft, setGoalDraft] = useState(build.system.goal);
  const [modifyDraft, setModifyDraft] = useState("");
  const [composerMode, setComposerMode] = useState<"update" | "generate">(
    workflowNodes.length > 0 && onModifyWorkflow ? "update" : "generate",
  );
  const [modifyingWorkflow, setModifyingWorkflow] = useState(false);
  const [localCollabMessagesBySystem, setLocalCollabMessagesBySystem] = useState<Record<string, BuildCollaborationMessage[]>>({});
  const [appliedHintIdsBySystem, setAppliedHintIdsBySystem] = useState<Record<string, string[]>>({});

  const [selectedTitle, setSelectedTitle] = useState("");
  const [selectedPurpose, setSelectedPurpose] = useState("");
  const [selectedChatModel, setSelectedChatModel] = useState(defaultModelLabel || "opencode/big-pickle");
  const [selectedMaxIterations, setSelectedMaxIterations] = useState("10");
  const [selectedMemoryLimit, setSelectedMemoryLimit] = useState("50k tokens");
  const [selectedConfig, setSelectedConfig] = useState("{}");
  const [configError, setConfigError] = useState("");
  const [editNotice, setEditNotice] = useState("");
  const [editRequest, setEditRequest] = useState("");
  const [suggestingEdit, setSuggestingEdit] = useState(false);
  const [editProposal, setEditProposal] = useState<{
    explanation: string;
    action?: string;
    patch?: unknown;
    applyProposal?: () => void;
  } | null>(null);
  const [editProposalError, setEditProposalError] = useState("");
  const [confirmDeleteNodeId, setConfirmDeleteNodeId] = useState<EntityId | null>(null);
  const [newInspectorToolLabel, setNewInspectorToolLabel] = useState("");

  const [renamingSystem, setRenamingSystem] = useState(false);
  const [systemNameDraft, setSystemNameDraft] = useState(build.system.name);
  const [confirmDeleteSystem, setConfirmDeleteSystem] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null);
  const [jsonDraft, setJsonDraft] = useState("");
  const [jsonError, setJsonError] = useState("");
  const [jsonStatus, setJsonStatus] = useState("");
  const [importingJson, setImportingJson] = useState(false);

  const [selectedLogNodeId, setSelectedLogNodeId] = useState<EntityId | null>(null);
  const [copiedLogNodeId, setCopiedLogNodeId] = useState<EntityId | null>(null);
  const [togglingActive, setTogglingActive] = useState(false);
  const [activeGateNotice, setActiveGateNotice] = useState("");

  const selectedNode = workflowNodes.find((node) => node.id === selectedNodeId);
  const selectedEdge = build.system.workflow.connections.find((connection) => connection.id === selectedEdgeId) ?? null;
  const permissionToggleHandler = onToggleNodePermission ?? onRequestPermissionTest;
  const effectiveExecutionMode = executionMode ?? "fixture";
  const canModifyGraph = workflowNodes.length > 0 && Boolean(onModifyWorkflow);
  const effectiveComposerMode = canModifyGraph ? composerMode : "generate";
  const canvasEditingDisabled = running || build.status === "building";

  const pushUndo = useCallback((action: UndoAction) => {
    setUndoStack((prev) => [...prev.slice(-19), action]);
  }, []);

  const handleMaterializeAndAddTool = useCallback(
    (nodeId: EntityId, label: string, kind: AgentToolItem["kind"] = "custom") => {
      const target = build.system.workflow.nodes.find((item) => item.id === nodeId);
      if (!target || canvasEditingDisabled) return;
      pushUndo({
        kind: "edit",
        nodeId: target.id,
        patch: { title: target.title, purpose: target.purpose, config: target.config },
      });
      const baseConfig = Array.isArray(target.config.agentTools)
        ? target.config
        : {
            ...target.config,
            agentTools: serializeAgentToolsForConfig(
              readNodeEditorMetadata(target, defaultModelLabel, build.system.workflow.nodes).agentTools,
            ),
          };
      const nextConfig = addAgentToolToConfig(baseConfig, label, kind);
      onEditNode(nodeId, { config: nextConfig });
    },
    [build.system.workflow.nodes, canvasEditingDisabled, defaultModelLabel, onEditNode, pushUndo],
  );

  const handleMaterializeAndRemoveTool = useCallback(
    (nodeId: EntityId, toolId: string) => {
      const target = build.system.workflow.nodes.find((item) => item.id === nodeId);
      if (!target || canvasEditingDisabled) return;
      pushUndo({
        kind: "edit",
        nodeId: target.id,
        patch: { title: target.title, purpose: target.purpose, config: target.config },
      });
      const baseConfig = Array.isArray(target.config.agentTools)
        ? target.config
        : {
            ...target.config,
            agentTools: serializeAgentToolsForConfig(
              readNodeEditorMetadata(target, defaultModelLabel, build.system.workflow.nodes).agentTools,
            ),
          };
      const nextConfig = removeAgentToolFromConfig(baseConfig, toolId);
      onEditNode(nodeId, { config: nextConfig });
    },
    [build.system.workflow.nodes, canvasEditingDisabled, defaultModelLabel, onEditNode, pushUndo],
  );

  const handleCanvasSelectNode = useCallback(
    (nodeId: EntityId) => {
      setSelectedEdgeId(null);
      setConfirmDeleteSelectedArm(false);
      onSelectNode(nodeId);
    },
    [onSelectNode],
  );

  const projectedNodes = useMemo(
    () =>
      toCanvasNodes(
        workflowNodes,
        selectedNodeId,
        defaultModelLabel,
        canvasEditingDisabled,
        handleCanvasSelectNode,
        handleMaterializeAndAddTool,
        handleMaterializeAndRemoveTool,
      ),
    [
      workflowNodes,
      selectedNodeId,
      defaultModelLabel,
      canvasEditingDisabled,
      handleCanvasSelectNode,
      handleMaterializeAndAddTool,
      handleMaterializeAndRemoveTool,
    ],
  );
  const projectedEdges = useMemo(
    () => toCanvasEdges(build, selectedEdgeId, running),
    [build, selectedEdgeId, running],
  );
  const [nodes, setNodes] = useNodesState<CanvasNode>(projectedNodes);

  const serializedLiveJson = useMemo(
    () => (onExportJson ? onExportJson() : JSON.stringify(build.system, null, 2)),
    [build.system, onExportJson],
  );

  useEffect(() => {
    setNodes(projectedNodes);
  }, [projectedNodes, setNodes]);

  useEffect(() => {
    setGoalDraft(build.system.goal);
  }, [build.system.goal]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 960px)");
    const syncNarrowCollapse = (matches: boolean) => {
      if (matches) {
        setPropertiesCollapsed(true);
      }
    };
    syncNarrowCollapse(mq.matches);
    const handleMediaChange = (event: MediaQueryListEvent) => syncNarrowCollapse(event.matches);
    mq.addEventListener("change", handleMediaChange);
    return () => mq.removeEventListener("change", handleMediaChange);
  }, []);

  useEffect(() => {
    setSelectedLogNodeId(null);
  }, [build.system.id]);

  useEffect(() => {
    setSystemNameDraft(build.system.name);
    setRenamingSystem(false);
    setConfirmDeleteSystem(false);
    setUndoStack([]);
    setConfirmDeleteSelectedArm(false);
    setActiveGateNotice("");
  }, [build.system.id, build.system.name]);

  useEffect(() => {
    if (workflowNodes.length > 0 && onModifyWorkflow) {
      setComposerMode("update");
    } else {
      setComposerMode("generate");
    }
  }, [build.system.id, workflowNodes.length, onModifyWorkflow]);

  useEffect(() => {
    if (selectedEdgeId && !build.system.workflow.connections.some((edge) => edge.id === selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [build.system.workflow.connections, selectedEdgeId]);

  useEffect(() => {
    if (!selectedNode) {
      setSelectedTitle("");
      setSelectedPurpose("");
      setSelectedChatModel(defaultModelLabel || "opencode/big-pickle");
      setSelectedMaxIterations("10");
      setSelectedMemoryLimit("50k tokens");
      setSelectedConfig("{}");
    } else {
      const metadata = readNodeEditorMetadata(selectedNode, defaultModelLabel, workflowNodes);
      setSelectedTitle(selectedNode.title);
      setSelectedPurpose(selectedNode.purpose);
      setSelectedChatModel(metadata.chatModel);
      setSelectedMaxIterations(String(metadata.maxIterations));
      setSelectedMemoryLimit(metadata.memoryLimit);
      setSelectedConfig(JSON.stringify(selectedNode.config ?? {}, null, 2));
    }
    setConfigError("");
    setEditNotice("");
    setEditRequest("");
    setEditProposal(null);
    setEditProposalError("");
    setConfirmDeleteNodeId(null);
    setNewInspectorToolLabel("");
  }, [
    selectedNode?.id,
    selectedNode?.title,
    selectedNode?.purpose,
    defaultModelLabel,
    JSON.stringify(selectedNode?.config ?? {}),
  ]);

  useEffect(() => {
    if (activeDrawer !== "json") return;
    setJsonDraft(serializedLiveJson);
    setJsonError("");
    setJsonStatus("");
  }, [activeDrawer, serializedLiveJson]);

  useEffect(() => {
    if (!activeDrawer && !addMenuOpen && !overflowMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveDrawer(null);
        setAddMenuOpen(false);
        setOverflowMenuOpen(false);
        setConfirmDeleteSystem(false);
      }
    };
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as globalThis.Node;
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(target)) {
        setAddMenuOpen(false);
      }
      if (overflowMenuOpen && overflowMenuRef.current && !overflowMenuRef.current.contains(target)) {
        setOverflowMenuOpen(false);
        setConfirmDeleteSystem(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handleMouseDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handleMouseDown);
    };
  }, [activeDrawer, addMenuOpen, overflowMenuOpen]);

  const handleNodeChanges = useCallback(
    (changes: NodeChangeset<CanvasNode>) => {
      setNodes((current) => changes.applyTo(current));
    },
    [setNodes],
  );

  const appendLocalCollaborationMessage = useCallback(
    (message: BuildCollaborationMessage) => {
      setLocalCollabMessagesBySystem((prev) => ({
        ...prev,
        [build.system.id]: [...(prev[build.system.id] ?? []), message].slice(-40),
      }));
    },
    [build.system.id],
  );

  const runModificationRequest = async (request: string): Promise<void> => {
    const trimmed = request.trim();
    if (!trimmed) return;

    if (onSendCollaborationMessage) {
      await onSendCollaborationMessage(trimmed);
      return;
    }

    appendLocalCollaborationMessage({
      id: `collab-user-${Date.now()}`,
      role: "user",
      content: trimmed,
      createdAt: new Date().toISOString(),
    });

    if (!onModifyWorkflow) {
      appendLocalCollaborationMessage({
        id: `collab-assistant-${Date.now() + 1}`,
        role: "assistant",
        content: "Workflow modification is not attached in this preview.",
        createdAt: new Date().toISOString(),
      });
      return;
    }

    setModifyingWorkflow(true);
    try {
      const result = await onModifyWorkflow(trimmed);
      if (result && typeof result === "object" && "explanation" in result) {
        appendLocalCollaborationMessage({
          id: `collab-assistant-${Date.now() + 1}`,
          role: "assistant",
          content: result.explanation,
          createdAt: new Date().toISOString(),
          applied: result.applied,
        });
      } else {
        appendLocalCollaborationMessage({
          id: `collab-assistant-${Date.now() + 1}`,
          role: "assistant",
          content: "Updated the workflow graph based on your request.",
          createdAt: new Date().toISOString(),
          applied: true,
        });
      }
    } catch (error) {
      appendLocalCollaborationMessage({
        id: `collab-error-${Date.now() + 1}`,
        role: "assistant",
        content: error instanceof Error ? error.message : "Workflow update could not be applied.",
        createdAt: new Date().toISOString(),
        applied: false,
      });
    } finally {
      setModifyingWorkflow(false);
    }
  };

  const handleComposerSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (effectiveComposerMode === "update" && (onModifyWorkflow || onSendCollaborationMessage)) {
      const request = modifyDraft.trim();
      if (!request) return;
      setModifyDraft("");
      await runModificationRequest(request);
      return;
    }
    const goal = goalDraft.trim();
    if (!goal) return;
    appendLocalCollaborationMessage({
      id: `collab-user-${Date.now()}`,
      role: "user",
      content: goal,
      createdAt: new Date().toISOString(),
    });
    appendLocalCollaborationMessage({
      id: `collab-assistant-${Date.now() + 1}`,
      role: "assistant",
      content: "Generating workflow graph onto the canvas…",
      createdAt: new Date().toISOString(),
    });
    onGenerate(goal);
  };

  const handleConnect = useCallback(
    (connection: FlowConnection) => {
      if (!onConnectNodes || !connection.source || !connection.target || connection.source === connection.target) return;
      const sourceNode = workflowNodes.find((item) => item.id === connection.source);
      const targetNode = workflowNodes.find((item) => item.id === connection.target);
      const sourcePortId = connection.sourceHandle ?? sourceNode?.outputs[0]?.id ?? "output";
      const targetPortId = connection.targetHandle ?? targetNode?.inputs[0]?.id ?? "input";
      onConnectNodes(connection.source, sourcePortId, connection.target, targetPortId);
    },
    [onConnectNodes, workflowNodes],
  );

  const syncStructuredIntoConfig = (updates: {
    chatModel?: string;
    maxIterations?: number;
    memoryLimit?: string;
  }) => {
    const parsed = parsePlainJsonObject(selectedConfig);
    if (!parsed) return;
    const nextConfig: Record<string, JsonValue> = { ...parsed };
    if (updates.chatModel !== undefined && updates.chatModel.trim()) {
      nextConfig.chatModel = updates.chatModel.trim();
    }
    if (updates.maxIterations !== undefined && Number.isInteger(updates.maxIterations) && updates.maxIterations >= 1 && updates.maxIterations <= 100) {
      nextConfig.maxIterations = updates.maxIterations;
    }
    if (updates.memoryLimit !== undefined && updates.memoryLimit.trim()) {
      nextConfig.memoryLimit = updates.memoryLimit.trim();
    }
    setSelectedConfig(JSON.stringify(nextConfig, null, 2));
  };

  const handleConfigTextareaChange = (nextRaw: string) => {
    setSelectedConfig(nextRaw);
    setConfigError("");
    const parsed = parsePlainJsonObject(nextRaw);
    if (!parsed) return;
    if (typeof parsed.chatModel === "string" && parsed.chatModel.trim()) {
      setSelectedChatModel(parsed.chatModel.trim());
    }
    if ("maxIterations" in parsed && parsed.maxIterations !== undefined) {
      if (typeof parsed.maxIterations === "number") {
        setSelectedMaxIterations(Number.isFinite(parsed.maxIterations) ? String(parsed.maxIterations) : "NaN");
      } else if (typeof parsed.maxIterations === "string") {
        setSelectedMaxIterations(parsed.maxIterations);
      } else {
        setSelectedMaxIterations("");
      }
    }
    if (typeof parsed.memoryLimit === "string" && parsed.memoryLimit.trim()) {
      setSelectedMemoryLimit(parsed.memoryLimit.trim());
    }
  };

  const handleApplyEdit = () => {
    if (!selectedNode) return;

    const parsedConfig = parsePlainJsonObject(selectedConfig);
    if (!parsedConfig) {
      setConfigError("Advanced configuration must be a valid JSON object.");
      return;
    }

    if (
      "maxIterations" in parsedConfig &&
      parsedConfig.maxIterations !== undefined &&
      (typeof parsedConfig.maxIterations !== "number" ||
        !Number.isInteger(parsedConfig.maxIterations) ||
        parsedConfig.maxIterations < 1 ||
        parsedConfig.maxIterations > 100)
    ) {
      setConfigError("Max Iterations must be a whole number between 1 and 100.");
      return;
    }

    const parsedIterations = Number(selectedMaxIterations);
    if (!selectedMaxIterations.trim() || !Number.isInteger(parsedIterations) || parsedIterations < 1 || parsedIterations > 100) {
      setConfigError("Max Iterations must be a whole number between 1 and 100.");
      return;
    }

    const mergedConfig: Record<string, JsonValue> = {
      ...parsedConfig,
      chatModel: selectedChatModel.trim() || defaultModelLabel || "opencode/big-pickle",
      maxIterations: parsedIterations,
      memoryLimit: selectedMemoryLimit.trim() || "50k tokens",
    };

    if (mergedConfig.agentTools === undefined && Array.isArray(selectedNode.config.agentTools)) {
      mergedConfig.agentTools = selectedNode.config.agentTools;
    }

    pushUndo({
      kind: "edit",
      nodeId: selectedNode.id,
      patch: { title: selectedNode.title, purpose: selectedNode.purpose, config: selectedNode.config },
    });

    setConfigError("");
    onEditNode(selectedNode.id, {
      title: selectedTitle.trim() || selectedNode.title,
      purpose: selectedPurpose.trim() || selectedNode.purpose,
      config: mergedConfig,
      replaceConfig: true,
    });
    setEditNotice(`Updated ${selectedTitle.trim() || selectedNode.title}.`);
  };

  const handleSuggestEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const request = editRequest.trim();
    if (!selectedNode || !request) return;
    setEditNotice("");
    setEditProposalError("");

    if (onAiSuggestNodeEdit) {
      setSuggestingEdit(true);
      try {
        const aiProposal = await onAiSuggestNodeEdit(selectedNode.id, request);
        if (aiProposal) {
          setEditProposal(aiProposal);
          return;
        }
      } catch (err) {
        setEditProposal(null);
        setEditProposalError(err instanceof Error ? err.message : "Could not generate an AI edit suggestion.");
        return;
      } finally {
        setSuggestingEdit(false);
      }
    }

    const proposal = onSuggestNodeEdit(selectedNode.id, request);
    if (!proposal) {
      setEditProposal(null);
      setEditProposalError("No built-in edit matches that request yet. You can update the step fields above directly.");
      return;
    }
    setEditProposal(proposal);
  };

  const handleApplySuggestion = () => {
    if (!selectedNode || !editProposal) return;
    pushUndo({
      kind: "edit",
      nodeId: selectedNode.id,
      patch: { title: selectedNode.title, purpose: selectedNode.purpose, config: selectedNode.config },
    });
    if (editProposal.applyProposal) {
      editProposal.applyProposal();
    } else if (editProposal.patch && typeof editProposal.patch === "object") {
      const patch = editProposal.patch as { title?: string; purpose?: string; config?: Record<string, JsonValue> };
      onEditNode(selectedNode.id, patch);
      setSelectedTitle(patch.title ?? selectedTitle);
      setSelectedPurpose(patch.purpose ?? selectedPurpose);
      setSelectedConfig(JSON.stringify({ ...selectedNode.config, ...patch.config }, null, 2));
    }
    setEditNotice(editProposal.explanation);
    setEditProposal(null);
    setEditRequest("");
  };

  const handleRenameSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = systemNameDraft.trim();
    if (!trimmed || !onRenameSystem) {
      setRenamingSystem(false);
      return;
    }
    if (trimmed !== build.system.name) {
      onRenameSystem(trimmed);
    }
    setRenamingSystem(false);
  };

  const handleAddAgent = () => {
    if (!onUpdateAgents) return;
    const nextIndex = build.system.agents.length + 1;
    const newAgent: Agent = {
      id: `agent-${Date.now()}-${nextIndex}`,
      role: "analyst",
      name: `Worker ${nextIndex}`,
      purpose: "Assist with step execution and verification.",
      instructionSummary: "Follow step purpose and cite sources clearly.",
    };
    onUpdateAgents([...build.system.agents, newAgent]);
  };

  const handlePatchAgent = (agentId: EntityId, patch: Partial<Agent>) => {
    if (!onUpdateAgents) return;
    onUpdateAgents(
      build.system.agents.map((agent) => (agent.id === agentId ? { ...agent, ...patch } : agent)),
    );
  };

  const handleNodeDragStop = (_event: unknown, node: CanvasNode) => {
    const previous = workflowNodes.find((item) => item.id === node.id);
    if (
      previous &&
      (Math.abs(previous.position.x - node.position.x) >= 1 || Math.abs(previous.position.y - node.position.y) >= 1)
    ) {
      pushUndo({ kind: "move", nodeId: node.id, position: previous.position });
    }
    onMoveNode(node.id, node.position);
  };

  const handleUndo = () => {
    if (canvasEditingDisabled || undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    if (last.kind === "move") {
      onMoveNode(last.nodeId, last.position);
    } else {
      onEditNode(last.nodeId, { ...last.patch, replaceConfig: true });
    }
  };

  const handleDeleteSelected = () => {
    if (canvasEditingDisabled) return;
    if (selectedEdge && onDisconnectEdge) {
      onDisconnectEdge(selectedEdge.id);
      setSelectedEdgeId(null);
      setConfirmDeleteSelectedArm(false);
      return;
    }
    if (selectedNode && onDeleteNode) {
      if (!confirmDeleteSelectedArm) {
        setConfirmDeleteSelectedArm(true);
        return;
      }
      setConfirmDeleteSelectedArm(false);
      onDeleteNode(selectedNode.id);
    }
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonDraft);
      setJsonError("");
      setJsonStatus("Copied JSON to clipboard.");
    } catch {
      setJsonError("Clipboard access was blocked. You can copy the JSON from the editor directly.");
    }
  };

  const handleDownloadJson = () => {
    const slug = build.system.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "magtar-system";
    const blob = new Blob([jsonDraft], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${slug}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setJsonError("");
    setJsonStatus(`Downloaded ${slug}.json.`);
  };

  const handleUploadJsonFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const content = await file.text();
      setJsonDraft(content);
      setJsonError("");
      setJsonStatus(`Loaded ${file.name}. Review and click Convert JSON to Visual Graph.`);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Could not read the selected JSON file.");
    }
  };

  const handleConvertJsonToGraph = async () => {
    const trimmed = jsonDraft.trim();
    if (!trimmed) {
      setJsonError("Paste or upload workflow JSON before converting.");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      setJsonError(`Invalid JSON syntax: ${err instanceof Error ? err.message : "Could not parse JSON."}`);
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      setJsonError("Workflow JSON must be a JSON object.");
      return;
    }
    if (!onImportJson) {
      const candidate = parsed as System;
      if (candidate.schemaVersion === 1 && candidate.workflow) {
        const result = validateSystem(candidate);
        if (!result.valid) {
          setJsonError(result.errors[0]?.message ?? "Workflow JSON failed validation.");
          return;
        }
      }
      setJsonError("JSON import handler is not attached to this workspace preview.");
      return;
    }

    setImportingJson(true);
    setJsonError("");
    setJsonStatus("");
    try {
      await onImportJson(trimmed);
      setActiveDrawer(null);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Could not convert JSON into a visual workflow.");
    } finally {
      setImportingJson(false);
    }
  };

  const toggleDrawer = (drawer: Exclude<ActiveDrawer, null>) => {
    setOverflowMenuOpen(false);
    setActiveDrawer((current) => (current === drawer ? null : drawer));
  };

  const validationResult = useMemo(() => validateSystem(build.system), [build.system]);
  const systemReady = build.status === "ready" && workflowNodes.length >= 3;
  const runPermissions = build.system.permissions;
  const pendingRunPermissions = runPermissions.filter((permission) => permission.state !== "granted");
  const hasConsequentialOrPendingPermissions = runPermissions.some(
    (permission) => permission.state !== "granted" || CONSEQUENTIAL_OPS.has(permission.operation),
  );
  const runAccessLabel = runPermissions.length === 0
    ? effectiveExecutionMode === "live"
      ? "Live AI + Web"
      : "Read-only · local sample data"
    : pendingRunPermissions.length
      ? `${pendingRunPermissions.length} to review`
      : `${runPermissions.length} granted`;

  const activePermissionCard = resolvePermissionCard(build, pendingApproval);
  const sortedVersions = useMemo(
    () => [...(versions ?? [])].sort((a, b) => b.version - a.version),
    [versions],
  );
  const selectedNodePermissions = selectedNode
    ? build.system.permissions.filter(
        (permission) =>
          permission.nodeId === selectedNode.id || selectedNode.permissionIds.includes(permission.id),
      )
    : [];
  const selectedNodeConnections = selectedNode
    ? build.system.workflow.connections.filter(
        (connection) => connection.sourceNodeId === selectedNode.id || connection.targetNodeId === selectedNode.id,
      )
    : [];
  const assignedAgent = selectedNode?.agentId
    ? build.system.agents.find((agent) => agent.id === selectedNode.agentId)
    : undefined;
  const nodeHasApprovalGate = selectedNodePermissions.some(
    (permission) =>
      permission.state === "requested" ||
      CONSEQUENTIAL_OPS.has(permission.operation),
  );
  const selectedNodeMetadata = selectedNode ? readNodeEditorMetadata(selectedNode, defaultModelLabel, workflowNodes) : null;
  const selectedNodeRole = selectedNode ? resolveNodeVisualRole(selectedNode, workflowNodes) : null;

  const modelChoices = useMemo(() => {
    const set = new Set<string>(CHAT_MODEL_OPTIONS);
    if (defaultModelLabel?.trim()) set.add(defaultModelLabel.trim());
    if (selectedChatModel.trim()) set.add(selectedChatModel.trim());
    return Array.from(set);
  }, [defaultModelLabel, selectedChatModel]);

  const proactiveHint = useMemo(
    () => buildProactiveCollaborationHint(build.system, scopedLatestRun, scopedImprovements),
    [build.system, scopedLatestRun, scopedImprovements],
  );
  const appliedHintIds = appliedHintIdsBySystem[build.system.id] ?? [];
  const visibleProactiveHint = proactiveHint && !appliedHintIds.includes(proactiveHint.id) ? proactiveHint : null;
  const threadMessages = collaborationMessages ?? localCollabMessagesBySystem[build.system.id] ?? [];

  const stepLogs = useMemo(
    () => projectLiveExecutionLogs(build.system, scopedLatestRun),
    [build.system, scopedLatestRun],
  );
  const activeStepLog = useMemo(() => {
    if (stepLogs.length === 0) return null;
    if (selectedLogNodeId) {
      const match = stepLogs.find((item) => item.nodeId === selectedLogNodeId);
      if (match) return match;
    }
    if (selectedNodeId) {
      const selectedMatch = stepLogs.find((item) => item.nodeId === selectedNodeId);
      if (selectedMatch) return selectedMatch;
    }
    const runningOrFailed = stepLogs.find((item) => item.status === "running" || item.status === "failed" || item.status === "needs-approval");
    return runningOrFailed ?? stepLogs[0];
  }, [selectedLogNodeId, selectedNodeId, stepLogs]);

  const handleToggleActiveClick = async () => {
    if (!onToggleActive || togglingActive || running || saving || build.status === "building") return;
    setActiveGateNotice("");
    if (!workflowActive) {
      if (!validationResult.valid) {
        setActiveGateNotice(validationResult.errors[0]?.message ?? "Fix workflow validation issues before activating.");
        setActiveTab("test");
        return;
      }
      if (activePermissionCard || hasConsequentialOrPendingPermissions) {
        setActiveGateNotice("Review and resolve workflow permissions in Test before activating.");
        setActiveTab("test");
        return;
      }
    }
    setTogglingActive(true);
    try {
      await onToggleActive(!workflowActive);
    } finally {
      setTogglingActive(false);
    }
  };

  const handleCopyActiveStepJson = async () => {
    if (!activeStepLog) return;
    try {
      await navigator.clipboard.writeText(activeStepLog.jsonOutput);
      setCopiedLogNodeId(activeStepLog.nodeId);
      window.setTimeout(() => setCopiedLogNodeId(null), 1600);
    } catch {
      // Clipboard blocked in non-secure context; ignore gracefully.
    }
  };

  const handleProactiveHintAction = async (hint: BuildCollaborationMessage) => {
    setAppliedHintIdsBySystem((prev) => ({
      ...prev,
      [build.system.id]: [...(prev[build.system.id] ?? []), hint.id],
    }));
    if (hint.id.startsWith("collab-hint-improvement-") && hint.actionRequest && onApplyImprovement) {
      onApplyImprovement(hint.actionRequest);
      appendLocalCollaborationMessage({
        id: `collab-applied-${Date.now()}`,
        role: "assistant",
        content: `Applied improvement: ${hint.content}`,
        createdAt: new Date().toISOString(),
        applied: true,
      });
      return;
    }
    if (hint.actionRequest) {
      await runModificationRequest(hint.actionRequest);
    }
  };

  const goalBreadcrumbLabel = build.system.goal.trim()
    ? build.system.goal.trim().slice(0, 28) + (build.system.goal.trim().length > 28 ? "…" : "")
    : "Local System";

  const liveLogHeaderStatus = running
    ? "running"
    : scopedLatestRun
      ? scopedLatestRun.run.status
      : build.status;

  return (
    <section className="build-workspace" aria-labelledby="build-title">
      <header className="build-workspace__header">
        <div className="build-workspace__heading">
          {onBackToChat && (
            <button
              type="button"
              className="secondary-action build-workspace__back-btn"
              onClick={onBackToChat}
              aria-label="Back to Chat"
            >
              ← Chat
            </button>
          )}

          <nav className="build-breadcrumb" aria-label="Workflow breadcrumb">
            <span className="build-breadcrumb__root">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="4" cy="4" r="1.6" stroke="currentColor" strokeWidth="1.4" />
                <circle cx="12" cy="4" r="1.6" stroke="currentColor" strokeWidth="1.4" />
                <circle cx="8" cy="12" r="1.6" stroke="currentColor" strokeWidth="1.4" />
                <path d="M5.4 5.1L6.9 10.5M10.6 5.1L9.1 10.5" stroke="currentColor" strokeWidth="1.3" />
              </svg>
              <span>Workflows</span>
            </span>
            <span className="build-breadcrumb__sep" aria-hidden="true">/</span>
            <span className="build-breadcrumb__goal" title={build.system.goal || "Local System"}>
              {goalBreadcrumbLabel}
            </span>
            <span className="build-breadcrumb__sep" aria-hidden="true">/</span>

            {renamingSystem && onRenameSystem ? (
              <form className="build-workspace__rename-form" onSubmit={handleRenameSubmit}>
                <input
                  type="text"
                  value={systemNameDraft}
                  onChange={(event) => setSystemNameDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setSystemNameDraft(build.system.name);
                      setRenamingSystem(false);
                    }
                  }}
                  aria-label="System name"
                  autoFocus
                />
                <button type="submit" className="secondary-action">Save</button>
                <button
                  type="button"
                  className="secondary-action"
                  onClick={() => {
                    setSystemNameDraft(build.system.name);
                    setRenamingSystem(false);
                  }}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className="build-breadcrumb__pill">
                <h1
                  id="build-title"
                  className={onRenameSystem ? "is-renamable" : undefined}
                  onClick={onRenameSystem ? () => { setSystemNameDraft(build.system.name); setRenamingSystem(true); } : undefined}
                  title={onRenameSystem ? "Click to rename workflow" : build.system.name}
                >
                  {build.system.name}
                </h1>
                {onRenameSystem && (
                  <button
                    type="button"
                    className="build-workspace__rename-btn"
                    onClick={() => {
                      setSystemNameDraft(build.system.name);
                      setRenamingSystem(true);
                    }}
                    aria-label="Rename system"
                    title="Rename system"
                  >
                    ✎
                  </button>
                )}
              </div>
            )}
          </nav>

          <span className={`state-label state-label--${build.status} build-workspace__version-status`}>
            v{build.system.version} · {humanStatus(build.status)}
          </span>
        </div>

        <div className="build-workspace__actions">
          <div className="build-active-switch-wrap">
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(workflowActive)}
              aria-label="Toggle workflow active schedule"
              className={`build-active-switch${workflowActive ? " is-active" : ""}`}
              disabled={!onToggleActive || togglingActive || running || saving || build.status === "building"}
              onClick={() => void handleToggleActiveClick()}
            >
              <span className="build-active-switch__thumb" aria-hidden="true" />
            </button>
            <span className="build-active-switch__label">Active</span>
          </div>

          <button
            type="button"
            className={`secondary-action${activeDrawer === "json" ? " is-active" : ""}`}
            onClick={() => toggleDrawer("json")}
          >
            Share
          </button>

          <button
            type="button"
            className="primary-action"
            onClick={onSave}
            disabled={saving || build.status !== "ready"}
          >
            {saving ? "Saving…" : hasUnsavedChanges ? "Save" : `Saved v${build.system.version}`}
          </button>

          {build.status === "building" && onPauseBuild ? (
            <button type="button" className="secondary-action build-workspace__stop-btn" onClick={onPauseBuild}>
              Pause build
            </button>
          ) : running && onCancelRun ? (
            <button type="button" className="secondary-action build-workspace__stop-btn" onClick={onCancelRun}>
              Cancel run
            </button>
          ) : (
            <button
              type="button"
              className="secondary-action build-workspace__run-btn"
              onClick={onRun}
              disabled={!systemReady || running || saving}
            >
              {running ? "Running…" : "Run"}
            </button>
          )}

          <div className="build-overflow-menu" ref={overflowMenuRef}>
            <button
              type="button"
              className={`secondary-action build-overflow-menu__trigger${overflowMenuOpen ? " is-active" : ""}`}
              aria-haspopup="menu"
              aria-expanded={overflowMenuOpen}
              aria-label="More workflow actions"
              onClick={() => setOverflowMenuOpen((open) => !open)}
            >
              ⋯
            </button>
            {overflowMenuOpen && (
              <div className="build-overflow-menu__popover" role="menu" aria-label="Workflow actions">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => toggleDrawer("json")}
                >
                  <span>Import / Export JSON</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => toggleDrawer("versions")}
                >
                  <span>Versions ({sortedVersions.length})</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => toggleDrawer("agents")}
                >
                  <span>AI Agents ({build.system.agents.length})</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => toggleDrawer("schedule")}
                >
                  <span>Schedule</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setStepsDrawerOpen((open) => !open);
                    setOverflowMenuOpen(false);
                  }}
                >
                  <span>{stepsDrawerOpen ? "Hide Steps Index" : "Steps Index"}</span>
                </button>
                {(onChangeExecutionMode || executionMode !== undefined) && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!onChangeExecutionMode || running || saving}
                    onClick={() => {
                      onChangeExecutionMode?.(effectiveExecutionMode === "live" ? "fixture" : "live");
                      setOverflowMenuOpen(false);
                    }}
                  >
                    <span>Execution mode: {effectiveExecutionMode === "live" ? "Live AI" : "Sample data"}</span>
                  </button>
                )}
                {onDuplicate && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={saving || running || build.status === "building" || workflowNodes.length === 0}
                    onClick={() => {
                      setOverflowMenuOpen(false);
                      onDuplicate();
                    }}
                  >
                    <span>Duplicate workflow</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOverflowMenuOpen(false);
                    onOpenActivity();
                  }}
                >
                  <span>View full Activity</span>
                </button>
                {onDeleteSystem && (
                  confirmDeleteSystem ? (
                    <div className="build-overflow-menu__confirm" role="group" aria-label="Confirm workflow deletion">
                      <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        disabled={saving || running || build.status === "building"}
                        onClick={() => {
                          setConfirmDeleteSystem(false);
                          setOverflowMenuOpen(false);
                          onDeleteSystem();
                        }}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => setConfirmDeleteSystem(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      className="is-danger"
                      disabled={saving || running || build.status === "building"}
                      onClick={() => setConfirmDeleteSystem(true)}
                    >
                      <span>Delete workflow</span>
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className={`build-workspace__columns${propertiesCollapsed ? " is-properties-collapsed" : ""}`}>
        <div className="build-stage">
          <div className="build-stage__top-bar">
            <div className="build-view-tabs" role="tablist" aria-label="Workflow views">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "editor"}
                className={`build-view-tab${activeTab === "editor" ? " is-active" : ""}`}
                onClick={() => setActiveTab("editor")}
              >
                Editor
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "executions"}
                className={`build-view-tab${activeTab === "executions" ? " is-active" : ""}`}
                onClick={() => setActiveTab("executions")}
              >
                Executions
                {scopedRuns.length > 0 && <span className="build-view-tab__count">{scopedRuns.length}</span>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "test"}
                className={`build-view-tab${activeTab === "test" ? " is-active" : ""}`}
                onClick={() => setActiveTab("test")}
              >
                Test
                {(activePermissionCard || !validationResult.valid) && (
                  <span className="build-view-tab__alert-dot" aria-hidden="true" />
                )}
              </button>
            </div>

            {activeTab === "editor" && (
              <div className="build-canvas-toolbar">
                {selectedEdge && onDisconnectEdge && (
                  <button
                    type="button"
                    className="secondary-action build-canvas-column__disconnect-btn"
                    disabled={canvasEditingDisabled}
                    onClick={() => {
                      onDisconnectEdge(selectedEdge.id);
                      setSelectedEdgeId(null);
                    }}
                  >
                    Disconnect edge
                  </button>
                )}
                {onAddNode && (
                  <div className="build-add-step" ref={addMenuRef}>
                    <button
                      type="button"
                      className={`secondary-action build-add-step__trigger${addMenuOpen ? " is-active" : ""}`}
                      aria-expanded={addMenuOpen}
                      aria-haspopup="menu"
                      disabled={canvasEditingDisabled}
                      onClick={() => setAddMenuOpen((open) => !open)}
                    >
                      + Add step
                    </button>
                    {addMenuOpen && (
                      <div className="build-add-step__menu" role="menu" aria-label="Add workflow step">
                        {ADD_STEP_OPTIONS.map((option) => (
                          <button
                            key={option.kind}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onAddNode(option.kind);
                              setAddMenuOpen(false);
                            }}
                          >
                            <strong>{option.label}</strong>
                            <span>{option.description}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className={`secondary-action${stepsDrawerOpen ? " is-active" : ""}`}
                  aria-expanded={stepsDrawerOpen}
                  onClick={() => setStepsDrawerOpen((open) => !open)}
                >
                  Steps ({workflowNodes.length})
                </button>
                {propertiesCollapsed && (
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setPropertiesCollapsed(false)}
                  >
                    Properties
                  </button>
                )}
              </div>
            )}
          </div>

          {(activeTab === "editor" || activeTab === "test") && activePermissionCard && (
            <section
              className="build-permission-card"
              role="region"
              aria-label="Action permission required"
            >
              <div className="build-permission-card__header">
                <div className="build-permission-card__title">
                  <span className="state-label state-label--needs-approval">
                    <span className="status-dot status-dot--active" aria-hidden="true" />
                    ACTION PERMISSION
                    {activePermissionCard.requestedCount > 1 ? ` · 1/${activePermissionCard.requestedCount}` : ""}
                  </span>
                  <h2>{activePermissionCard.nodeTitle}</h2>
                </div>
                <div className="build-permission-card__meta">
                  <span className="build-permission-card__pill">{activePermissionCard.operation}</span>
                  <span className="build-permission-card__scope">{activePermissionCard.resourceScope}</span>
                </div>
              </div>
              <p className="build-permission-card__summary">{activePermissionCard.summary}</p>
              <div className="build-permission-card__actions">
                <button
                  type="button"
                  className="primary-action"
                  onClick={() => onApprovePermission?.(activePermissionCard.approval)}
                  disabled={!onApprovePermission}
                >
                  Approve for this run
                </button>
                <button
                  type="button"
                  className="secondary-action"
                  onClick={() => onDenyPermission?.(activePermissionCard.approval)}
                  disabled={!onDenyPermission}
                >
                  Deny
                </button>
              </div>
            </section>
          )}

          {activeTab === "editor" && (
            <div className="build-stage__editor-body">
              {stepsDrawerOpen && (
                <aside className="build-steps-panel report-panel" data-workspace-drawer="steps" aria-label="Workflow steps">
                  <div className="report-panel__header">
                    <span className="telemetry">STEPS INDEX</span>
                    <button
                      type="button"
                      className="build-panel-close"
                      aria-label="Close steps index"
                      onClick={() => setStepsDrawerOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <div className="report-panel__body build-steps-panel__body">
                    <details className="build-run-access">
                      <summary>
                        <span className="telemetry">RUN ACCESS</span>
                        <span className={runPermissions.length === 0 ? "build-run-access__scope" : undefined}>{runAccessLabel}</span>
                      </summary>
                      {runPermissions.length === 0 ? (
                        <p>Workflow runs read bundled opportunity sample data unless Live AI is enabled.</p>
                      ) : (
                        <ul>
                          {runPermissions.map((permission) => (
                            <li key={permission.id}>
                              <span>{permission.operation} · {permission.resourceScope}</span>
                              <span className={`build-run-access__state build-run-access__state--${permission.state}`}>{permission.state}</span>
                              <small>{permission.purpose}</small>
                            </li>
                          ))}
                        </ul>
                      )}
                    </details>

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
              )}

              <div className="canvas-surface build-canvas" role="region" aria-label="Workflow canvas">
                {workflowNodes.length ? (
                  <ReactFlow<CanvasNode, CanvasEdge>
                    nodes={nodes}
                    edges={projectedEdges}
                    nodeTypes={nodeTypes}
                    onNodesChange={handleNodeChanges}
                    onNodeClick={(_event, node) => {
                      handleCanvasSelectNode(node.id);
                    }}
                    onEdgeClick={(_event, edge) => {
                      setSelectedEdgeId(edge.id);
                      setConfirmDeleteSelectedArm(false);
                    }}
                    onEdgeDoubleClick={
                      onDisconnectEdge && !canvasEditingDisabled
                        ? (_event, edge) => {
                            onDisconnectEdge(edge.id);
                            setSelectedEdgeId(null);
                          }
                        : undefined
                    }
                    onConnect={
                      onConnectNodes && !canvasEditingDisabled
                        ? handleConnect
                        : undefined
                    }
                    onPaneClick={() => {
                      setSelectedEdgeId(null);
                      setConfirmDeleteSelectedArm(false);
                      setAddMenuOpen(false);
                    }}
                    onNodeDragStop={handleNodeDragStop}
                    nodesFocusable
                    edgesFocusable
                    nodesDraggable={!running}
                    nodesConnectable={Boolean(onConnectNodes) && !canvasEditingDisabled}
                    edgesReconnectable={false}
                    minZoom={0.2}
                    deleteKeyCode={null}
                    panOnScroll
                    ariaLabelConfig={{
                      "node.a11yDescription.default": "{label}, {type} node, {selected}, {position}",
                      "edge.a11yDescription.default": "Edge from {source} to {target}",
                    }}
                  >
                    <FitCompletedGraph ready={build.status === "ready"} building={build.status === "building"} graphIdentity={graphIdentity} />
                    <Background color="rgb(255 255 255 / 10%)" gap={20} size={1} />
                    <CanvasFloatingControls
                      canUndo={undoStack.length > 0 && !canvasEditingDisabled}
                      canDelete={Boolean((selectedEdge && onDisconnectEdge) || (selectedNode && onDeleteNode)) && !canvasEditingDisabled}
                      confirmDeleteLabel={
                        confirmDeleteSelectedArm && selectedNode
                          ? `Click trash again to delete "${selectedNode.title}"`
                          : undefined
                      }
                      onUndo={handleUndo}
                      onDeleteSelected={handleDeleteSelected}
                    />
                  </ReactFlow>
                ) : (
                  <div className="build-canvas__empty">
                    <div className="build-canvas__empty-mark" aria-hidden="true"><span /><span /><span /></div>
                    <p className="telemetry">SYSTEM MAP / STANDBY</p>
                    <h2>{build.status === "building" ? "Planning your workflow…" : "Your workflow will appear here."}</h2>
                    <p>{build.status === "building"
                      ? "Preparing a reviewable plan. Nothing will run until you choose to run it."
                      : "Describe the workflow you want to build in AI collaboration chat below, or click Share to import JSON."}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "executions" && (
            <div className="build-tab-panel" role="tabpanel" aria-label="Workflow executions">
              <div className="build-tab-panel__header">
                <div>
                  <p className="telemetry">SYSTEM EXECUTIONS</p>
                  <h2>{build.system.name} · Run History</h2>
                </div>
                <button type="button" className="secondary-action" onClick={onOpenActivity}>
                  Open full Activity
                </button>
              </div>
              {scopedRuns.length === 0 ? (
                <div className="build-tab-empty">
                  <p className="telemetry">NO EXECUTIONS YET</p>
                  <p className="muted">Run this workflow or launch a check in the Test tab to inspect per-step execution history and artifacts.</p>
                </div>
              ) : (
                <div className="build-executions-grid">
                  <ul className="build-executions-list" aria-label="System runs">
                    {scopedRuns.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className={`build-executions-row${scopedLatestRun?.run.id === item.id ? " is-selected" : ""}`}
                          onClick={() => onSelectRun?.(item.id)}
                        >
                          <div className="build-executions-row__top">
                            <span className={`state-label state-label--${item.status}`}>{humanStatus(item.status)}</span>
                            <span className="mono">v{item.systemVersion}</span>
                          </div>
                          <span className="build-executions-row__time">{formatSavedTimestamp(item.startedAt)}</span>
                          <span className="muted">{item.artifactIds.length} artifact{item.artifactIds.length === 1 ? "" : "s"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="build-executions-detail">
                    {scopedLatestRun ? (
                      <>
                        <div className="build-executions-detail__meta">
                          <span className={`state-label state-label--${scopedLatestRun.run.status}`}>{humanStatus(scopedLatestRun.run.status)}</span>
                          <span className="mono">{scopedLatestRun.events.length} events · {scopedLatestRun.artifacts.length} artifacts</span>
                        </div>
                        <ul className="build-executions-events">
                          {scopedLatestRun.events.map((evt) => (
                            <li key={evt.eventId}>
                              <span className="mono build-executions-events__seq">#{evt.sequence}</span>
                              <strong>{evt.type}</strong>
                              <span className="muted">{formatSavedTimestamp(evt.occurredAt)}</span>
                            </li>
                          ))}
                        </ul>
                        {scopedLatestRun.artifacts.length > 0 && (
                          <div className="build-executions-artifacts">
                            <h3>Outputs</h3>
                            {scopedLatestRun.artifacts.map((art) => (
                              <article key={art.id} className="build-executions-artifact-card">
                                <strong>{art.title}</strong>
                                <p>{art.summary}</p>
                              </article>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="muted">Select a run on the left to inspect its events and artifacts.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === "test" && (
            <div className="build-tab-panel" role="tabpanel" aria-label="Workflow preflight and test">
              <div className="build-tab-panel__header">
                <div>
                  <p className="telemetry">PRE-FLIGHT &amp; PERMISSIONS</p>
                  <h2>Test &amp; Validate Workflow</h2>
                </div>
                <button
                  type="button"
                  className="primary-action"
                  onClick={onRun}
                  disabled={!systemReady || running || saving}
                >
                  {running ? "Running test…" : "Run test"}
                </button>
              </div>

              {activeGateNotice && (
                <div className="build-test-notice" role="status">
                  {activeGateNotice}
                </div>
              )}

              <div className="build-test-grid">
                <section className="build-test-card">
                  <h3>Validation Checklist</h3>
                  <p className={validationResult.valid ? "success-text" : "error-text"}>
                    {validationResult.valid
                      ? `All checks passed (${workflowNodes.length} steps, ${build.system.workflow.connections.length} connections).`
                      : `${validationResult.errors.length} validation issue${validationResult.errors.length === 1 ? "" : "s"} found.`}
                  </p>
                  {!validationResult.valid && (
                    <ul className="build-test-errors">
                      {validationResult.errors.map((err, index) => (
                        <li key={`${err.code}-${index}`}>
                          <span>{err.message}</span>
                          {err.entityId && workflowNodes.some((n) => n.id === err.entityId) && (
                            <button
                              type="button"
                              className="secondary-action"
                              onClick={() => {
                                onSelectNode(err.entityId!);
                                setPropertiesCollapsed(false);
                                setActiveTab("editor");
                              }}
                            >
                              Inspect step
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="build-test-card">
                  <h3>Execution Mode &amp; Access Scope</h3>
                  <p className="muted">Current access: <strong>{runAccessLabel}</strong></p>
                  {(onChangeExecutionMode || executionMode !== undefined) && (
                    <div className="build-workspace__mode-pill" role="group" aria-label="Execution mode">
                      <button
                        type="button"
                        className={`build-workspace__mode-option${effectiveExecutionMode === "live" ? " is-active" : ""}`}
                        aria-pressed={effectiveExecutionMode === "live"}
                        disabled={!onChangeExecutionMode || running || saving}
                        onClick={() => onChangeExecutionMode?.("live")}
                      >
                        Live AI
                      </button>
                      <button
                        type="button"
                        className={`build-workspace__mode-option${effectiveExecutionMode === "fixture" ? " is-active" : ""}`}
                        aria-pressed={effectiveExecutionMode === "fixture"}
                        disabled={!onChangeExecutionMode || running || saving}
                        onClick={() => onChangeExecutionMode?.("fixture")}
                      >
                        Sample data
                      </button>
                    </div>
                  )}

                  {permissionToggleHandler && (
                    <div className="build-test-node-perms">
                      <p className="telemetry">STEP PERMISSION GATES</p>
                      <ul>
                        {workflowNodes.map((node) => {
                          const nodeHasGate = build.system.permissions.some(
                            (p) =>
                              (p.nodeId === node.id || node.permissionIds.includes(p.id)) &&
                              (p.state === "requested" || CONSEQUENTIAL_OPS.has(p.operation)),
                          );
                          return (
                            <li key={node.id}>
                              <span>{node.title}</span>
                              <button
                                type="button"
                                className="secondary-action"
                                aria-pressed={nodeHasGate}
                                disabled={canvasEditingDisabled}
                                onClick={() => permissionToggleHandler(node.id)}
                              >
                                {nodeHasGate ? "Grant read-only" : "Require approval check"}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {build.error && (
            <div className="build-error" role="alert">
              <strong>BUILD STOPPED</strong>
              <span>{build.error.message}</span>
            </div>
          )}
        </div>

        {!propertiesCollapsed && (
          <>
            <div
              className="build-inspector-backdrop"
              onClick={() => setPropertiesCollapsed(true)}
              aria-hidden="true"
            />
            <aside className="build-inspector report-panel" data-workspace-drawer="inspector" aria-label="Properties inspector">
            <div className="report-panel__header build-inspector__header">
              <div className="build-inspector__header-left">
                <span className="build-inspector__title">Properties</span>
                {selectedNode && (
                  <span className="build-inspector__id-pill" title={selectedNode.id}>
                    ID: {formatShortId(selectedNode.id)}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="build-panel-close"
                aria-label="Close properties panel"
                onClick={() => setPropertiesCollapsed(true)}
              >
                ×
              </button>
            </div>

            <div className="report-panel__body build-inspector__body">
              {selectedNode ? (
                <>
                  <label htmlFor="inspector-title">NODE NAME</label>
                  <input
                    id="inspector-title"
                    value={selectedTitle}
                    onChange={(event) => setSelectedTitle(event.target.value)}
                  />

                  <label htmlFor="inspector-purpose">DESCRIPTION</label>
                  <textarea
                    id="inspector-purpose"
                    value={selectedPurpose}
                    onChange={(event) => setSelectedPurpose(event.target.value)}
                    rows={3}
                  />

                  <label htmlFor="inspector-chat-model">CHAT MODEL</label>
                  <select
                    id="inspector-chat-model"
                    value={selectedChatModel}
                    onChange={(event) => {
                      const nextModel = event.target.value;
                      setSelectedChatModel(nextModel);
                      syncStructuredIntoConfig({ chatModel: nextModel });
                    }}
                  >
                    {modelChoices.map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))}
                  </select>

                  <div className="build-inspector__param-grid">
                    <div className="build-inspector__param-field">
                      <label htmlFor="inspector-max-iterations">Max Iterations</label>
                      <input
                        id="inspector-max-iterations"
                        type="number"
                        min={1}
                        max={100}
                        value={selectedMaxIterations}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setSelectedMaxIterations(raw);
                          const parsed = Number(raw);
                          if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 100) {
                            syncStructuredIntoConfig({ maxIterations: parsed });
                          }
                        }}
                      />
                    </div>
                    <div className="build-inspector__param-field">
                      <label htmlFor="inspector-memory-limit">Memory limit</label>
                      <input
                        id="inspector-memory-limit"
                        type="text"
                        value={selectedMemoryLimit}
                        onChange={(event) => {
                          const nextMem = event.target.value;
                          setSelectedMemoryLimit(nextMem);
                          syncStructuredIntoConfig({ memoryLimit: nextMem });
                        }}
                      />
                    </div>
                  </div>

                  <label htmlFor="inspector-agent">ASSIGNED AGENT</label>
                  <select
                    id="inspector-agent"
                    value={selectedNode.agentId ?? ""}
                    disabled={!onAssignNodeAgent || canvasEditingDisabled}
                    onChange={(event) => onAssignNodeAgent?.(selectedNode.id, event.target.value || undefined)}
                  >
                    <option value="">Unassigned (default worker)</option>
                    {build.system.agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name} ({agent.role})
                      </option>
                    ))}
                  </select>
                  {assignedAgent && (
                    <p className="build-inspector__agent-note">{assignedAgent.purpose}</p>
                  )}

                  <button className="primary-action build-inspector__apply-btn" type="button" onClick={handleApplyEdit}>
                    Apply changes
                  </button>
                  {configError && <p className="error-text" role="alert">{configError}</p>}
                  {editNotice && <p className="success-text" role="status">{editNotice}</p>}

                  <details className="build-inspector__section">
                    <summary>AI &amp; Quick Edit</summary>
                    <div className="build-inspector__operator-edit">
                      <p className="muted">Describe a scoped change and preview it before applying to this step.</p>
                      <form onSubmit={(event) => void handleSuggestEdit(event)}>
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
                          disabled={suggestingEdit || canvasEditingDisabled}
                        />
                        <button
                          className="secondary-action"
                          type="submit"
                          disabled={!editRequest.trim() || suggestingEdit || canvasEditingDisabled}
                        >
                          {suggestingEdit ? "Thinking…" : "Preview change"}
                        </button>
                      </form>
                      {editProposalError && <p className="error-text" role="alert">{editProposalError}</p>}
                      {editProposal && (
                        <div className="build-inspector__proposal" role="region" aria-label="Proposed node change">
                          <strong>
                            PROPOSED CHANGE{editProposal.action ? ` · ${editProposal.action.toUpperCase()}` : ""}
                          </strong>
                          <p>{editProposal.explanation}</p>
                          {editProposal.patch !== undefined && (
                            <pre>{JSON.stringify(editProposal.patch, null, 2)}</pre>
                          )}
                          <button className="primary-action" type="button" onClick={handleApplySuggestion}>
                            Apply this scoped edit
                          </button>
                        </div>
                      )}
                    </div>
                  </details>

                  <details className="build-inspector__section">
                    <summary>Tools, Ports &amp; Permissions</summary>
                    <div className="build-inspector__details">
                      {(selectedNodeRole === "agent" || (selectedNodeMetadata && selectedNodeMetadata.agentTools.length > 0)) && (
                        <div className="build-inspector__port-group">
                          <strong>AI Agent Tools</strong>
                          {selectedNodeMetadata?.agentTools.map((tool) => (
                            <div key={tool.id} className="build-inspector__connection-row">
                              <span>{tool.label}</span>
                              <button
                                type="button"
                                className="secondary-action build-inspector__connection-remove"
                                disabled={canvasEditingDisabled}
                                onClick={() => handleMaterializeAndRemoveTool(selectedNode.id, tool.id)}
                              >
                                Remove
                              </button>
                            </div>
                          ))}
                          <div className="build-inspector__tool-add-row">
                            <input
                              type="text"
                              value={newInspectorToolLabel}
                              onChange={(event) => setNewInspectorToolLabel(event.target.value)}
                              placeholder="Add tool…"
                              aria-label="Add agent tool"
                            />
                            <button
                              type="button"
                              className="secondary-action"
                              disabled={!newInspectorToolLabel.trim() || canvasEditingDisabled}
                              onClick={() => {
                                handleMaterializeAndAddTool(selectedNode.id, newInspectorToolLabel, "custom");
                                setNewInspectorToolLabel("");
                              }}
                            >
                              Add
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="build-inspector__port-group">
                        <strong>Inputs</strong>
                        {selectedNode.inputs.length ? selectedNode.inputs.map((port) => <span key={port.id}>{port.label} · {port.dataType}</span>) : <span>None</span>}
                      </div>
                      <div className="build-inspector__port-group">
                        <strong>Outputs</strong>
                        {selectedNode.outputs.length ? selectedNode.outputs.map((port) => <span key={port.id}>{port.label} · {port.dataType}</span>) : <span>None</span>}
                      </div>
                      <div className="build-inspector__port-group">
                        <strong>Connections</strong>
                        {selectedNodeConnections.length ? (
                          selectedNodeConnections.map((connection) => {
                            const isOutgoing = connection.sourceNodeId === selectedNode.id;
                            const peerNode = workflowNodes.find(
                              (item) => item.id === (isOutgoing ? connection.targetNodeId : connection.sourceNodeId),
                            );
                            return (
                              <div key={connection.id} className="build-inspector__connection-row">
                                <span>
                                  {isOutgoing ? `→ ${peerNode?.title ?? connection.targetNodeId}` : `← ${peerNode?.title ?? connection.sourceNodeId}`}
                                </span>
                                {onDisconnectEdge && (
                                  <button
                                    type="button"
                                    className="secondary-action build-inspector__connection-remove"
                                    disabled={canvasEditingDisabled}
                                    onClick={() => onDisconnectEdge(connection.id)}
                                    aria-label={`Disconnect ${isOutgoing ? "to" : "from"} ${peerNode?.title ?? "step"}`}
                                  >
                                    Remove
                                  </button>
                                )}
                              </div>
                            );
                          })
                        ) : (
                          <span>No connections</span>
                        )}
                      </div>
                      <div className="build-inspector__port-group">
                        <strong>Access</strong>
                        {selectedNodePermissions.length ? (
                          selectedNodePermissions.map((permission) => (
                            <span key={permission.id}>
                              {permission.operation} · {permission.resourceScope} · {permission.state}
                            </span>
                          ))
                        ) : (
                          <span>Read-only · bundled fixture data</span>
                        )}
                      </div>
                      {permissionToggleHandler && (
                        <div className="build-inspector__permission-toggle">
                          <button
                            type="button"
                            className="secondary-action"
                            aria-pressed={nodeHasApprovalGate}
                            disabled={canvasEditingDisabled}
                            onClick={() => permissionToggleHandler(selectedNode.id)}
                          >
                            {nodeHasApprovalGate ? "Grant read-only" : "Require approval check"}
                          </button>
                          <small className="muted">
                            {nodeHasApprovalGate
                              ? "Approval gate active on this step. Toggle back to read-only anytime."
                              : "Test fail-closed action permission gating on this step."}
                          </small>
                        </div>
                      )}
                      <div className="build-inspector__port-group">
                        <strong>Latest result</strong>
                        <span>{selectedNode.latestArtifactId ? `Artifact ${selectedNode.latestArtifactId}` : "No run output yet"}</span>
                      </div>
                    </div>
                  </details>

                  <details className="build-inspector__section build-inspector__advanced">
                    <summary>Advanced JSON</summary>
                    <label htmlFor="inspector-config">CONFIGURATION / JSON</label>
                    <textarea
                      id="inspector-config"
                      className="build-inspector__config"
                      value={selectedConfig}
                      onChange={(event) => handleConfigTextareaChange(event.target.value)}
                      rows={7}
                      spellCheck={false}
                    />
                  </details>

                  {onDeleteNode && (
                    <div className="build-inspector__danger-zone">
                      {confirmDeleteNodeId === selectedNode.id ? (
                        <div className="build-inspector__danger-confirm" role="group" aria-label="Confirm step deletion">
                          <button
                            type="button"
                            className="secondary-action build-inspector__delete-btn is-confirming"
                            disabled={canvasEditingDisabled}
                            onClick={() => {
                              setConfirmDeleteNodeId(null);
                              onDeleteNode(selectedNode.id);
                            }}
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            className="secondary-action"
                            onClick={() => setConfirmDeleteNodeId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="secondary-action build-inspector__delete-btn"
                          disabled={canvasEditingDisabled}
                          onClick={() => setConfirmDeleteNodeId(selectedNode.id)}
                        >
                          Delete step
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="build-inspector__empty">
                  <p className="telemetry">COMPONENT / NONE SELECTED</p>
                  <h2>Select a node</h2>
                  <p>Select any node on the canvas to edit its name, model, limits, and permissions.</p>
                </div>
              )}
            </div>
          </aside>
          </>
        )}
      </div>

      <section className={`build-dock${dockCollapsed ? " is-collapsed" : ""}`} aria-label="AI collaboration and live execution logs">
        <div className="build-dock__chat">
          <header className="build-dock__header">
            <div className="build-dock__header-left">
              <h2>AI collaboration chat</h2>
              {canModifyGraph && (
                <div className="build-dock__mode-pill" role="group" aria-label="Collaboration mode">
                  <button
                    type="button"
                    className={`build-dock__mode-btn${effectiveComposerMode === "update" ? " is-active" : ""}`}
                    aria-pressed={effectiveComposerMode === "update"}
                    disabled={canvasEditingDisabled || modifyingWorkflow}
                    onClick={() => setComposerMode("update")}
                  >
                    Update graph
                  </button>
                  <button
                    type="button"
                    className={`build-dock__mode-btn${effectiveComposerMode === "generate" ? " is-active" : ""}`}
                    aria-pressed={effectiveComposerMode === "generate"}
                    disabled={canvasEditingDisabled || modifyingWorkflow}
                    onClick={() => setComposerMode("generate")}
                  >
                    New graph
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              className="build-dock__collapse-btn"
              aria-expanded={!dockCollapsed}
              aria-label={dockCollapsed ? "Expand bottom dock" : "Collapse bottom dock"}
              onClick={() => setDockCollapsed((collapsed) => !collapsed)}
            >
              {dockCollapsed ? "⌃" : "⌄"}
            </button>
          </header>

          {!dockCollapsed && (
            <>
              <div className="build-dock__chat-messages">
                {visibleProactiveHint && (
                  <article className="build-dock__message build-dock__message--hint">
                    <p>{visibleProactiveHint.content}</p>
                    {visibleProactiveHint.actionLabel && (
                      <button
                        type="button"
                        className="secondary-action build-dock__hint-cta"
                        disabled={modifyingWorkflow || canvasEditingDisabled}
                        onClick={() => void handleProactiveHintAction(visibleProactiveHint)}
                      >
                        {visibleProactiveHint.actionLabel}
                      </button>
                    )}
                  </article>
                )}
                {threadMessages.map((msg) => (
                  <article
                    key={msg.id}
                    className={`build-dock__message build-dock__message--${msg.role}`}
                  >
                    <p>{msg.content}</p>
                  </article>
                ))}
                {!visibleProactiveHint && threadMessages.length === 0 && (
                  <p className="muted build-dock__empty-copy">
                    Describe what workflow to build or ask Magtar to refine steps, filters, or ranking criteria.
                  </p>
                )}
              </div>

              <form className="build-dock__composer" onSubmit={(event) => void handleComposerSubmit(event)}>
                <input
                  id="build-goal"
                  type="text"
                  value={effectiveComposerMode === "update" ? modifyDraft : goalDraft}
                  onChange={(event) => {
                    if (effectiveComposerMode === "update") {
                      setModifyDraft(event.target.value);
                    } else {
                      setGoalDraft(event.target.value);
                    }
                  }}
                  placeholder={
                    effectiveComposerMode === "update"
                      ? "Type a message…"
                      : "Describe the workflow you want to build…"
                  }
                  aria-label="AI collaboration message"
                  disabled={canvasEditingDisabled || modifyingWorkflow}
                />
                <button
                  type="submit"
                  className="build-dock__send-btn"
                  aria-label={effectiveComposerMode === "update" ? "Send collaboration message" : "Generate workflow"}
                  disabled={
                    !(effectiveComposerMode === "update" ? modifyDraft.trim() : goalDraft.trim()) ||
                    canvasEditingDisabled ||
                    modifyingWorkflow
                  }
                >
                  {modifyingWorkflow ? "…" : "➤"}
                </button>
              </form>
            </>
          )}
        </div>

        <div className="build-dock__logs">
          <header className="build-dock__header">
            <div className="build-dock__header-left">
              <h2>Live execution logs</h2>
              <button
                type="button"
                className="build-dock__collapse-btn build-dock__collapse-btn--mobile-only"
                aria-expanded={!dockCollapsed}
                aria-label={dockCollapsed ? "Expand bottom dock" : "Collapse bottom dock"}
                onClick={() => setDockCollapsed((collapsed) => !collapsed)}
              >
                {dockCollapsed ? "⌃" : "⌄"}
              </button>
            </div>
            <div className="build-dock__logs-meta">
              <span className={`build-logs__status-pill${running ? " is-running" : ""}`}>
                <span className="build-logs__status-dot" aria-hidden="true" />
                <span>status: {liveLogHeaderStatus}</span>
              </span>
              <span className="build-logs__version-tag">v{build.system.version}</span>
              <button
                type="button"
                className="build-logs__copy-btn"
                title={copiedLogNodeId ? "Copied JSON" : "Copy step JSON"}
                aria-label="Copy execution log JSON"
                disabled={!activeStepLog}
                onClick={() => void handleCopyActiveStepJson()}
              >
                {copiedLogNodeId ? "✓" : "⧉"}
              </button>
            </div>
          </header>

          {!dockCollapsed && (
            <div className="build-dock__logs-body">
              {stepLogs.length === 0 ? (
                <div className="build-dock__logs-empty">
                  <p className="muted">Workflow step logs will appear here once steps are generated or run.</p>
                </div>
              ) : (
                <>
                  <ul className="build-logs__steps" aria-label="Execution step status">
                    {stepLogs.map((step) => {
                      const isActive = activeStepLog?.nodeId === step.nodeId;
                      return (
                        <li key={step.nodeId}>
                          <button
                            type="button"
                            className={`build-logs__step-row build-logs__step-row--${step.status}${isActive ? " is-active" : ""}`}
                            onClick={() => {
                              setSelectedLogNodeId(step.nodeId);
                              onSelectNode(step.nodeId);
                            }}
                          >
                            <StepLogStatusGlyph status={step.status} />
                            <span className="build-logs__step-label">{step.shortLabel}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="build-logs__viewer" aria-live="polite">
                    {activeStepLog && (
                      <>
                        <div className="build-logs__processing-line">{activeStepLog.processingLine}</div>
                        <pre className="build-logs__json">
                          {renderColoredJsonLines(activeStepLog.jsonOutput)}
                        </pre>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </section>

      {activeDrawer === "json" && (
        <div
          className="build-overlay"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setActiveDrawer(null);
          }}
        >
          <div className="build-json-modal" role="dialog" aria-modal="true" aria-labelledby="json-modal-title">
            <header className="build-overlay__header">
              <div>
                <p className="eyebrow">MAGTAR / WORKFLOW JSON</p>
                <h2 id="json-modal-title">Share, export, or import JSON</h2>
              </div>
              <button type="button" className="secondary-action" onClick={() => setActiveDrawer(null)} aria-label="Close JSON dialog">
                Close
              </button>
            </header>

            <div className="build-json-modal__toolbar">
              <button type="button" className="secondary-action" onClick={() => void handleCopyJson()} disabled={!jsonDraft.trim()}>
                Copy JSON
              </button>
              <button type="button" className="secondary-action" onClick={handleDownloadJson} disabled={!jsonDraft.trim()}>
                Download .json
              </button>
              <label className="build-json-modal__upload">
                <span>Upload .json file</span>
                <input type="file" accept=".json,application/json" onChange={(event) => void handleUploadJsonFile(event)} />
              </label>
              <button
                type="button"
                className="secondary-action"
                onClick={() => {
                  setJsonDraft(serializedLiveJson);
                  setJsonError("");
                  setJsonStatus("Reset editor to current visual graph JSON.");
                }}
              >
                Sync from canvas
              </button>
            </div>

            <label className="build-json-modal__label" htmlFor="workflow-json-editor">
              SYSTEM DEFINITION JSON
            </label>
            <textarea
              id="workflow-json-editor"
              className="build-json-modal__editor"
              value={jsonDraft}
              onChange={(event) => {
                setJsonDraft(event.target.value);
                setJsonError("");
              }}
              spellCheck={false}
              rows={15}
            />

            {jsonStatus && <p className="success-text build-json-modal__feedback" role="status">{jsonStatus}</p>}
            {jsonError && <p className="error-text build-json-modal__feedback" role="alert">{jsonError}</p>}

            <footer className="build-json-modal__footer">
              <p className="muted">Paste or upload a Magtar system JSON file to validate and render it onto the visual canvas.</p>
              <div className="build-json-modal__footer-actions">
                <button type="button" className="secondary-action" onClick={() => setActiveDrawer(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-action"
                  onClick={() => void handleConvertJsonToGraph()}
                  disabled={importingJson || !jsonDraft.trim()}
                >
                  {importingJson ? "Converting…" : "Convert JSON to Visual Graph"}
                </button>
              </div>
            </footer>
          </div>
        </div>
      )}

      {(activeDrawer === "versions" || activeDrawer === "schedule" || activeDrawer === "agents") && (
        <div
          className="build-overlay build-overlay--drawer"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setActiveDrawer(null);
          }}
        >
          <aside
            className="build-slideover"
            role="dialog"
            aria-modal="true"
            aria-labelledby="slideover-title"
          >
            <header className="build-overlay__header">
              <div>
                <p className="eyebrow">
                  {activeDrawer === "versions"
                    ? "MAGTAR / VERSION HISTORY"
                    : activeDrawer === "agents"
                      ? "MAGTAR / AI WORKERS"
                      : "MAGTAR / SCHEDULE"}
                </p>
                <h2 id="slideover-title">
                  {activeDrawer === "versions"
                    ? "Saved versions"
                    : activeDrawer === "agents"
                      ? "System agents"
                      : "Schedule workflow"}
                </h2>
              </div>
              <button type="button" className="secondary-action" onClick={() => setActiveDrawer(null)} aria-label="Close panel">
                Close
              </button>
            </header>

            <div className="build-slideover__body">
              {activeDrawer === "agents" ? (
                <div className="build-agents-drawer">
                  <div className="build-agents-drawer__toolbar">
                    <p className="muted">
                      {onUpdateAgents
                        ? "Inspect or tune agent instructions, then assign them to steps in Properties."
                        : "Inspect the AI workers configured for this system."}
                    </p>
                    {onUpdateAgents && (
                      <button
                        type="button"
                        className="primary-action"
                        onClick={handleAddAgent}
                        disabled={canvasEditingDisabled}
                      >
                        + New agent
                      </button>
                    )}
                  </div>

                  {build.system.agents.length ? (
                    <ul className="build-agents-list">
                      {build.system.agents.map((agent) => {
                        const assignedSteps = workflowNodes.filter((node) => node.agentId === agent.id);
                        return (
                          <li key={agent.id} className="build-agents-list__item">
                            <div className="build-agents-list__meta">
                              <span className="state-label state-label--ready">{agent.role}</span>
                              <span className="telemetry">
                                {assignedSteps.length
                                  ? `${assignedSteps.length} STEP${assignedSteps.length === 1 ? "" : "S"} ASSIGNED`
                                  : "UNASSIGNED"}
                              </span>
                            </div>
                            <div className="build-agents-list__fields">
                              <label>
                                <span>NAME</span>
                                <input
                                  type="text"
                                  value={agent.name}
                                  disabled={!onUpdateAgents || canvasEditingDisabled}
                                  onChange={(event) => handlePatchAgent(agent.id, { name: event.target.value })}
                                />
                              </label>
                              <label>
                                <span>ROLE</span>
                                <select
                                  value={agent.role}
                                  disabled={!onUpdateAgents || canvasEditingDisabled}
                                  onChange={(event) => handlePatchAgent(agent.id, { role: event.target.value as AgentRole })}
                                >
                                  {AGENT_ROLES.map((role) => (
                                    <option key={role} value={role}>
                                      {role}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label>
                                <span>PURPOSE</span>
                                <input
                                  type="text"
                                  value={agent.purpose}
                                  disabled={!onUpdateAgents || canvasEditingDisabled}
                                  onChange={(event) => handlePatchAgent(agent.id, { purpose: event.target.value })}
                                />
                              </label>
                              <label>
                                <span>INSTRUCTIONS</span>
                                <textarea
                                  rows={3}
                                  value={agent.instructionSummary}
                                  disabled={!onUpdateAgents || canvasEditingDisabled}
                                  onChange={(event) => handlePatchAgent(agent.id, { instructionSummary: event.target.value })}
                                />
                              </label>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="build-slideover__empty">
                      <p className="telemetry">NO AGENTS DEFINED</p>
                      <p className="muted">Add an agent to specialize instructions for steps in this workflow.</p>
                    </div>
                  )}
                </div>
              ) : activeDrawer === "versions" ? (
                sortedVersions.length ? (
                  <ul className="build-versions-list">
                    {sortedVersions.map((item) => {
                      const isCurrent = item.version === build.system.version && !hasUnsavedChanges;
                      return (
                        <li key={`${item.systemId}-v${item.version}`} className={`build-versions-list__item${isCurrent ? " is-current" : ""}`}>
                          <div className="build-versions-list__meta">
                            <span className="state-label state-label--ready">v{item.version}</span>
                            {isCurrent && <span className="telemetry">CURRENT</span>}
                            <span className="muted">{formatSavedTimestamp(item.savedAt)}</span>
                          </div>
                          <p className="build-versions-list__summary">
                            {item.snapshot.name} · {item.snapshot.workflow.nodes.length} steps
                          </p>
                          <div className="build-versions-list__actions">
                            <button
                              type="button"
                              className="secondary-action"
                              disabled={!onRestoreVersion || isCurrent || running || saving || build.status === "building"}
                              onClick={() => {
                                onRestoreVersion?.(item.version);
                                setActiveDrawer(null);
                              }}
                            >
                              {isCurrent ? "Active" : "Restore"}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="build-slideover__empty">
                    <p className="telemetry">NO VERSIONS SAVED</p>
                    <p className="muted">Save this system once it is ready to record v1 and enable version restore.</p>
                  </div>
                )
              ) : scheduleSlot ? (
                scheduleSlot
              ) : (
                <div className="build-slideover__empty">
                  <p className="telemetry">{hasSavedVersion ? "SCHEDULE UNAVAILABLE" : "SAVE REQUIRED"}</p>
                  <p className="muted">
                    {hasSavedVersion
                      ? "Scheduling controls are not connected in this preview."
                      : "Save a ready version of this system first before scheduling runs."}
                  </p>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
