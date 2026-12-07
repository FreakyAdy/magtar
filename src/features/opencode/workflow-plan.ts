import type { NodeKind } from "../../domain/contracts";
import type { WorkflowPlanStep } from "../../domain/planner";

const allowedKinds = new Set<NodeKind>([
  "source-search",
  "normalize",
  "eligibility-filter",
  "rank",
  "prepare-brief",
]);

export function createOpenCodeWorkflowPrompt(
  goal: string,
  conversationContext: Array<{ role: string; content: string }> = [],
): string {
  const context = conversationContext
    .filter((message) => message.content.trim())
    .map((message) => `${message.role === "assistant" ? "Magtar" : "User"}: ${message.content.trim()}`)
    .join("\n");
  return [
    "Design a small workflow for the user's goal. Do not use tools, search the web, read files, or run commands.",
    "This test build can only execute local opportunity fixtures. Use 3 to 5 steps and only these kinds: source-search, normalize, eligibility-filter, rank, prepare-brief.",
    "The fixtures expose only internship, hackathon, and fellowship rows with Remote, Bengaluru, or India locations, skill tags, focus domains, and deadline days. Do not claim live search or city-level coverage beyond those sample records. Magtar maps explicitly requested locations, skills, deadlines, opportunity types, and focus areas into node configuration; unspecified filters stay open.",
    "The first step must be source-search and the final step must be prepare-brief. Keep each title under 60 characters and purpose under 140 characters.",
    "Return only valid JSON in this exact shape: {\"steps\":[{\"kind\":\"source-search\",\"title\":\"...\",\"purpose\":\"...\"}]}. Do not include markdown fences or any other keys.",
    context ? `Relevant Chat context:\n${context}` : "",
    `User goal: ${goal}`,
  ].filter(Boolean).join("\n\n");
}

export function parseOpenCodeWorkflowPlan(response: string): WorkflowPlanStep[] {
  const candidate = response.match(/\{[\s\S]*\}/)?.[0];
  if (!candidate) throw new Error("OpenCode did not return a JSON workflow plan.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    throw new Error("OpenCode returned invalid JSON. Try again or use the local mock planner.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("OpenCode workflow plan must be a JSON object.");
  }
  const steps = (parsed as { steps?: unknown }).steps;
  if (!Array.isArray(steps) || steps.length < 3 || steps.length > 5) {
    throw new Error("OpenCode workflow plans must contain 3 to 5 steps.");
  }

  const normalized = steps.map(normalizeStep);

  if (normalized[0].kind !== "source-search" || normalized.at(-1)?.kind !== "prepare-brief") {
    throw new Error("OpenCode plans must start with local fixture search and finish with a review brief.");
  }
  return normalized;
}

/** Returns only complete step objects from an ACP text stream. */
export function parseOpenCodeWorkflowPlanProgress(response: string): WorkflowPlanStep[] {
  const stepsKey = response.indexOf('"steps"');
  if (stepsKey < 0) return [];
  const arrayStart = response.indexOf("[", stepsKey);
  if (arrayStart < 0) return [];

  const steps: WorkflowPlanStep[] = [];
  let cursor = arrayStart + 1;
  while (cursor < response.length) {
    while (cursor < response.length && /[\s,]/.test(response[cursor])) cursor += 1;
    if (response[cursor] === "]" || cursor >= response.length) break;
    if (response[cursor] !== "{") break;

    const objectEnd = findObjectEnd(response, cursor);
    if (objectEnd < 0) break;
    try {
      steps.push(normalizeStep(JSON.parse(response.slice(cursor, objectEnd + 1)), steps.length));
    } catch {
      break;
    }
    cursor = objectEnd + 1;
  }
  return steps;
}

function normalizeStep(step: unknown, index: number): WorkflowPlanStep {
  if (!step || typeof step !== "object" || Array.isArray(step)) {
    throw new Error(`OpenCode step ${index + 1} is not an object.`);
  }
  const record = step as Record<string, unknown>;
  if (typeof record.kind !== "string" || !allowedKinds.has(record.kind as NodeKind)) {
    throw new Error(`OpenCode step ${index + 1} uses an unsupported node type.`);
  }
  if (typeof record.title !== "string" || typeof record.purpose !== "string") {
    throw new Error(`OpenCode step ${index + 1} needs a title and purpose.`);
  }
  return {
    kind: record.kind as NodeKind,
    title: record.title.trim().slice(0, 80),
    purpose: record.purpose.trim().slice(0, 240),
  };
}

function findObjectEnd(value: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const character = value[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}
