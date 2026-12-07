import type { WorkflowNode } from "./contracts";
import type { NodePatch } from "./reducer";

export interface NodeEditSuggestion {
  explanation: string;
  patch: NodePatch;
}

/**
 * Suggests a narrow, preview-only edit for one selected node.
 * Unsupported or ambiguous requests return null; this function never mutates the node.
 */
export function suggestNodeEdit(node: WorkflowNode, request: string): NodeEditSuggestion | null {
  if (node.kind !== "eligibility-filter") return null;

  const normalized = request.toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
  if (!/\bdeadlines?\b/.test(normalized)) return null;

  const number = "(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
  const threshold = new RegExp(`\\b(?:at least|minimum(?: of)?|no earlier than)\\s+(${number})\\s*(days?|weeks?)\\b`);
  const match = normalized.match(threshold);
  if (!match) return null;

  const amount = parseAmount(match[1]);
  const unit = match[2].startsWith("week") ? 7 : 1;
  const minimumDeadlineDays = amount * unit;
  if (!Number.isInteger(minimumDeadlineDays) || minimumDeadlineDays < 1 || minimumDeadlineDays > 3650) return null;

  const currentMinimum = node.config.minimumDeadlineDays;
  const purpose = `Only include opportunities with deadlines at least ${minimumDeadlineDays} days away.`;
  const currentDescription = typeof currentMinimum === "number"
    ? `The current minimum is ${currentMinimum} days.`
    : "No minimum deadline window is currently set.";

  return {
    explanation: `${currentDescription} This change sets the minimum to ${minimumDeadlineDays} days and keeps the rest of the system unchanged.`,
    patch: {
      purpose,
      config: { minimumDeadlineDays },
    },
  };
}

function parseAmount(value: string): number {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const words: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
  };
  return words[value] ?? Number.NaN;
}
