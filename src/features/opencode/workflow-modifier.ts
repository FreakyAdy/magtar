import type {
  EntityId,
  JsonValue,
  NodeKind,
  PortDefinition,
  RunAggregate,
  System,
  WorkflowNode,
} from "../../domain/contracts";
import { createEntityId, type IdFactory } from "../../domain/ids";
import {
  addSystemNode,
  connectSystemNodes,
  disconnectSystemNodes,
  type NodePatch,
  patchSystemNode,
  removeSystemNode,
} from "../../domain/reducer";

const ALLOWED_NODE_KINDS = new Set<NodeKind>([
  "source-search",
  "normalize",
  "eligibility-filter",
  "rank",
  "prepare-brief",
]);

export type AiWorkflowEditProposal =
  | {
      action: "update-node";
      nodeId: EntityId;
      explanation: string;
      patch: NodePatch;
    }
  | {
      action: "add-node";
      afterNodeId?: EntityId;
      explanation: string;
      step: {
        kind: NodeKind;
        title: string;
        purpose: string;
        config?: Record<string, JsonValue>;
      };
    }
  | {
      action: "remove-node";
      nodeId: EntityId;
      explanation: string;
    }
  | {
      action: "explain";
      explanation: string;
    };

export interface RunImprovementSuggestion {
  id: string;
  title: string;
  rationale: string;
  targetNodeId?: EntityId;
  patch?: NodePatch;
}

export interface ProposeWorkflowEditParams {
  system: System;
  selectedNodeId: EntityId | null;
  request: string;
  completePrompt: (prompt: string) => Promise<string>;
}

export interface AnalyzeRunForImprovementsParams {
  runAggregate: RunAggregate;
  completePrompt?: (prompt: string) => Promise<string>;
}

/**
 * Prompts an AI provider to propose one structured, reviewable modification to the current workflow.
 */
export async function proposeWorkflowEditWithAi(
  params: ProposeWorkflowEditParams,
): Promise<AiWorkflowEditProposal> {
  const { system, selectedNodeId, request, completePrompt } = params;
  const trimmedRequest = request.trim();
  if (!trimmedRequest) {
    throw new Error("Describe what you would like to change or ask about the workflow.");
  }

  const prompt = buildWorkflowEditPrompt(system, selectedNodeId, trimmedRequest);
  const rawResponse = await completePrompt(prompt);
  return parseAiWorkflowEditProposal(rawResponse, system, selectedNodeId);
}

/**
 * Applies a proposed workflow edit immutably while keeping unrelated node IDs and positions intact.
 */
export function applyWorkflowEditProposal(
  system: System,
  proposal: AiWorkflowEditProposal,
  idFactory: IdFactory = createEntityId,
): System {
  switch (proposal.action) {
    case "explain":
      return system;
    case "update-node":
      return patchSystemNode(system, proposal.nodeId, proposal.patch);
    case "remove-node":
      return removeSystemNode(system, proposal.nodeId);
    case "add-node":
      return applyAddNodeProposal(system, proposal, idFactory);
  }
}

/**
 * Combines deterministic run diagnostics with optional AI suggestions into reviewable improvements.
 */
export async function analyzeRunForImprovements(
  params: AnalyzeRunForImprovementsParams,
): Promise<RunImprovementSuggestion[]> {
  const { runAggregate, completePrompt } = params;
  const diagnostics = collectDeterministicDiagnostics(runAggregate);

  if (!completePrompt) {
    return diagnostics;
  }

  const prompt = buildRunAnalysisPrompt(runAggregate, diagnostics);
  try {
    const raw = await completePrompt(prompt);
    const aiSuggestions = parseRunImprovementSuggestions(raw, runAggregate.system);
    return mergeSuggestions(diagnostics, aiSuggestions);
  } catch {
    return diagnostics;
  }
}

