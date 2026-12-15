// Builds the schema index: one embedded document per column of every BIRD database.
//   npm run index              # all databases
//   npm run index -- --db toxicology
import { parseArgs } from "node:util";
import { databasePath, listDatabaseIds } from "../db/databases.ts";
import { EMBEDDING_BASE_URL, EMBEDDING_MODEL, loadRepoEnv, requireEnv } from "../env.ts";
import { OpenAiCompatibleEmbeddings } from "../llm/embeddings.ts";
import { buildDocs } from "./documents.ts";
import { SchemaStore } from "./store.ts";

loadRepoEnv();
const { values } = parseArgs({ options: { db: { type: "string" } } });

const embeddings = new OpenAiCompatibleEmbeddings(
  EMBEDDING_BASE_URL(),
  requireEnv("OPEN_ROUTER_API_KEY"),
  EMBEDDING_MODEL(),
);
const store = SchemaStore.connect(requireEnv("DATABASE_URL"));

try {
  await store.ensureSchema();
  const ids = values.db ? [values.db] : listDatabaseIds();
  let tokens = 0;
  let cost = 0;
  for (const dbId of ids) {
    const { docs, skipped } = buildDocs(dbId, databasePath(dbId));
    const r = await embeddings.embed(docs.map((d) => d.content));
    await store.replaceDb(embeddings.model, dbId, docs, r.vectors);
    tokens += r.tokens;
    cost += r.costUsd;
    const note = skipped.length ? `  (CSV rows with no such column: ${skipped.join(", ")})` : "";
    console.log(`${dbId.padEnd(24)} ${String(docs.length).padStart(4)} columns${note}`);
  }
  const total = await store.countDocs(embeddings.model);
  console.log(`\n${total} documents for ${embeddings.model}; this run: ${tokens} tokens, $${cost.toFixed(6)}`);
} finally {
  await store.close();
}
