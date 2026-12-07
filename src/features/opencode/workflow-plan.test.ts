import { describe, expect, it } from "vitest";
import { parseOpenCodeWorkflowPlan, parseOpenCodeWorkflowPlanProgress } from "./workflow-plan";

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
