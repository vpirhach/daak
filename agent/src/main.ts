import { LoopRunner } from "./agent/loop-runner.ts";
import { EXPLORE_PROMPT, SEARCH_PROMPT } from "./agent/prompt.ts";
import { EMBEDDING_BASE_URL, EMBEDDING_MODEL, LLM_BASE_URL, loadRepoEnv, requireEnv } from "./env.ts";
import { OpenAiCompatibleClient } from "./llm/client.ts";
import { OpenAiCompatibleEmbeddings } from "./llm/embeddings.ts";
import { PgSchemaSearcher } from "./schema-index/search.ts";
import { SchemaStore } from "./schema-index/store.ts";
import { buildServer } from "./server.ts";
import { exploreTools, searchTools } from "./tools/index.ts";

loadRepoEnv();
const apiKey = requireEnv("OPEN_ROUTER_API_KEY");

// search (step 3, default) or explore (step 2, kept so its numbers can be reproduced).
const toolset = process.env.AGENT_TOOLSET ?? "search";
if (toolset !== "search" && toolset !== "explore") {
  console.error(`AGENT_TOOLSET must be "search" or "explore", got "${toolset}"`);
  process.exit(1);
}
const k = Number(process.env.SCHEMA_SEARCH_K ?? 10);

let searcher: PgSchemaSearcher | undefined;
if (toolset === "search") {
  const embeddings = new OpenAiCompatibleEmbeddings(EMBEDDING_BASE_URL(), apiKey, EMBEDDING_MODEL());
  searcher = new PgSchemaSearcher(embeddings, SchemaStore.connect(requireEnv("DATABASE_URL")));
}

const llm = new OpenAiCompatibleClient(LLM_BASE_URL(), apiKey);
const runner = new LoopRunner(llm, searcher ? searchTools(searcher, k) : exploreTools, {
  maxTurns: Number(process.env.AGENT_MAX_TURNS ?? 12),
  systemPrompt: searcher ? SEARCH_PROMPT : EXPLORE_PROMPT,
});
const config = searcher ? { toolset, k, embedding_model: searcher.model } : { toolset };
const app = buildServer(runner, process.env.AGENT_MODEL ?? "anthropic/claude-haiku-5.5", { logger: true }, {
  config,
  searcher,
  defaultK: k,
});

// 127.0.0.1 by default: nothing outside this machine can reach the agent. Containers (step 5)
// will set HOST=0.0.0.0.
await app.listen({ host: process.env.HOST ?? "127.0.0.1", port: Number(process.env.PORT ?? 3000) });
