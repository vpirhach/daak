import { describe, expect, it } from "vitest";
import type { AgentRequest, AgentResult, AgentRunner } from "../src/agent/runner.ts";
import { UnknownDatabaseError } from "../src/db/databases.ts";
import { buildServer } from "../src/server.ts";

class StubRunner implements AgentRunner {
  last?: AgentRequest;
  constructor(private result: Partial<AgentResult> = {}) {}
  async run(req: AgentRequest): Promise<AgentResult> {
    this.last = req;
    if (req.dbId === "missing") throw new UnknownDatabaseError("unknown db_id: missing");
    return {
      answer: "60",
      sql: "SELECT COUNT(*) FROM schools",
      stopReason: "answered",
      turns: 2,
      usage: { promptTokens: 200, completionTokens: 20, costUsd: 0.002 },
      steps: [],
      ...this.result,
    };
  }
}

const ask = (runner: AgentRunner, payload: object) =>
  buildServer(runner, "default/model").inject({ method: "POST", url: "/ask", payload });

describe("POST /ask", () => {
  it("runs the agent and answers in snake case", async () => {
    const runner = new StubRunner();
    const res = await ask(runner, { question: "How many?", db_id: "toy", evidence: "hint" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      answer: "60",
      sql: "SELECT COUNT(*) FROM schools",
      stop_reason: "answered",
      model: "default/model",
      usage: { prompt_tokens: 200, completion_tokens: 20, cost_usd: 0.002 },
    });
    expect(runner.last).toEqual({ question: "How many?", evidence: "hint", dbId: "toy", model: "default/model" });
  });

  it("lets the caller pick the model", async () => {
    const runner = new StubRunner();
    await ask(runner, { question: "q", db_id: "toy", model: "openai/gpt-x" });
    expect(runner.last?.model).toBe("openai/gpt-x");
  });

  it.each([{ db_id: "toy" }, { question: "q" }, { question: "", db_id: "toy" }, { question: "q", db_id: "toy", x: 1 }])(
    "rejects a bad body %j",
    async (payload) => {
      expect((await ask(new StubRunner(), payload)).statusCode).toBe(400);
    },
  );

  it("answers 400 for an unknown database", async () => {
    const res = await ask(new StubRunner(), { question: "q", db_id: "missing" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/unknown db_id/);
  });

  it("answers 502 when the model call failed", async () => {
    const res = await ask(new StubRunner({ stopReason: "error", error: "HTTP 503" }), { question: "q", db_id: "toy" });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ stop_reason: "error", error: "HTTP 503" });
  });
});
