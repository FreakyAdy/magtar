import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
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
  System,
  SystemVersion,
  WorkflowNode,
} from "../../domain/contracts";
import { validateSystem } from "../../domain/validator";
import "@xyflow/react/dist/style.css";
import "./build-workspace.css";

export interface AiNodeEditProposal {
  explanation: string;
  action: string;
  patch?: any;
  applyProposal?: () => void;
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
  onChangeExecutionMode?(mode: "live" | "fixture"): void;
  onRenameSystem?(name: string): void;
  onDeleteSystem?(): void;
  onGenerate(goal: string): void;
  onModifyWorkflow?(request: string): void | Promise<void>;
  onSelectNode(nodeId: EntityId | null): void;
  onAddNode?(kind: NodeKind): void;
  onDeleteNode?(nodeId: EntityId): void;
  onConnectNodes?(sourceNodeId: EntityId, sourcePortId: string, targetNodeId: EntityId, targetPortId: string): void;
  onDisconnectEdge?(connectionId: EntityId): void;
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

const ADD_STEP_OPTIONS: Array<{ kind: NodeKind; label: string; description: string }> = [
  { kind: "source-search", label: "Source search", description: "Gather or fetch candidate items" },
  { kind: "normalize", label: "Normalize", description: "Standardize fields, dates, and URLs" },
  { kind: "eligibility-filter", label: "Eligibility filter", description: "Apply rules and threshold checks" },
  { kind: "rank", label: "Rank", description: "Score and prioritize matched items" },
  { kind: "prepare-brief", label: "Prepare brief", description: "Synthesize a reviewable output" },
];

const AGENT_ROLES: AgentRole[] = ["operator", "analyst", "guardian", "advocate", "executor"];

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
}

type CanvasNode = Node<CanvasNodeData, "magtar-node">;
type CanvasEdge = Edge;

function MagtarNode({ data, selected }: NodeProps<CanvasNode>) {
  const node = data.workflowNode;
  const statusClass = node.status.replaceAll("_", "-");
  const inputSummary = node.inputs.map((port) => port.label).join(", ");
  const outputSummary = node.outputs.map((port) => port.label).join(", ");

  return (
    <article
      className={`build-node build-node--${statusClass}${selected ? " is-selected" : ""}`}
      data-state={node.status}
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
      <div className="build-node__main">
        <div className="build-node__meta">
          <span>{node.kind.replaceAll("-", " ")}</span>
          <span className={`state-label state-label--${statusClass}`}>{node.status.replaceAll("-", " ")}</span>
        </div>
        <h3>{node.title}</h3>
        <p>{node.purpose}</p>
        <div className="build-node__ports-caption">
          <span
            className="build-node__port-badge build-node__port-badge--in"
            title={inputSummary ? `Inputs: ${inputSummary}` : "No inputs"}
          >
            {inputSummary ? `IN: ${inputSummary}` : "IN: —"}
          </span>
          <span
            className="build-node__port-badge build-node__port-badge--out"
            title={outputSummary ? `Outputs: ${outputSummary}` : "No outputs"}
          >
            {outputSummary ? `OUT: ${outputSummary}` : "OUT: —"}
          </span>
        </div>
      </div>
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
      void fitView({ padding: 0.28, minZoom: 0.2, maxZoom: 1.1 });
    });
    return () => cancelAnimationFrame(frame);
  }, [building, fitView, graphIdentity, nodesInitialized, ready]);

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

function toCanvasEdges(build: BuildAggregate, selectedEdgeId: EntityId | null): CanvasEdge[] {
  return build.system.workflow.connections.map((connection) => {
    const isSelected = connection.id === selectedEdgeId;
    const strokeColor = isSelected ? "#63E6E2" : "#B8FFE9";
    return {
      id: connection.id,
      source: connection.sourceNodeId,
      sourceHandle: connection.sourcePortId,
      target: connection.targetNodeId,
      targetHandle: connection.targetPortId,
      label: connection.label,
      selected: isSelected,
      type: "smoothstep",
      animated: build.status === "building",
      markerEnd: { type: MarkerType.ArrowClosed, color: strokeColor },
      style: { stroke: strokeColor, strokeWidth: isSelected ? 2.25 : 1.5 },
      labelStyle: { fill: "#E8F0ED", fontSize: 10, fontFamily: "monospace" },
      labelBgStyle: { fill: "#0B0E0F", fillOpacity: 0.96 },
    };
  });
}

