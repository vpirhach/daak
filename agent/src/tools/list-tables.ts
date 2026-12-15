import { runSql } from "../db/run-sql.ts";
import type { Tool } from "./types.ts";

export const listTables: Tool = {
  name: "list_tables",
  description: "List all tables in the database. Call this first to see what data exists.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  async execute(_args, ctx) {
    const r = await runSql(
      ctx.dbPath,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      { rowLimit: 1000 },
    );
    if (r.error) return { content: `SQL error: ${r.error}` };
    return { content: r.rows.map((row) => String(row[0])).join("\n") };
  },
};
