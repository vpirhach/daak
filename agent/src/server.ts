import Fastify, { type FastifyServerOptions } from "fastify";
import type { AgentRunner } from "./agent/runner.ts";
import { UnknownDatabaseError } from "./db/databases.ts";

interface AskBody {
  question: string;
  evidence?: string;
  db_id: string;
  model?: string;
}

// Fastify validates the body against this JSON Schema before the handler runs, and answers
// 400 on its own when it doesn't match. The handler can trust the shape.
const askSchema = {
  body: {
    type: "object",
    required: ["question", "db_id"],
    additionalProperties: false,
    properties: {
      question: { type: "string", minLength: 1 },
      evidence: { type: "string" },
      db_id: { type: "string", minLength: 1 },
      model: { type: "string", minLength: 1 },
    },
  },
} as const;

export function buildServer(runner: AgentRunner, defaultModel: string, opts: FastifyServerOptions = {}) {
  // REVIEW: Fastify's validator defaults to removeAdditional: true, which silently DROPS unknown
  // fields even with additionalProperties: false. A client sending { "max_turns": 3 } would get
  // a 200 and no idea the field was ignored. Turning it off makes unknown fields a 400.
  const app = Fastify({ ajv: { customOptions: { removeAdditional: false } }, ...opts });

  // For Kubernetes probes later (step 5): "is the process up and serving?"
  app.get("/healthz", async () => ({ ok: true }));

  app.post<{ Body: AskBody }>("/ask", { schema: askSchema }, async (req, reply) => {
    const { question, evidence, db_id, model = defaultModel } = req.body;
    let result;
    try {
      result = await runner.run({ question, evidence, dbId: db_id, model });
    } catch (e) {
      if (e instanceof UnknownDatabaseError) return reply.code(400).send({ error: e.message });
      throw e; // Fastify turns it into a 500
    }
    // Snake case on the wire, to match the Python eval side.
    const body = {
      answer: result.answer,
      sql: result.sql,
      stop_reason: result.stopReason,
      error: result.error,
      turns: result.turns,
      model,
      usage: {
        prompt_tokens: result.usage.promptTokens,
        completion_tokens: result.usage.completionTokens,
        cost_usd: result.usage.costUsd,
      },
      steps: result.steps,
    };
    // REVIEW: a failed model call is a 502 (bad gateway: our upstream failed), not a 500.
    // The body still carries the tokens and cost spent before the failure, so evals count them.
    return reply.code(result.stopReason === "error" ? 502 : 200).send(body);
  });

  return app;
}