function buildWorkflowEditPrompt(
  system: System,
  selectedNodeId: EntityId | null,
  request: string,
): string {
  const nodesSummary = system.workflow.nodes.map((node) => ({
    id: node.id,
    kind: node.kind,
    title: node.title,
    purpose: node.purpose,
    config: node.config,
  }));
  const connectionsSummary = system.workflow.connections.map((connection) => ({
    id: connection.id,
    sourceNodeId: connection.sourceNodeId,
    targetNodeId: connection.targetNodeId,
  }));

  return [
    "You are modifying a Magtar workflow graph. Do not invent node IDs that are not listed below.",
    "Valid node kinds: source-search, normalize, eligibility-filter, rank, prepare-brief.",
    `System goal: ${system.goal}`,
    `Selected node ID: ${selectedNodeId ?? "none"}`,
    `Current nodes: ${JSON.stringify(nodesSummary)}`,
    `Current connections: ${JSON.stringify(connectionsSummary)}`,
    `User request: ${request}`,
    [
      "Return ONLY a single valid JSON object (no markdown fences) matching ONE of these shapes:",
      '1) {"action":"update-node","nodeId":"<existing node id>","explanation":"...","patch":{"title":"...","purpose":"...","config":{}}}',
      '2) {"action":"add-node","afterNodeId":"<optional existing node id>","explanation":"...","step":{"kind":"source-search|normalize|eligibility-filter|rank|prepare-brief","title":"...","purpose":"...","config":{}}}',
      '3) {"action":"remove-node","nodeId":"<existing node id>","explanation":"..."}',
      '4) {"action":"explain","explanation":"..."}',
    ].join("\n"),
  ].join("\n\n");
}

function parseAiWorkflowEditProposal(
  rawResponse: string,
  system: System,
  selectedNodeId: EntityId | null,
): AiWorkflowEditProposal {
  let parsed: Record<string, unknown>;
  try {
    parsed = parseJsonObject(rawResponse, "AI did not return a valid JSON workflow edit proposal.");
  } catch {
    const trimmed = rawResponse.trim();
    if (trimmed) {
      return { action: "explain", explanation: trimmed };
    }
    throw new Error("AI did not return a valid JSON workflow edit proposal.");
  }
  const action = parsed.action;

  if (typeof action !== "string") {
    throw new Error("Workflow edit proposal is missing an \"action\" field.");
  }

  const nodeIds = new Set(system.workflow.nodes.map((node) => node.id));
  const explanation = typeof parsed.explanation === "string" && parsed.explanation.trim()
    ? parsed.explanation.trim()
    : "AI proposed a workflow modification.";

  switch (action) {
    case "explain": {
      if (typeof parsed.explanation !== "string" || !parsed.explanation.trim()) {
        throw new Error("Explain proposal must include a non-empty \"explanation\".");
      }
      return { action: "explain", explanation: parsed.explanation.trim() };
    }

    case "update-node": {
      const targetNodeId = typeof parsed.nodeId === "string" && parsed.nodeId.trim()
        ? parsed.nodeId.trim()
        : selectedNodeId;
      if (!targetNodeId || !nodeIds.has(targetNodeId)) {
        throw new Error(`Update proposal references unknown nodeId "${String(parsed.nodeId ?? "")}".`);
      }
      if (!isPlainObject(parsed.patch)) {
        throw new Error("Update proposal must include a \"patch\" object.");
      }
      const patch = sanitizeNodePatch(parsed.patch);
      if (patch.title === undefined && patch.purpose === undefined && patch.config === undefined) {
        throw new Error("Update proposal patch must specify title, purpose, or config.");
      }
      return {
        action: "update-node",
        nodeId: targetNodeId,
        explanation,
        patch,
      };
    }

    case "remove-node": {
      const targetNodeId = typeof parsed.nodeId === "string" && parsed.nodeId.trim()
        ? parsed.nodeId.trim()
        : selectedNodeId;
      if (!targetNodeId || !nodeIds.has(targetNodeId)) {
        throw new Error(`Remove proposal references unknown nodeId "${String(parsed.nodeId ?? "")}".`);
      }
      return {
        action: "remove-node",
        nodeId: targetNodeId,
        explanation,
      };
    }

    case "add-node": {
      if (!isPlainObject(parsed.step)) {
        throw new Error("Add-node proposal must include a \"step\" object.");
      }
      const rawKind = parsed.step.kind;
      if (typeof rawKind !== "string" || !ALLOWED_NODE_KINDS.has(rawKind.trim() as NodeKind)) {
        throw new Error(`Unsupported step kind "${String(rawKind ?? "")}" in add-node proposal.`);
      }
      if (typeof parsed.step.title !== "string" || !parsed.step.title.trim()) {
        throw new Error("Add-node step must include a non-empty title.");
      }
      if (typeof parsed.step.purpose !== "string" || !parsed.step.purpose.trim()) {
        throw new Error("Add-node step must include a non-empty purpose.");
      }
      let afterNodeId: EntityId | undefined;
      if (typeof parsed.afterNodeId === "string" && parsed.afterNodeId.trim()) {
        const candidateId = parsed.afterNodeId.trim();
        if (!nodeIds.has(candidateId)) {
          throw new Error(`Add-node proposal references unknown afterNodeId "${candidateId}".`);
        }
        afterNodeId = candidateId;
      }

      return {
        action: "add-node",
        afterNodeId,
        explanation,
        step: {
          kind: rawKind.trim() as NodeKind,
          title: parsed.step.title.trim().slice(0, 80),
          purpose: parsed.step.purpose.trim().slice(0, 240),
          config: isPlainObject(parsed.step.config)
            ? (parsed.step.config as Record<string, JsonValue>)
            : undefined,
        },
      };
    }

    default:
      throw new Error(`Unsupported workflow edit action "${action}".`);
  }
}