function humanStatus(status: string): string {
  return status.replaceAll("-", " ").toUpperCase();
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

  if (pendingApproval && pendingApproval.state === "pending") {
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
      runId: "pending-run",
      systemId: build.system.id,
      systemVersion: build.system.version,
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
  onChangeExecutionMode,
  onRenameSystem,
  onDeleteSystem,
  onGenerate,
  onModifyWorkflow,
  onSelectNode,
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
  const [selectedEdgeId, setSelectedEdgeId] = useState<EntityId | null>(null);
  const graphIdentity = workflowNodes.map((node) => node.id).join(":");
  const projectedNodes = useMemo(
    () => toCanvasNodes(workflowNodes, selectedNodeId),
    [workflowNodes, selectedNodeId],
  );
  const projectedEdges = useMemo(
    () => toCanvasEdges(build, selectedEdgeId),
    [build.system.workflow.connections, build.status, selectedEdgeId],
  );
  const [nodes, setNodes] = useNodesState<CanvasNode>(projectedNodes);
  const [goalDraft, setGoalDraft] = useState(build.system.goal);
  const [modifyDraft, setModifyDraft] = useState("");
  const [composerMode, setComposerMode] = useState<"update" | "generate">(
    workflowNodes.length > 0 && onModifyWorkflow ? "update" : "generate",
  );
  const [modifyingWorkflow, setModifyingWorkflow] = useState(false);

  const [selectedTitle, setSelectedTitle] = useState("");
  const [selectedPurpose, setSelectedPurpose] = useState("");
  const [selectedConfig, setSelectedConfig] = useState("{}");
  const [configError, setConfigError] = useState("");
  const [editNotice, setEditNotice] = useState("");
  const [editRequest, setEditRequest] = useState("");
  const [suggestingEdit, setSuggestingEdit] = useState(false);
  const [editProposal, setEditProposal] = useState<{
    explanation: string;
    action?: string;
    patch?: any;
    applyProposal?: () => void;
  } | null>(null);
  const [editProposalError, setEditProposalError] = useState("");
  const [confirmDeleteNodeId, setConfirmDeleteNodeId] = useState<EntityId | null>(null);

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

  const selectedNode = workflowNodes.find((node) => node.id === selectedNodeId);
  const selectedEdge = build.system.workflow.connections.find((connection) => connection.id === selectedEdgeId) ?? null;
  const permissionToggleHandler = onToggleNodePermission ?? onRequestPermissionTest;
  const effectiveExecutionMode = executionMode ?? "fixture";
  const canModifyGraph = workflowNodes.length > 0 && Boolean(onModifyWorkflow);
  const effectiveComposerMode = canModifyGraph ? composerMode : "generate";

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
    setSystemNameDraft(build.system.name);
    setRenamingSystem(false);
    setConfirmDeleteSystem(false);
  }, [build.system.id, build.system.name]);

  useEffect(() => {
    if (workflowNodes.length > 0 && onModifyWorkflow) {
      setComposerMode("update");
    } else {
      setComposerMode("generate");
    }
  }, [build.system.id, workflowNodes.length > 0, Boolean(onModifyWorkflow)]);

  useEffect(() => {
    if (selectedEdgeId && !build.system.workflow.connections.some((edge) => edge.id === selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [build.system.workflow.connections, selectedEdgeId]);

  useEffect(() => {
    setSelectedTitle(selectedNode?.title ?? "");
    setSelectedPurpose(selectedNode?.purpose ?? "");
    setSelectedConfig(JSON.stringify(selectedNode?.config ?? {}, null, 2));
    setConfigError("");
    setEditNotice("");
    setEditRequest("");
    setEditProposal(null);
    setEditProposalError("");
    setConfirmDeleteNodeId(null);
  }, [selectedNode?.id, selectedNode?.title, selectedNode?.purpose, JSON.stringify(selectedNode?.config ?? {})]);

  useEffect(() => {
    if (activeDrawer !== "json") return;
    setJsonDraft(serializedLiveJson);
    setJsonError("");
    setJsonStatus("");
  }, [activeDrawer, serializedLiveJson]);

  useEffect(() => {
    if (!activeDrawer && !addMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveDrawer(null);
        setAddMenuOpen(false);
      }
    };
    const handleMouseDown = (event: MouseEvent) => {
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(event.target as globalThis.Node)) {
        setAddMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handleMouseDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handleMouseDown);
    };
  }, [activeDrawer, addMenuOpen]);

  const handleNodeChanges = useCallback(
    (changes: NodeChangeset<CanvasNode>) => {
      setNodes((current) => changes.applyTo(current));
    },
    [setNodes],
  );

  const handleComposerSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (effectiveComposerMode === "update" && onModifyWorkflow) {
      const request = modifyDraft.trim();
      if (!request) return;
      setModifyingWorkflow(true);
      try {
        await onModifyWorkflow(request);
        setModifyDraft("");
      } finally {
        setModifyingWorkflow(false);
      }
      return;
    }
    const goal = goalDraft.trim();
    if (goal) onGenerate(goal);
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
    onMoveNode(node.id, node.position);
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
    setActiveDrawer((current) => (current === drawer ? null : drawer));
  };

  const planCount = build.plan?.components.length ?? workflowNodes.length;
  const completedCount = workflowNodes.filter((node) => node.status === "ready" || node.status === "complete").length;
  const systemReady = build.status === "ready" && workflowNodes.length >= 3;
  const primaryRunLabel = hasUnsavedChanges ? "Save & run once" : "Run once";
  const runPermissions = build.system.permissions;
  const pendingRunPermissions = runPermissions.filter((permission) => permission.state !== "granted");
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
      ["write", "submit", "spend", "delete"].includes(permission.operation),
  );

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
          <p className="eyebrow">MAGTAR / BUILD</p>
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
            <div className="build-workspace__title-group">
              <h1
                id="build-title"
                className={onRenameSystem ? "is-renamable" : undefined}
                onClick={onRenameSystem ? () => { setSystemNameDraft(build.system.name); setRenamingSystem(true); } : undefined}
                title={onRenameSystem ? "Click to rename system" : build.system.name}
              >
                {build.system.name}
              </h1>
              {onRenameSystem && (
                <button
                  type="button"
                  className="secondary-action build-workspace__rename-btn"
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
          <span className={`state-label state-label--${build.status}`}>{humanStatus(build.status)}</span>
        </div>
        <div className="build-workspace__actions">
          <button
            type="button"
            className={`secondary-action${activeDrawer === "agents" ? " is-active" : ""}`}
            aria-expanded={activeDrawer === "agents"}
            onClick={() => toggleDrawer("agents")}
          >
            Agents{build.system.agents.length ? ` (${build.system.agents.length})` : ""}
          </button>
          <button
            type="button"
            className={`secondary-action${activeDrawer === "json" ? " is-active" : ""}`}
            aria-expanded={activeDrawer === "json"}
            onClick={() => toggleDrawer("json")}
          >
            JSON
          </button>
          <button
            type="button"
            className={`secondary-action${activeDrawer === "versions" ? " is-active" : ""}`}
            aria-expanded={activeDrawer === "versions"}
            onClick={() => toggleDrawer("versions")}
          >
            Versions{sortedVersions.length ? ` (${sortedVersions.length})` : ""}
          </button>
          <button
            type="button"
            className={`secondary-action${activeDrawer === "schedule" ? " is-active" : ""}`}
            aria-expanded={activeDrawer === "schedule"}
            onClick={() => toggleDrawer("schedule")}
          >
            Schedule
          </button>
          {onDuplicate && (
            <button
              type="button"
              className="secondary-action"
              onClick={onDuplicate}
              disabled={saving || running || build.status === "building" || workflowNodes.length === 0}
            >
              Duplicate
            </button>
          )}
          {onDeleteSystem && (
            confirmDeleteSystem ? (
              <span className="build-workspace__delete-confirm" role="group" aria-label="Confirm system deletion">
                <button
                  type="button"
                  className="secondary-action build-workspace__delete-btn is-confirming"
                  onClick={() => {
                    setConfirmDeleteSystem(false);
                    onDeleteSystem();
                  }}
                  disabled={saving || running || build.status === "building"}
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  className="secondary-action"
                  onClick={() => setConfirmDeleteSystem(false)}
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="secondary-action build-workspace__delete-btn"
                onClick={() => setConfirmDeleteSystem(true)}
                disabled={saving || running || build.status === "building"}
              >
                Delete
              </button>
            )
          )}
          <button type="button" className="secondary-action" onClick={onOpenActivity}>
            View activity
          </button>
          {build.status === "building" && onPauseBuild && (
            <button type="button" className="secondary-action build-workspace__stop-btn" onClick={onPauseBuild}>
              Pause build
            </button>
          )}
          {running && onCancelRun && (
            <button type="button" className="secondary-action build-workspace__stop-btn" onClick={onCancelRun}>
              Cancel run
            </button>
          )}
          <button type="button" className="secondary-action" onClick={onSave} disabled={saving || build.status !== "ready"}>
            {saving ? "Saving…" : hasUnsavedChanges ? "Save system" : `Saved v${build.system.version}`}
          </button>
          {(onChangeExecutionMode || executionMode !== undefined) && (
            <div className="build-workspace__mode-pill" role="group" aria-label="Execution mode">
              <button
                type="button"
                className={`build-workspace__mode-option${effectiveExecutionMode === "live" ? " is-active" : ""}`}
                aria-pressed={effectiveExecutionMode === "live"}
                disabled={!onChangeExecutionMode || running || saving}
                title="Live AI + Web"
                onClick={() => onChangeExecutionMode?.("live")}
              >
                Live AI
              </button>
              <button
                type="button"
                className={`build-workspace__mode-option${effectiveExecutionMode === "fixture" ? " is-active" : ""}`}
                aria-pressed={effectiveExecutionMode === "fixture"}
                disabled={!onChangeExecutionMode || running || saving}
                title="Run with bundled sample data"
                onClick={() => onChangeExecutionMode?.("fixture")}
              >
                Sample data
              </button>
            </div>
          )}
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
            <div className="build-canvas-column__toolbar-actions">
              {selectedEdge && onDisconnectEdge && (
                <button
                  type="button"
                  className="secondary-action build-canvas-column__disconnect-btn"
                  disabled={running || build.status === "building"}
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
                    disabled={running || build.status === "building"}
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
            </div>
          </div>

          {activePermissionCard && (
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

          <div className="canvas-surface build-canvas" role="region" aria-label="Workflow canvas">
            {workflowNodes.length ? (
              <ReactFlow<CanvasNode, CanvasEdge>
                nodes={nodes}
                edges={projectedEdges}
                nodeTypes={nodeTypes}
                onNodesChange={handleNodeChanges}
                onNodeClick={(_event, node) => {
                  setSelectedEdgeId(null);
                  onSelectNode(node.id);
                }}
                onEdgeClick={(_event, edge) => setSelectedEdgeId(edge.id)}
                onEdgeDoubleClick={
                  onDisconnectEdge && !running && build.status !== "building"
                    ? (_event, edge) => {
                        onDisconnectEdge(edge.id);
                        setSelectedEdgeId(null);
                      }
                    : undefined
                }
                onConnect={
                  onConnectNodes && !running && build.status !== "building"
                    ? handleConnect
                    : undefined
                }
                onPaneClick={() => {
                  setSelectedEdgeId(null);
                  setAddMenuOpen(false);
                }}
                onNodeDragStop={handleNodeDragStop}
                nodesFocusable
                edgesFocusable
                nodesDraggable={!running}
                nodesConnectable={Boolean(onConnectNodes) && !running && build.status !== "building"}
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
                <Background color="#26312F" gap={22} size={1} />
                <Controls position="bottom-right" orientation="horizontal" showInteractive={false} />
              </ReactFlow>
            ) : (
              <div className="build-canvas__empty">
                <div className="build-canvas__empty-mark" aria-hidden="true"><span /><span /><span /></div>
                <p className="telemetry">SYSTEM MAP / STANDBY</p>
                <h2>{build.status === "building" ? "Planning your workflow…" : "Your workflow will appear here."}</h2>
                <p>{build.status === "building"
                  ? "Preparing a reviewable plan. Nothing will run until you choose to run it."
                  : "Describe the system you want to build in the composer below, or import JSON."}</p>
              </div>
            )}
          </div>

          {build.error && (
            <div className="build-error" role="alert">
              <strong>BUILD STOPPED</strong>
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
                <label htmlFor="inspector-agent">ASSIGNED AGENT</label>
                <select
                  id="inspector-agent"
                  value={selectedNode.agentId ?? ""}
                  disabled={!onAssignNodeAgent || running || build.status === "building"}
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
                <button className="secondary-action" type="button" onClick={handleApplyEdit}>
                  Apply change to this step
                </button>
                {editNotice && <p className="success-text" role="status">{editNotice}</p>}

                <section className="build-inspector__operator-edit" aria-labelledby="operator-edit-heading">
                  <p className="telemetry" id="operator-edit-heading">AI &amp; QUICK EDIT</p>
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
                      disabled={suggestingEdit || running || build.status === "building"}
                    />
                    <button
                      className="secondary-action"
                      type="submit"
                      disabled={!editRequest.trim() || suggestingEdit || running || build.status === "building"}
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
                </section>

                <section className="build-inspector__details" aria-label="Data ports and access">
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
                                disabled={running || build.status === "building"}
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
                      <span>None requested · bundled fixture data</span>
                    )}
                  </div>
                  {permissionToggleHandler && (
                    <div className="build-inspector__permission-toggle">
                      <button
                        type="button"
                        className="secondary-action"
                        aria-pressed={nodeHasApprovalGate}
                        disabled={running || build.status === "building"}
                        onClick={() => permissionToggleHandler(selectedNode.id)}
                      >
                        {nodeHasApprovalGate ? "Grant read-only" : "Require approval check"}
                      </button>
                      <small className="muted">
                        {nodeHasApprovalGate
                          ? "Approval gate active on this step. Toggle back to read-only anytime."
                          : "Test action permission gating on this step before running."}
                      </small>
                    </div>
                  )}
                  <div className="build-inspector__port-group">
                    <strong>Latest result</strong>
                    <span>{selectedNode.latestArtifactId ? `Artifact ${selectedNode.latestArtifactId}` : "No run output yet"}</span>
                  </div>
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
                </details>

                {onDeleteNode && (
                  <div className="build-inspector__danger-zone">
                    {confirmDeleteNodeId === selectedNode.id ? (
                      <div className="build-inspector__danger-confirm" role="group" aria-label="Confirm step deletion">
                        <button
                          type="button"
                          className="secondary-action build-inspector__delete-btn is-confirming"
                          disabled={running || build.status === "building"}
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
                        disabled={running || build.status === "building"}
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
                <h2>Inspect a step</h2>
                <p>Choose a node on the canvas or a step in the index. Its inputs, outputs, access, and configuration will appear here.</p>
              </div>
            )}
          </div>
        </aside>
      </div>

      <form className="build-operator-composer" onSubmit={(event) => void handleComposerSubmit(event)} aria-label="Operator">
        <div className="build-operator-composer__meta">
          <div className="build-operator-composer__lead">
            <span className="telemetry">OPERATOR</span>
            {canModifyGraph && (
              <div className="build-operator-composer__modes" role="group" aria-label="Operator mode">
                <button
                  type="button"
                  className={`build-operator-composer__mode-btn${effectiveComposerMode === "update" ? " is-active" : ""}`}
                  aria-pressed={effectiveComposerMode === "update"}
                  disabled={build.status === "building" || running || modifyingWorkflow}
                  onClick={() => setComposerMode("update")}
                >
                  Update current graph
                </button>
                <button
                  type="button"
                  className={`build-operator-composer__mode-btn${effectiveComposerMode === "generate" ? " is-active" : ""}`}
                  aria-pressed={effectiveComposerMode === "generate"}
                  disabled={build.status === "building" || running || modifyingWorkflow}
                  onClick={() => setComposerMode("generate")}
                >
                  Generate new graph
                </button>
              </div>
            )}
          </div>
          <span role="status" aria-live="polite">
            {modifyingWorkflow
              ? "Updating workflow graph…"
              : build.status === "building"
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
                ? "Describe how to update the current workflow (e.g., add a deduplication step before ranking)…"
                : "Describe the system you want to build or generate…"
            }
            rows={1}
            disabled={build.status === "building" || running || modifyingWorkflow}
          />
          <button
            className="primary-action"
            type="submit"
            disabled={
              !(effectiveComposerMode === "update" ? modifyDraft.trim() : goalDraft.trim()) ||
              build.status === "building" ||
              running ||
              modifyingWorkflow
            }
          >
            {modifyingWorkflow
              ? "Updating…"
              : effectiveComposerMode === "update"
                ? "Update graph"
                : workflowNodes.length
                  ? "Generate new graph"
                  : "Build system"}
          </button>
        </div>
      </form>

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
                <h2 id="json-modal-title">Export or convert JSON</h2>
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
                        ? "Inspect or tune agent instructions, then assign them to steps in the Inspector."
                        : "Inspect the AI workers configured for this system."}
                    </p>
                    {onUpdateAgents && (
                      <button
                        type="button"
                        className="primary-action"
                        onClick={handleAddAgent}
                        disabled={running || build.status === "building"}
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
                                  disabled={!onUpdateAgents || running || build.status === "building"}
                                  onChange={(event) => handlePatchAgent(agent.id, { name: event.target.value })}
                                />
                              </label>
                              <label>
                                <span>ROLE</span>
                                <select
                                  value={agent.role}
                                  disabled={!onUpdateAgents || running || build.status === "building"}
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
                                  disabled={!onUpdateAgents || running || build.status === "building"}
                                  onChange={(event) => handlePatchAgent(agent.id, { purpose: event.target.value })}
                                />
                              </label>
                              <label>
                                <span>INSTRUCTIONS</span>
                                <textarea
                                  rows={3}
                                  value={agent.instructionSummary}
                                  disabled={!onUpdateAgents || running || build.status === "building"}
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
