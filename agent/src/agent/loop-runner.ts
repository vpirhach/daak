import { databasePath } from "../db/databases.ts";
import type { LlmClient } from "../llm/client.ts";
import type { ChatMessage, ToolCall, ToolSpec, Usage } from "../llm/types.ts";
import { ToolArgError, type Tool, type ToolContext, type ToolResult } from "../tools/types.ts";
import { EXPLORE_PROMPT, userMessage } from "./prompt.ts";
import type { AgentRequest, AgentResult, AgentRunner, Step, StopReason } from "./runner.ts";

export interface LoopOptions {
  maxTurns?: number;
  maxToolChars?: number;
  systemPrompt?: string; // must match the tools: EXPLORE_PROMPT or SEARCH_PROMPT
}

// The hand-written agent loop: call the model, run the tools it asks for, feed the results
// back, repeat until it submits an answer or runs out of turns.
export class LoopRunner implements AgentRunner {
  private specs: ToolSpec[];
  private byName: Map<string, Tool>;
  private maxTurns: number;
  private maxToolChars: number;
  private systemPrompt: string;

  constructor(
    private llm: LlmClient,
    tools: Tool[],
    { maxTurns = 12, maxToolChars = 8000, systemPrompt = EXPLORE_PROMPT }: LoopOptions = {},
  ) {
    this.systemPrompt = systemPrompt;
    this.specs = tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
    this.byName = new Map(tools.map((t) => [t.name, t]));
    // REVIEW: the turn cap is the loop's only hard stop. Every turn re-sends the whole growing
    // conversation, so cost grows faster than linearly with turns. 12 leaves room to explore
    // and fix a few errors; a model stuck repeating the same failing query is cut off here.
    this.maxTurns = maxTurns;
    this.maxToolChars = maxToolChars;
  }

  async run(req: AgentRequest): Promise<AgentResult> {
    const ctx: ToolContext = { dbId: req.dbId, dbPath: databasePath(req.dbId) }; // throws on a bad db_id
    const messages: ChatMessage[] = [
      { role: "system", content: this.systemPrompt },
      { role: "user", content: userMessage(req) },
    ];
    const usage: Usage = { promptTokens: 0, completionTokens: 0, costUsd: 0 };
    const steps: Step[] = [];
    let lastGoodSql = "";

    const done = (stopReason: StopReason, turns: number, answer: string, sql: string, error?: string): AgentResult => ({
      answer,
      sql,
      stopReason,
      error,
      turns,
      usage,
      steps,
    });

    for (let turn = 1; turn <= this.maxTurns; turn++) {
      // 1. Ask the model what to do next, given everything so far.
      let reply;
      try {
        reply = await this.llm.chat(req.model, messages, this.specs);
      } catch (e) {
        return done("error", turn, "", lastGoodSql, (e as Error).message);
      }
      usage.promptTokens += reply.usage.promptTokens;
      usage.completionTokens += reply.usage.completionTokens;
      usage.costUsd += reply.usage.costUsd;
      // The assistant message (with its tool_calls) must go into the history before the tool
      // results: the API rejects a tool message whose tool_call_id it hasn't seen.
      messages.push(reply.message);

      const calls = reply.message.tool_calls ?? [];
      if (calls.length === 0) {
        // REVIEW: the model answered in prose without calling submit_answer. We still score
        // something: the last query that ran without error. That is a guess at what the model
        // meant; check how often stop_reason is "no_tool_call" in the eval results.
        return done("no_tool_call", turn, reply.message.content ?? "", lastGoodSql);
      }

      // 2. Run every tool the model asked for (models may ask for several in one turn).
      let final: ToolResult["final"];
      for (const call of calls) {
        const result = await this.execute(call, ctx);
        if (result.ranSql?.ok) lastGoodSql = result.ranSql.sql;
        if (result.final) final = result.final;

        // REVIEW: tool output is capped before it enters the conversation. One wide table or a
        // long text column could otherwise add tens of thousands of tokens, and they would be
        // paid again on every later turn.
        const content =
          result.content.length > this.maxToolChars
            ? `${result.content.slice(0, this.maxToolChars)}\n…(output cut at ${this.maxToolChars} characters)`
            : result.content;
        // 3. Feed the result back, tied to the call by its id.
        messages.push({ role: "tool", tool_call_id: call.id, content });
        steps.push({ turn, tool: call.function.name, args: call.function.arguments, result: content.slice(0, 500) });
      }
      if (final) return done("answered", turn, final.answer, final.sql);
    }

    return done("max_turns", this.maxTurns, "", lastGoodSql);
  }

  // Every failure becomes text for the model; nothing a tool call does can crash the run.
  private async execute(call: ToolCall, ctx: ToolContext): Promise<ToolResult> {
    const tool = this.byName.get(call.function.name);
    if (!tool) {
      return { content: `Unknown tool "${call.function.name}". Available: ${[...this.byName.keys()].join(", ")}` };
    }
    let args: Record<string, unknown>;
    try {
      // Some models send "" instead of "{}" for tools without arguments.
      const parsed: unknown = JSON.parse(call.function.arguments || "{}");
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
      args = parsed as Record<string, unknown>;
    } catch {
      return { content: `Arguments for ${tool.name} are not a valid JSON object: ${call.function.arguments}` };
    }
    try {
      return await tool.execute(args, ctx);
    } catch (e) {
      if (e instanceof ToolArgError) return { content: `Bad arguments for ${tool.name}: ${e.message}` };
      return { content: `${tool.name} failed: ${(e as Error).message}` };
    }
  }
}