function applyAddNodeProposal(
  system: System,
  proposal: Extract<AiWorkflowEditProposal, { action: "add-node" }>,
  idFactory: IdFactory,
): System {
  const nodeId = idFactory("node");
  const { kind, title, purpose, config } = proposal.step;
  const afterNode = proposal.afterNodeId
    ? system.workflow.nodes.find((node) => node.id === proposal.afterNodeId)
    : undefined;

  const position = afterNode
    ? { x: afterNode.position.x + 280, y: afterNode.position.y }
    : { x: 40 + system.workflow.nodes.length * 280, y: 120 };

  const producesBrief = kind === "prepare-brief";
  const inputs: PortDefinition[] = kind === "source-search"
    ? []
    : [{ id: `${nodeId}-in`, label: "Items", dataType: "opportunity-list" }];
  const outputs: PortDefinition[] = [
    {
      id: `${nodeId}-out`,
      label: producesBrief ? "Review brief" : "Items",
      dataType: producesBrief ? "brief" : "opportunity-list",
    },
  ];

  const newNode: WorkflowNode = {
    id: nodeId,
    kind,
    title,
    purpose,
    status: "proposed",
    agentId: system.agents.find((agent) => agent.role === "executor")?.id,
    config: {
      ...defaultConfigForKind(kind, system.goal),
      ...(config ?? {}),
    },
    inputs,
    outputs,
    permissionIds: [],
    position,
  };

  let next = addSystemNode(system, newNode);

  if (afterNode && afterNode.outputs[0] && newNode.inputs[0]) {
    const outgoingFromAfter = system.workflow.connections.filter(
      (connection) => connection.sourceNodeId === afterNode.id,
    );

    if (outgoingFromAfter.length === 1 && newNode.outputs[0]) {
      const downstream = outgoingFromAfter[0];
      next = disconnectSystemNodes(next, downstream.id);
      next = connectSystemNodes(next, {
        id: idFactory("connection"),
        sourceNodeId: afterNode.id,
        sourcePortId: afterNode.outputs[0].id,
        targetNodeId: newNode.id,
        targetPortId: newNode.inputs[0].id,
      });
      next = connectSystemNodes(next, {
        id: idFactory("connection"),
        sourceNodeId: newNode.id,
        sourcePortId: newNode.outputs[0].id,
        targetNodeId: downstream.targetNodeId,
        targetPortId: downstream.targetPortId,
      });
    } else {
      next = connectSystemNodes(next, {
        id: idFactory("connection"),
        sourceNodeId: afterNode.id,
        sourcePortId: afterNode.outputs[0].id,
        targetNodeId: newNode.id,
        targetPortId: newNode.inputs[0].id,
      });
    }
  }

  return next;
}

