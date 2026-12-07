import type { WorkflowPlanStep } from "../../domain/planner";
import { parseOpenCodeWorkflowPlan, createOpenCodeWorkflowPrompt } from "../opencode/workflow-plan";
import { completeOpenAICompatible, type OpenAICompatibleSettings } from "./provider-settings";

export async function generateCompatibleWorkflowPlan(
  settings: OpenAICompatibleSettings,
  goal: string,
  conversationContext: Array<{ role: string; content: string }> = [],
): Promise<WorkflowPlanStep[]> {
  const response = await completeOpenAICompatible(
    settings,
    [{ role: "user", content: createOpenCodeWorkflowPrompt(goal, conversationContext) }],
    { jsonMode: true },
  );
  return parseOpenCodeWorkflowPlan(response);
}
