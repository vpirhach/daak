// The step 2 "by hand" task, written for review instead.
import { runSql } from "../db/run-sql.ts";
import { formatRows, quoteIdent } from "./format.ts";
import { stringArg, type Tool } from "./types.ts";

export const sampleRows: Tool = {
  name: "sample_rows",
  // REVIEW: why a separate tool when run_sql can do SELECT * LIMIT 3? Column types alone don't
  // say how values look: is a date '2014-01-31' or '31/01/2014'? Is gender 'M' or 'Male'?
  // A dedicated, cheap tool nudges the model to look before it writes a WHERE clause.
  description:
    "Show 3 example rows from a table, to see how values are actually written " +
    "(date formats, codes, capitalisation) before filtering on them.",
  parameters: {
    type: "object",
    properties: { table: { type: "string", description: "Exact table name from list_tables" } },
    required: ["table"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const table = stringArg(args, "table");
    // REVIEW: the table name comes from the model, so it is quoted as an identifier, never
    // pasted in raw. A name like `x"; DROP TABLE y; --` stays one harmless (and unknown) name.
    // The read-only connection would block the DROP anyway; quoting keeps the query well-formed.
    const r = await runSql(ctx.dbPath, `SELECT * FROM ${quoteIdent(table)} LIMIT 3`);
    return { content: formatRows(r) };
  },
};
