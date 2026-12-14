import { runSql } from "../db/run-sql.ts";
import { quoteIdent, quoteLiteral } from "./format.ts";
import { stringArg, type Tool } from "./types.ts";

export const describeTable: Tool = {
  name: "describe_table",
  description:
    "Show a table's columns (name, type, primary key) and its foreign keys. " +
    "Column names with spaces must be double-quoted in SQL.",
  parameters: {
    type: "object",
    properties: { table: { type: "string", description: "Exact table name from list_tables" } },
    required: ["table"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const table = stringArg(args, "table");
    // pragma_table_info() is the table-valued form of PRAGMA table_info, so it works in a SELECT.
    const cols = await runSql(
      ctx.dbPath,
      `SELECT name, type, pk, "notnull" FROM pragma_table_info(${quoteLiteral(table)})`,
      { rowLimit: 500 },
    );
    if (cols.error) return { content: `SQL error: ${cols.error}` };
    if (cols.rows.length === 0) return { content: `No table named ${table}. Use list_tables to see the names.` };

    const fks = await runSql(
      ctx.dbPath,
      `SELECT "from", "table", "to" FROM pragma_foreign_key_list(${quoteLiteral(table)})`,
      { rowLimit: 500 },
    );

    const lines = [`Table ${quoteIdent(table)}`, "Columns:"];
    for (const [name, type, pk, notnull] of cols.rows) {
      const flags = [pk ? "PRIMARY KEY" : "", notnull ? "NOT NULL" : ""].filter(Boolean).join(" ");
      lines.push(`  ${quoteIdent(String(name))} ${type || "ANY"}${flags ? ` ${flags}` : ""}`);
    }
    if (fks.rows.length > 0) {
      lines.push("Foreign keys:");
      for (const [from, toTable, to] of fks.rows) lines.push(`  ${from} -> ${toTable}.${to ?? "(primary key)"}`);
    }
    return { content: lines.join("\n") };
  },
};
