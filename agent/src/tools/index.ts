import type { SchemaSearcher } from "../schema-index/search.ts";
import { describeTable } from "./describe-table.ts";
import { listTables } from "./list-tables.ts";
import { runSqlTool } from "./run-sql.ts";
import { sampleRows } from "./sample-rows.ts";
import { searchSchemaTool } from "./search-schema.ts";
import { submitAnswer } from "./submit-answer.ts";
import type { Tool } from "./types.ts";

// Step 2: the agent explores the schema blind.
export const exploreTools: Tool[] = [listTables, describeTable, sampleRows, runSqlTool, submitAnswer];

// Step 3: search first. list_tables stays, but its description makes it the fallback.
export function searchTools(searcher: SchemaSearcher, k: number): Tool[] {
  const listTablesFallback: Tool = {
    ...listTables,
    description: "List every table name. Use only when search_schema did not find what you need.",
  };
  return [searchSchemaTool(searcher, k), describeTable, sampleRows, runSqlTool, submitAnswer, listTablesFallback];
}
