import { describe, expect, it } from "vitest";
import { createDemoSystem, createOpportunityPlan } from "../../domain/planner";
import {
  createOpenCodeGeneralWorkflowPrompt,
  parseOpenCodeWorkflowPlan,
  parseOpenCodeWorkflowPlanProgress,
  parseWorkflowJsonInput,
  serializeSystemToJson,
} from "./workflow-plan";

const validPlan = JSON.stringify({
  steps: [
    { kind: "source-search", title: "Collect listings", purpose: "Read the local fixture dataset." },
    { kind: "normalize", title: "Normalize records", purpose: "Standardize listing fields." },
    { kind: "prepare-brief", title: "Prepare a brief", purpose: "Create a draft summary." },
  ],
});

describe("OpenCode workflow plan parsing", () => {
  it("accepts an allowlisted plan with the required start and final steps", () => {
    expect(parseOpenCodeWorkflowPlan(validPlan)).toHaveLength(3);
  });

  it("extracts JSON wrapped in a short explanation", () => {
    expect(parseOpenCodeWorkflowPlan(`Plan follows:\n${validPlan}`)[0].kind).toBe("source-search");
  });

  it("rejects unsupported node types", () => {
    const plan = JSON.stringify({ steps: [
      { kind: "source-search", title: "Search", purpose: "Read local fixtures." },
      { kind: "http-request", title: "Call API", purpose: "Fetch external data." },
      { kind: "prepare-brief", title: "Summarize", purpose: "Create a draft." },
    ] });
    expect(() => parseOpenCodeWorkflowPlan(plan)).toThrow(/unsupported node type/);
  });

  it("rejects plans outside the supported length and boundary kinds", () => {
    expect(() => parseOpenCodeWorkflowPlan(JSON.stringify({ steps: [{ kind: "source-search", title: "Search", purpose: "Search." }] })))
      .toThrow(/3 to 5 steps/);
    const wrongOrder = JSON.stringify({ steps: [
      { kind: "normalize", title: "Normalize", purpose: "Normalize." },
      { kind: "rank", title: "Rank", purpose: "Rank." },
      { kind: "prepare-brief", title: "Brief", purpose: "Summarize." },
    ] });
    expect(() => parseOpenCodeWorkflowPlan(wrongOrder)).toThrow(/must start with local fixture search/);
  });

  it("rejects invalid JSON", () => {
    expect(() => parseOpenCodeWorkflowPlan("not a plan")).toThrow(/did not return a JSON workflow plan/);
  });

  it("returns complete steps as soon as they arrive in the ACP text stream", () => {
    const first = '{"steps":[{"kind":"source-search","title":"Collect listings","purpose":"Read {local} fixture data."},';
    const partial = `${first}{"kind":"normalize","title":"Normalize`;

    expect(parseOpenCodeWorkflowPlanProgress(first)).toEqual([
      { kind: "source-search", title: "Collect listings", purpose: "Read {local} fixture data." },
    ]);
    expect(parseOpenCodeWorkflowPlanProgress(partial)).toHaveLength(1);
    expect(parseOpenCodeWorkflowPlanProgress(`${partial} listings","purpose":"Remove duplicates"},`)).toHaveLength(2);
  });
});

describe("workflow JSON import, export, and general prompts", () => {
  it("parses { steps } JSON with config, permissions, and general node kinds mapped to NodeKind", () => {
    const raw = JSON.stringify({
      name: "Remote Internship Pipeline",
      goal: "Find remote internships and draft an application email",
      steps: [
        {
          kind: "http-fetch",
          title: "Fetch listings",
          purpose: "Read listings from source.",
          config: { source: "local-opportunity-fixtures", query: "remote internships" },
        },
        {
          kind: "filter-jobs",
          title: "Filter remote",
          purpose: "Keep remote roles.",
        },
        {
          kind: "score-matches",
          title: "Score skills",
          purpose: "Prioritize Python.",
        },
        {
          kind: "submit-application",
          title: "Submit draft",
          purpose: "Send the application.",
          permission: {
            capabilityId: "email-send",
            resourceScope: "applications@example.com",
            operation: "submit",
            purpose: "Submit the application email",
          },
        },
      ],
    });

    const parsed = parseWorkflowJsonInput(raw);
    expect(parsed.name).toBe("Remote Internship Pipeline");
    expect(parsed.goal).toBe("Find remote internships and draft an application email");
    expect(parsed.importedSystem).toBeUndefined();
    expect(parsed.steps.map((step) => step.kind)).toEqual([
      "source-search",
      "eligibility-filter",
      "rank",
      "prepare-brief",
    ]);
    expect(parsed.steps[0].config).toEqual({
      source: "local-opportunity-fixtures",
      query: "remote internships",
    });
    expect(parsed.permissions).toEqual([
      {
        capabilityId: "email-send",
        resourceScope: "applications@example.com",
        operation: "submit",
        purpose: "Submit the application email",
        stepIndex: 3,
      },
    ]);
  });

  it("serializes and re-imports a full Magtar System JSON", () => {
    const base = createDemoSystem("Find remote internships");
    const nodes = createOpportunityPlan(base);
    const system = {
      ...base,
      workflow: { ...base.workflow, nodes, connections: [] },
      permissions: [
        {
          id: "perm_1",
          systemId: base.id,
          nodeId: nodes[4].id,
          capabilityId: "brief-write",
          resourceScope: "local-brief.md",
          operation: "write" as const,
          purpose: "Save brief to disk",
          state: "requested" as const,
        },
      ],
    };

    const json = serializeSystemToJson(system);
    expect(json).toContain("\n  ");

    const parsed = parseWorkflowJsonInput(json);
    expect(parsed.importedSystem).toEqual(system);
    expect(parsed.name).toBe(system.name);
    expect(parsed.goal).toBe(system.goal);
    expect(parsed.steps).toHaveLength(5);
    expect(parsed.permissions).toEqual([
      {
        capabilityId: "brief-write",
        resourceScope: "local-brief.md",
        operation: "write",
        purpose: "Save brief to disk",
        stepIndex: 4,
      },
    ]);
  });

  it("rejects invalid JSON or unsupported schemaVersion", () => {
    expect(() => parseWorkflowJsonInput("not json")).toThrow(/not valid JSON/);
    expect(() => parseWorkflowJsonInput(JSON.stringify({ schemaVersion: 2, workflow: { nodes: [], connections: [] } })))
      .toThrow(/Unsupported Magtar system schemaVersion/);
    expect(() => parseWorkflowJsonInput(JSON.stringify({ steps: [] }))).toThrow(/non-empty "steps"/);
  });

  it("builds a general workflow prompt supporting optional permissions", () => {
    const prompt = createOpenCodeGeneralWorkflowPrompt(
      "Find internships and submit applications",
      [{ role: "user", content: "Prefer remote Python roles" }],
    );
    expect(prompt).toContain("permissions");
    expect(prompt).toContain("User: Prefer remote Python roles");
    expect(prompt).toContain("User goal: Find internships and submit applications");
  });
});
