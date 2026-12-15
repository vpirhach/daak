export interface ToolContext {
  dbId: string; // the database this run is about, already validated
  dbPath: string;
}

export interface ToolResult {
  content: string; // what the model sees as the tool message
  ranSql?: { sql: string; ok: boolean }; // set by tools that ran model-written SQL
  final?: { sql: string; answer: string }; // set by submit_answer: ends the run
}

export interface Tool {
  name: string;
  description: string; // the model reads this to decide when to call the tool: write it for the model
  parameters: object; // JSON Schema for the arguments
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

// Thrown for bad arguments; the loop turns it into a tool message so the model can retry.
export class ToolArgError extends Error {}

export function stringArg(args: Record<string, unknown>, name: string): string {
  const v = args[name];
  if (typeof v !== "string" || v.trim() === "") throw new ToolArgError(`"${name}" must be a non-empty string`);
  return v;
}
