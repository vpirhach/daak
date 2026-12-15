import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parse } from "csv-parse/sync";

// One indexed document = one column of one table.
export interface ColumnDoc {
  dbId: string;
  table: string;
  column: string; // the real name in SQLite, as the model must write it in SQL
  type: string;
  description: string; // BIRD's description, or its expanded column name when that is all it has
  values: string; // BIRD's notes on what the values mean (codes, units, formats); may be ""
  content: string; // the text that gets embedded
}

const MAX_VALUES_CHARS = 300;

// BIRD ships <db>/database_description/<table>.csv. Most are UTF-8 with a byte-order mark; a few
// are Windows-1252. A fatal UTF-8 decoder throws on bytes that aren't valid UTF-8, so we know
// which one we have instead of getting mojibake.
export function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

interface CsvRow {
  original_column_name?: string;
  column_name?: string;
  column_description?: string;
  value_description?: string;
}

export function buildDocs(dbId: string, dbPath: string): { docs: ColumnDoc[]; skipped: string[] } {
  const descDir = join(dbPath, "..", "database_description");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const docs: ColumnDoc[] = [];
  const skipped: string[] = [];
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((r) => String(r.name));

    for (const table of tables) {
      const cols = db.prepare("SELECT name, type FROM pragma_table_info(?)").all(table);
      const csvPath = join(descDir, `${table}.csv`);
      const rows: CsvRow[] = existsSync(csvPath)
        ? parse(decodeCsv(readFileSync(csvPath)), { columns: true, skip_empty_lines: true, relax_column_count: true })
        : [];
      // CSV names sometimes differ in case or carry stray spaces; match loosely, keep SQLite's spelling.
      const byName = new Map(rows.map((r) => [(r.original_column_name ?? "").trim().toLowerCase(), r]));
      const known = new Set(cols.map((c) => String(c.name).toLowerCase()));
      for (const r of rows) {
        const name = (r.original_column_name ?? "").trim();
        if (!known.has(name.toLowerCase())) skipped.push(`${table}.${name}`);
      }

      for (const c of cols) {
        const column = String(c.name);
        const row = byName.get(column.toLowerCase());
        docs.push(makeDoc(dbId, table, column, String(c.type || "ANY"), row));
      }
    }
  } finally {
    db.close();
  }
  return { docs, skipped };
}

export function makeDoc(dbId: string, table: string, column: string, type: string, row?: CsvRow): ColumnDoc {
  const expanded = clean(row?.column_name);
  const described = clean(row?.column_description);
  // 146 BIRD columns have no description; the expanded name ("free meal count") is still more
  // searchable than a raw name like "FRPM Count (K-12)".
  const description = described || expanded;
  const values = cut(clean(row?.value_description), MAX_VALUES_CHARS);

  // REVIEW: this is exactly what gets embedded, so it decides what a search can match. The table
  // name is included because questions often name the entity ("schools", "drivers") rather than
  // the column. The db name is left out: every search is already filtered to one database. Value
  // notes are cut: a few run to thousands of characters of code lists and would drown the meaning.
  const lines = [`Table: ${table}`, `Column: ${column} (${type})`];
  if (expanded && expanded.toLowerCase() !== column.toLowerCase()) lines.push(`Name: ${expanded}`);
  if (description && description !== expanded) lines.push(`Description: ${description}`);
  if (values) lines.push(`Values: ${values}`);
  return { dbId, table, column, type, description, values, content: lines.join("\n") };
}

function clean(s: string | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

function cut(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
