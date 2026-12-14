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
    const quotedTable = quoteLiteral(table);

    // pragma_table_info() is the table-valued form of PRAGMA table_info, so it works in a SELECT.
    const columnsResult = await runSql(
      ctx.dbPath,
      `SELECT name, type, pk, "notnull" FROM pragma_table_info(${quotedTable})`,
      { rowLimit: 500 },
    );
    if (columnsResult.error) return { content: `SQL error: ${columnsResult.error}` };
    if (columnsResult.rows.length === 0) return { content: `No table named ${table}. Use list_tables to see the names.` };

    const foreignKeysResult = await runSql(
      ctx.dbPath,
      `SELECT "from", "table", "to" FROM pragma_foreign_key_list(${quotedTable})`,
      { rowLimit: 500 },
    );

    const lines = [`Table ${quoteIdent(table)}`, "Columns:", ...columnsResult.rows.map(formatColumn)];
    if (foreignKeysResult.rows.length > 0) lines.push("Foreign keys:", ...foreignKeysResult.rows.map(formatForeignKey));
    return { content: lines.join("\n") };
  },
};

// One line per column, e.g. `  "id" INTEGER PRIMARY KEY NOT NULL`.
function formatColumn([name, type, pk, notnull]: unknown[]): string {
  // SQLite allows columns with no declared type; show ANY instead of a blank.
  const parts = [quoteIdent(String(name)), type || "ANY"];
  if (pk) parts.push("PRIMARY KEY");
  if (notnull) parts.push("NOT NULL");
  return `  ${parts.join(" ")}`;
}

// One line per foreign key, e.g. `  user_id -> users.id`.
function formatForeignKey([from, toTable, to]: unknown[]): string {
  // `to` is NULL when the FK points at the parent table's primary key implicitly.
  return `  ${from} -> ${toTable}.${to ?? "(primary key)"}`;
}