function defaultConfigForKind(kind: NodeKind, goal: string): Record<string, JsonValue> {
  switch (kind) {
    case "source-search":
      return { source: "live-web-sources", query: goal || "latest updates", limit: 10 };
    case "normalize":
      return { dedupeBy: "url" };
    case "eligibility-filter":
      return {};
    case "rank":
      return { limit: 10 };
    case "prepare-brief":
      return { format: "markdown" };
  }
}

function collectDeterministicDiagnostics(runAggregate: RunAggregate): RunImprovementSuggestion[] {
  const suggestions: RunImprovementSuggestion[] = [];
  const { system, events, artifacts } = runAggregate;
  const nodesById = new Map(system.workflow.nodes.map((node) => [node.id, node]));
  const artifactsByNodeId = new Map(
    artifacts
      .filter((artifact) => Boolean(artifact.nodeId))
      .map((artifact) => [artifact.nodeId!, artifact]),
  );

  for (const event of events) {
    if (event.type === "node.failed") {
      const node = nodesById.get(event.payload.nodeId);
      const nodeTitle = node?.title ?? event.payload.nodeId;
      const errorCode = event.payload.error.code;

      if (errorCode === "LIVE_SOURCE_FAILED" && node) {
        const currentLimit = typeof node.config.limit === "number" ? node.config.limit : 10;
        suggestions.push({
          id: `diag-source-${node.id}`,
          title: `Broaden search source in "${nodeTitle}"`,
          rationale: `Step failed with ${errorCode}: ${event.payload.error.message}`,
          targetNodeId: node.id,
          patch: {
            config: {
              source: "live-web-sources",
              limit: Math.max(currentLimit, 15),
            },
          },
        });
      } else if (errorCode === "PERMISSION_DENIED" || errorCode === "PERMISSION_NOT_GRANTED") {
        suggestions.push({
          id: `diag-perm-${event.payload.nodeId}`,
          title: `Review permissions for "${nodeTitle}"`,
          rationale: event.payload.error.message,
          targetNodeId: event.payload.nodeId,
        });
      } else {
        suggestions.push({
          id: `diag-fail-${event.payload.nodeId}`,
          title: `Inspect failed step "${nodeTitle}"`,
          rationale: event.payload.error.message,
          targetNodeId: event.payload.nodeId,
        });
      }
    }

    if (event.type === "approval.required") {
      const approval = event.payload.approval;
      const completedLater = events.some(
        (candidate) => candidate.type === "node.completed" && candidate.payload.nodeId === approval.nodeId,
      );
      if (!completedLater) {
        const node = nodesById.get(approval.nodeId);
        suggestions.push({
          id: `diag-approval-${approval.nodeId}`,
          title: `Approve or narrow access on "${node?.title ?? approval.nodeId}"`,
          rationale: `Run paused awaiting approval: ${approval.userVisibleSummary}`,
          targetNodeId: approval.nodeId,
        });
      }
    }
  }

  for (const node of system.workflow.nodes) {
    if (node.kind !== "eligibility-filter") continue;
    const artifact = artifactsByNodeId.get(node.id);
    if (!artifact) continue;
    const count = Array.isArray(artifact.content) ? artifact.content.length : undefined;
    if (count === 0) {
      const patchConfig: Record<string, JsonValue> = {};
      if (typeof node.config.minimumDeadlineDays === "number" && node.config.minimumDeadlineDays > 0) {
        patchConfig.minimumDeadlineDays = 0;
      }
      if (Array.isArray(node.config.types) && node.config.types.length > 0) {
        patchConfig.types = [];
      }
      suggestions.push({
        id: `diag-zero-filter-${node.id}`,
        title: `Relax zero-match filter in "${node.title}"`,
        rationale: "This filter produced 0 matching items. Loosening its deadline or category constraints should let upstream results pass through.",
        targetNodeId: node.id,
        patch: Object.keys(patchConfig).length > 0
          ? { config: patchConfig }
          : { purpose: `Broaden inclusion rules for ${system.goal}.` },
      });
    }
  }

  return suggestions;
}

