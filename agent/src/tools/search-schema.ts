import { runSql } from "../db/run-sql.ts";
import type { SchemaSearcher } from "../schema-index/search.ts";
import type { SearchHit } from "../schema-index/store.ts";
import { foreignKeyLines } from "./describe-table.ts";
import { quoteIdent, quoteLiteral } from "./format.ts";
import { stringArg, type Tool } from "./types.ts";

const MAX_TEXT = 200;

// REVIEW: k is fixed by the server (SCHEMA_SEARCH_K), not a tool argument. If the model could
// pick k, every eval run would mix different k values and the k=5/10/20 comparison would mean
// nothing. The model can still search again with other words to see more.
export function searchSchemaTool(searcher: SchemaSearcher, k: number): Tool {
  return {
    name: "search_schema",
    description:
      `Find the columns most relevant to what you need, by meaning, with their descriptions. ` +
      `Returns the top ${k} columns grouped by table, plus the foreign keys of those tables. ` +
      `Describe the data in plain words, e.g. "free meal count per school" or "driver nationality". ` +
      `Call it again with different words for other parts of the question.`,
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "What data you are looking for, in plain words" } },
      required: ["query"],
      additionalProperties: false,
    },
    async execute(args, ctx) {
      const query = stringArg(args, "query");
      const hits = await searcher.search(ctx.dbId, query, k);
      if (hits.length === 0) return { content: "No columns indexed for this database. Use list_tables instead." };
      const tables = groupByTable(hits).map(([table]) => table);
      const [fks, columns] = await Promise.all([
        Promise.all(tables.map((t) => foreignKeyLines(ctx.dbPath, t, true))),
        Promise.all(tables.map((t) => columnNames(ctx.dbPath, t))),
      ]);
      return { content: formatHits(query, hits, fks.flat(), new Map(tables.map((t, i) => [t, columns[i]!]))) };
    },
  };
}

async function columnNames(dbPath: string, table: string): Promise<string[]> {
  const r = await runSql(dbPath, `SELECT name FROM pragma_table_info(${quoteLiteral(table)})`, { rowLimit: 1000 });
  return r.rows.map((row) => String(row[0]));
}

// Tables in order of their best-matching column; columns keep their rank inside each table.
export function groupByTable(hits: SearchHit[]): [string, SearchHit[]][] {
  const groups = new Map<string, SearchHit[]>();
  for (const h of hits) {
    const g = groups.get(h.table);
    if (g) g.push(h);
    else groups.set(h.table, [h]);
  }
  return [...groups];
}

export function formatHits(
  query: string,
  hits: SearchHit[],
  foreignKeys: string[],
  allColumns: Map<string, string[]> = new Map(),
): string {
  const lines = [`Top ${hits.length} columns for "${query}", best match first:`];
  for (const [table, cols] of groupByTable(hits)) {
    lines.push("", `Table ${quoteIdent(table)}`);
    for (const c of cols) {
      let line = `  ${quoteIdent(c.column)} ${c.type}`;
      if (c.description) line += ` -- ${cut(c.description)}`;
      if (c.values) line += ` [values: ${cut(c.values)}]`;
      lines.push(line);
    }
    // REVIEW: added after the first 20-question run (13/20 vs 18/20 in step 2). With only the
    // top k, the agent took the hits for the whole table and missed filter columns it never saw
    // (satscores.rtype). Names only, no descriptions: a cheap view of what else exists, and the
    // model can describe_table or search again for the ones that look relevant.
    const shown = new Set(cols.map((c) => c.column));
    const others = (allColumns.get(table) ?? []).filter((c) => !shown.has(c));
    if (others.length > 0) lines.push(`  Other columns: ${others.map(quoteIdent).join(", ")}`);
  }
  if (foreignKeys.length > 0) lines.push("", "Foreign keys of these tables:", ...foreignKeys);
  // REVIEW: this is the recovery path when retrieval misses. Only the top k columns are shown,
  // so a needed column can be absent; the model is told how to look further.
  lines.push("", "Missing something? Search again with other words, or use describe_table / list_tables.");
  return lines.join("\n");
}

function cut(s: string): string {
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s;
}
