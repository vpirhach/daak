import type { SqlResult } from "../db/run-sql.ts";

const MAX_CELL = 200;

function cell(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (v instanceof Uint8Array) return `<blob ${v.length} bytes>`;
  const s = String(v); // also covers bigint
  return s.length > MAX_CELL ? `${s.slice(0, MAX_CELL)}…` : s;
}

// A compact pipe-separated table: far fewer tokens than JSON, and models read it fine.
export function formatRows(r: SqlResult): string {
  if (r.error) return `SQL error: ${r.error}`;
  if (r.columns.length === 0) return "Statement ran; it returns no columns.";
  const lines = [r.columns.join(" | "), ...r.rows.map((row) => row.map(cell).join(" | "))];
  // REVIEW: tell the model explicitly when it sees only part of the result. Without the note it
  // may "count" the 50 visible rows and answer 50 when the real answer is 12,000.
  const footer = r.truncated
    ? `(first ${r.rows.length} rows shown; the query returns more)`
    : `(${r.rows.length} row${r.rows.length === 1 ? "" : "s"})`;
  return `${lines.join("\n")}\n${footer}`;
}

// Quote an identifier for SQLite: wrap in double quotes, double any quotes inside.
// BIRD has column and table names with spaces, e.g. "Academic Year".
export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

export function quoteLiteral(s: string): string {
  return `'${s.replaceAll("'", "''")}'`;
}