function buildRunAnalysisPrompt(
  runAggregate: RunAggregate,
  diagnostics: RunImprovementSuggestion[],
): string {
  const { run, system, events, artifacts } = runAggregate;
  const compactEvents = events.map((event) => ({
    type: event.type,
    payload: event.payload,
  }));
  const compactArtifacts = artifacts.map((artifact) => ({
    nodeId: artifact.nodeId,
    kind: artifact.kind,
    title: artifact.title,
    summary: artifact.summary,
    sourceCount: artifact.sources.length,
  }));
  const compactNodes = system.workflow.nodes.map((node) => ({
    id: node.id,
    kind: node.kind,
    title: node.title,
    purpose: node.purpose,
    config: node.config,
  }));

  return [
    "Analyze this workflow run and propose concrete, actionable improvements.",
    `Goal: ${system.goal}`,
    `Run status: ${run.status}`,
    `Workflow nodes: ${JSON.stringify(compactNodes)}`,
    `Run events: ${JSON.stringify(compactEvents)}`,
    `Artifacts: ${JSON.stringify(compactArtifacts)}`,
    `Automated diagnostics already found: ${JSON.stringify(diagnostics)}`,
    'Return ONLY valid JSON: {"suggestions":[{"title":"...","rationale":"...","targetNodeId":"<optional existing node id>","patch":{"title":"...","purpose":"...","config":{}}}]}.',
  ].join("\n\n");
}

function parseRunImprovementSuggestions(
  raw: string,
  system: System,
): RunImprovementSuggestion[] {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const candidate = trimmed.match(/\{[\s\S]*\}|\[[\s\S]*\]/)?.[0];
    if (!candidate) return [];
    parsed = JSON.parse(candidate);
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : isPlainObject(parsed) && Array.isArray(parsed.suggestions)
      ? parsed.suggestions
      : [];
  const nodeIds = new Set(system.workflow.nodes.map((node) => node.id));
  const suggestions: RunImprovementSuggestion[] = [];

  for (const [index, entry] of rawList.entries()) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.title !== "string" || !entry.title.trim()) continue;
    if (typeof entry.rationale !== "string" || !entry.rationale.trim()) continue;

    const targetNodeId = typeof entry.targetNodeId === "string" && nodeIds.has(entry.targetNodeId)
      ? entry.targetNodeId
      : undefined;
    const patch = isPlainObject(entry.patch) ? sanitizeNodePatch(entry.patch) : undefined;
    const hasPatch = patch && (patch.title !== undefined || patch.purpose !== undefined || patch.config !== undefined);

    suggestions.push({
      id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : `ai-suggestion-${index + 1}`,
      title: entry.title.trim(),
      rationale: entry.rationale.trim(),
      ...(targetNodeId ? { targetNodeId } : {}),
      ...(hasPatch ? { patch } : {}),
    });
  }

  return suggestions;
}

function mergeSuggestions(
  diagnostics: RunImprovementSuggestion[],
  aiSuggestions: RunImprovementSuggestion[],
): RunImprovementSuggestion[] {
  const merged = [...diagnostics];
  const seenKeys = new Set(
    diagnostics.map((item) => `${item.targetNodeId ?? ""}::${item.title.toLowerCase()}`),
  );

  for (const suggestion of aiSuggestions) {
    const key = `${suggestion.targetNodeId ?? ""}::${suggestion.title.toLowerCase()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    merged.push(suggestion);
  }

  return merged;
}

function sanitizeNodePatch(raw: Record<string, unknown>): NodePatch {
  const patch: NodePatch = {};
  if (typeof raw.title === "string" && raw.title.trim()) {
    patch.title = raw.title.trim().slice(0, 80);
  }
  if (typeof raw.purpose === "string" && raw.purpose.trim()) {
    patch.purpose = raw.purpose.trim().slice(0, 240);
  }
  if (isPlainObject(raw.config)) {
    patch.config = raw.config as Record<string, JsonValue>;
  }
  return patch;
}

function parseJsonObject(raw: string, errorMessage: string): Record<string, unknown> {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const candidate = trimmed.startsWith("{") ? trimmed : trimmed.match(/\{[\s\S]*\}/)?.[0];
  if (!candidate) {
    throw new Error(errorMessage);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    throw new Error(errorMessage);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(errorMessage);
  }
  return parsed;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
