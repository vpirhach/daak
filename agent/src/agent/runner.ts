import type { Usage } from "../llm/types.ts";

export interface AgentRequest {
  question: string;
  evidence?: string; // BIRD's domain hint; real users won't send one
  dbId: string;
  model: string;
}

export type StopReason =
  | "answered" // submit_answer accepted
  | "no_tool_call" // the model replied in plain text instead of calling a tool
  | "max_turns" // ran out of turns
  | "error"; // the model call failed

export interface Step {
  turn: number;
  tool: string;
  args: string; // raw JSON from the model, kept as-is for debugging
  result: string; // what the model saw, shortened
}

export interface AgentResult {
  answer: string;
  sql: string; // the SQL to score; "" when there is none
  stopReason: StopReason;
  error?: string;
  turns: number;
  usage: Usage; // summed over every model call in the run
  steps: Step[];
}

// REVIEW: the one seam the rest of the system depends on. The HTTP server and the evals only
// see run(). In step 10 a LangGraph implementation goes behind the same interface, so both
// can be scored on the same questions with no other change.
export interface AgentRunner {
  run(req: AgentRequest): Promise<AgentResult>;
}
