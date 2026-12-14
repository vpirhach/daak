import { runSql } from "../db/run-sql.ts";
import { formatRows } from "./format.ts";
import { stringArg, type Tool } from "./types.ts";

export const runSqlTool: Tool = {
  name: "run_sql",
  description:
    "Run one read-only SQLite query and see up to 50 result rows. Use it to explore values " +
    "and to test your query before submitting. Errors are returned so you can fix the query.",
  parameters: {
    type: "object",
    properties: { sql: { type: "string", description: "A single SQLite SELECT statement" } },
    required: ["sql"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const sql = stringArg(args, "sql");
    const r = await runSql(ctx.dbPath, sql);
    // REVIEW: a failing query is a normal tool result, not an exception. The model reads
    // "SQL error: no such column: Schools" and writes a corrected query on the next turn.
    // This feedback is the main thing the agent has that the one-prompt baseline didn't.
    return { content: formatRows(r), ranSql: { sql, ok: r.error === null } };
  },
};
