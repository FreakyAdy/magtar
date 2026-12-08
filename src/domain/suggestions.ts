import type { WorkflowNode } from "./contracts";
import type { NodePatch } from "./reducer";

export interface NodeEditSuggestion {
  explanation: string;
  patch: NodePatch;
}

const LOCATION_MATCHERS: Array<{ label: "Remote" | "Bengaluru" | "India"; pattern: RegExp }> = [
  { label: "Remote", pattern: /\bremote\b/ },
  { label: "Bengaluru", pattern: /\b(?:bengaluru|bangalore)\b/ },
  { label: "India", pattern: /\bindia\b/ },
];

const TYPE_MATCHERS: Array<{ label: "internship" | "hackathon" | "fellowship"; pattern: RegExp }> = [
  { label: "internship", pattern: /\binternships?\b/ },
  { label: "hackathon", pattern: /\bhackathons?\b/ },
  { label: "fellowship", pattern: /\bfellowships?\b/ },
];

const SKILL_MATCHERS: Array<{ label: string; pattern: RegExp }> = [
  { label: "civic technology", pattern: /\bcivic(?:\s+technology|\s+tech)\b/ },
  { label: "typescript", pattern: /\btypescript\b/ },
  { label: "python", pattern: /\bpython\b/ },
  { label: "research", pattern: /\bresearch\b/ },
  { label: "react", pattern: /\breact\b/ },
  { label: "design", pattern: /\bdesign\b/ },
  { label: "data", pattern: /\bdata\b/ },
];

/**
 * Suggests a narrow, preview-only edit for one selected node.
 * Unsupported or ambiguous requests return null; this function never mutates the node.
 */
export function suggestNodeEdit(node: WorkflowNode, request: string): NodeEditSuggestion | null {
  if (node.kind !== "eligibility-filter" && node.kind !== "rank") return null;

  const normalized = request.toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
  if (!normalized || hasUnsupportedField(normalized)) return null;

  if (node.kind === "rank") {
    return suggestRankEdit(node, normalized);
  }

  return suggestEligibilityFilterEdit(node, normalized);
}

function hasUnsupportedField(normalized: string): boolean {
  return /\b(?:fee|stipend|salary|compensation|pay|employer|company|apply[\s-]?link)\b|\$\d+/.test(normalized);
}

function isAdditiveRequest(normalized: string): boolean {
  return /\b(?:include|add|also)\b/.test(normalized)
    && !/\bonly\b/.test(normalized)
    && !isRemovalRequest(normalized);
}

function isRemovalRequest(normalized: string): boolean {
  return /\b(?:exclude|remove|without|drop)\b/.test(normalized) && !/\b(?:only|include)\b/.test(normalized);
}

function suggestRankEdit(node: WorkflowNode, normalized: string): NodeEditSuggestion | null {
  const mentionedSkills = extractMatches(normalized, SKILL_MATCHERS);
  if (mentionedSkills.length === 0) return null;

  const current = asStringArray(node.config.prioritize);
  const prioritize = applyListUpdate(current, mentionedSkills, normalized);
  if (!prioritize || prioritize.length === 0) return null;

  const currentText = current.length
    ? `Currently prioritizing ${current.join(", ")}.`
    : "No priority skills are currently configured.";
  return {
    explanation: `${currentText} This change prioritizes ${prioritize.join(", ")} and keeps the rest of the system unchanged.`,
    patch: {
      purpose: `Prioritize opportunities matching ${prioritize.join(", ")}.`,
      config: { prioritize },
    },
  };
}

function suggestEligibilityFilterEdit(node: WorkflowNode, normalized: string): NodeEditSuggestion | null {
  const minimumDeadlineDays = extractMinimumDeadlineDays(normalized);
  const mentionedLocations = extractMatches(normalized, LOCATION_MATCHERS);
  const mentionedTypes = extractMatches(normalized, TYPE_MATCHERS);
  const mentionedSkills = extractMatches(normalized, SKILL_MATCHERS);

  if (
    minimumDeadlineDays === null
    && mentionedLocations.length === 0
    && mentionedTypes.length === 0
    && mentionedSkills.length === 0
  ) {
    return null;
  }

  if (
    minimumDeadlineDays !== null
    && mentionedLocations.length === 0
    && mentionedTypes.length === 0
    && mentionedSkills.length === 0
  ) {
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

  const config: WorkflowNode["config"] = {};
  const summaryParts: string[] = [];
  const explanationParts: string[] = [];

  if (minimumDeadlineDays !== null) {
    config.minimumDeadlineDays = minimumDeadlineDays;
    summaryParts.push(`deadlines at least ${minimumDeadlineDays} days away`);
    explanationParts.push(`sets the minimum deadline to ${minimumDeadlineDays} days`);
  }

  if (mentionedLocations.length > 0) {
    const acceptedLocations = applyListUpdate(asStringArray(node.config.acceptedLocations), mentionedLocations, normalized);
    if (!acceptedLocations || acceptedLocations.length === 0) return null;
    config.acceptedLocations = acceptedLocations;
    summaryParts.push(`locations ${acceptedLocations.join(", ")}`);
    explanationParts.push(`updates accepted locations to ${acceptedLocations.join(", ")}`);
  }

  if (mentionedTypes.length > 0) {
    const types = applyListUpdate(asStringArray(node.config.types), mentionedTypes, normalized);
    if (!types || types.length === 0) return null;
    config.types = types;
    summaryParts.push(`types ${types.join(", ")}`);
    explanationParts.push(`updates opportunity types to ${types.join(", ")}`);
  }

  if (mentionedSkills.length > 0) {
    const interests = applyListUpdate(asStringArray(node.config.interests), mentionedSkills, normalized);
    if (!interests || interests.length === 0) return null;
    config.interests = interests;
    summaryParts.push(`skills ${interests.join(", ")}`);
    explanationParts.push(`updates skill interests to ${interests.join(", ")}`);
  }

  return {
    explanation: `This change ${explanationParts.join(" and ")} and keeps the rest of the system unchanged.`,
    patch: {
      purpose: `Only include opportunities matching ${summaryParts.join("; ")}.`,
      config,
    },
  };
}

function extractMinimumDeadlineDays(normalized: string): number | null {
  if (!/\bdeadlines?\b/.test(normalized)) return null;

  const number = "(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
  const threshold = new RegExp(`\\b(?:at least|minimum(?: of)?|no earlier than)\\s+(${number})\\s*(days?|weeks?)\\b`);
  const match = normalized.match(threshold);
  if (!match) return null;

  const amount = parseAmount(match[1]);
  const unit = match[2].startsWith("week") ? 7 : 1;
  const minimumDeadlineDays = amount * unit;
  if (!Number.isInteger(minimumDeadlineDays) || minimumDeadlineDays < 1 || minimumDeadlineDays > 3650) return null;
  return minimumDeadlineDays;
}

function extractMatches<T extends string>(normalized: string, matchers: Array<{ label: T; pattern: RegExp }>): T[] {
  return matchers.filter((entry) => entry.pattern.test(normalized)).map((entry) => entry.label);
}

function applyListUpdate(current: string[], mentioned: string[], normalized: string): string[] | null {
  if (isRemovalRequest(normalized)) {
    const remaining = current.filter((item) => !mentioned.includes(item));
    return remaining.length > 0 ? remaining : null;
  }
  if (isAdditiveRequest(normalized)) {
    return [...new Set([...current, ...mentioned])];
  }
  return [...new Set(mentioned)];
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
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
