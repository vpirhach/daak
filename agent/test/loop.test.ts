import { beforeAll, describe, expect, it } from "vitest";
import { LoopRunner } from "../src/agent/loop-runner.ts";
import { exploreTools } from "../src/tools/index.ts";
import { call, FakeLlm, makeToyDb, toolTurn } from "./helpers.ts";

const req = { question: "How many schools are there?", dbId: "toy", model: "fake" };

beforeAll(() => {
  process.env.BIRD_DATABASES_DIR = makeToyDb().dir;
});

describe("LoopRunner", () => {
  it("explores, queries and submits", async () => {
    const llm = new FakeLlm([
      toolTurn(call("list_tables", {})),
      toolTurn(call("run_sql", { sql: "SELECT COUNT(*) FROM schools" })),
      toolTurn(call("submit_answer", { sql: "SELECT COUNT(*) FROM schools", answer: "There are 60 schools." })),
    ]);
    const r = await new LoopRunner(llm, exploreTools).run(req);

    expect(r).toMatchObject({ stopReason: "answered", sql: "SELECT COUNT(*) FROM schools", turns: 3 });
    expect(r.answer).toBe("There are 60 schools.");
    expect(r.usage).toEqual({ promptTokens: 300, completionTokens: 30, costUsd: expect.closeTo(0.003) });
    expect(r.steps.map((s) => s.tool)).toEqual(["list_tables", "run_sql", "submit_answer"]);

    // The second request must carry: system, user, assistant(tool call), tool result.
    const second = llm.sent[1]!;
    expect(second.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
    expect(second[3]).toMatchObject({ role: "tool", content: "schools\nscores" });
  });

  it("feeds a SQL error back so the model can fix it", async () => {
    const llm = new FakeLlm([
      toolTurn(call("run_sql", { sql: "SELECT COUNT(*) FROM school" })),
      toolTurn(call("submit_answer", { sql: "SELECT COUNT(*) FROM schools", answer: "60" })),
    ]);
    const r = await new LoopRunner(llm, exploreTools).run(req);

    const toolMsg = llm.sent[1]!.at(-1)!;
    expect(toolMsg).toMatchObject({ role: "tool", content: "SQL error: no such table: school" });
    expect(r.stopReason).toBe("answered");
  });

  it("runs several tool calls from one turn, each answered by id", async () => {
    const a = call("describe_table", { table: "schools" });
    const b = call("describe_table", { table: "scores" });
    const llm = new FakeLlm([toolTurn(a, b), toolTurn(call("submit_answer", { sql: "SELECT 1", answer: "1" }))]);
    await new LoopRunner(llm, exploreTools).run(req);

    const tools = llm.sent[1]!.filter((m) => m.role === "tool");
    expect(tools.map((m) => (m as { tool_call_id: string }).tool_call_id)).toEqual([a.id, b.id]);
  });

  it("turns unknown tools and bad JSON into messages, not crashes", async () => {
    const llm = new FakeLlm([
      toolTurn(call("drop_database", {}), call("run_sql", "{not json")),
      toolTurn(call("submit_answer", { sql: "SELECT 1", answer: "1" })),
    ]);
    const r = await new LoopRunner(llm, exploreTools).run(req);

    const [unknown, badJson] = llm.sent[1]!.slice(-2);
    expect(unknown).toMatchObject({ content: expect.stringMatching(/^Unknown tool "drop_database"/) });
    expect(badJson).toMatchObject({ content: expect.stringMatching(/not a valid JSON object/) });
    expect(r.stopReason).toBe("answered");
  });

  it("stops at the turn cap and falls back to the last working SQL", async () => {
    const llm = new FakeLlm([
      toolTurn(call("run_sql", { sql: "SELECT id FROM schools LIMIT 1" })),
      toolTurn(call("run_sql", { sql: "SELECT broken" })),
      toolTurn(call("list_tables", {})),
    ]);
    const r = await new LoopRunner(llm, exploreTools, { maxTurns: 3 }).run(req);
    expect(r).toMatchObject({ stopReason: "max_turns", turns: 3, sql: "SELECT id FROM schools LIMIT 1" });
  });

  it("uses the last working SQL when the model stops calling tools", async () => {
    const llm = new FakeLlm([
      toolTurn(call("run_sql", { sql: "SELECT COUNT(*) FROM schools" })),
      { role: "assistant", content: "There are 60 schools." },
    ]);
    const r = await new LoopRunner(llm, exploreTools).run(req);
    expect(r).toMatchObject({ stopReason: "no_tool_call", answer: "There are 60 schools.", sql: "SELECT COUNT(*) FROM schools" });
  });

  it("keeps going when submit_answer is rejected", async () => {
    const llm = new FakeLlm([
      toolTurn(call("submit_answer", { sql: "SELECT nope FROM schools", answer: "?" })),
      toolTurn(call("submit_answer", { sql: "SELECT COUNT(*) FROM schools", answer: "60" })),
    ]);
    const r = await new LoopRunner(llm, exploreTools).run(req);
    expect(r).toMatchObject({ stopReason: "answered", turns: 2 });
  });

  it("cuts long tool output", async () => {
    const llm = new FakeLlm([
      toolTurn(call("run_sql", { sql: "SELECT name FROM schools" })),
      toolTurn(call("submit_answer", { sql: "SELECT 1", answer: "1" })),
    ]);
    await new LoopRunner(llm, exploreTools, { maxToolChars: 40 }).run(req);
    expect(llm.sent[1]!.at(-1)).toMatchObject({ content: expect.stringMatching(/output cut at 40 characters\)$/) });
  });

  it("reports a failed model call with the usage spent so far", async () => {
    const llm = new FakeLlm([toolTurn(call("list_tables", {})), new Error("HTTP 503")]);
    const r = await new LoopRunner(llm, exploreTools).run(req);
    expect(r).toMatchObject({ stopReason: "error", error: "HTTP 503", turns: 2 });
    expect(r.usage.promptTokens).toBe(100);
  });
});
