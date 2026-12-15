import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { LoopRunner } from "./agent/loop-runner.ts";
import { OpenAiCompatibleClient } from "./llm/client.ts";
import { buildServer } from "./server.ts";
import { defaultTools } from "./tools/index.ts";

// The repo-root .env holds OPEN_ROUTER_API_KEY (shared with the Python evals).
const envFile = resolve(import.meta.dirname, "../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const apiKey = process.env.OPEN_ROUTER_API_KEY;
if (!apiKey) {
  console.error("OPEN_ROUTER_API_KEY is not set (see .env.example)");
  process.exit(1);
}

const llm = new OpenAiCompatibleClient(process.env.LLM_BASE_URL ?? "https://openrouter.ai/api/v1", apiKey);
const runner = new LoopRunner(llm, defaultTools, { maxTurns: Number(process.env.AGENT_MAX_TURNS ?? 12) });
const app = buildServer(runner, process.env.AGENT_MODEL ?? "anthropic/claude-haiku-5.5", { logger: true });

// 127.0.0.1 by default: nothing outside this machine can reach the agent. Containers (step 5)
// will set HOST=0.0.0.0.
await app.listen({ host: process.env.HOST ?? "127.0.0.1", port: Number(process.env.PORT ?? 3000) });
