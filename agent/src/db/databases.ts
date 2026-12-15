import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

// agent/src/db -> repo root -> data/bird/databases (downloaded by `uv run daak-download`).
const DEFAULT_DIR = resolve(import.meta.dirname, "../../../data/bird/databases");

export function databasesDir(): string {
  return process.env.BIRD_DATABASES_DIR ?? DEFAULT_DIR;
}

// Every <id>/<id>.sqlite under the databases directory, sorted.
export function listDatabaseIds(dir = databasesDir()): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, `${e.name}.sqlite`)))
    .map((e) => e.name)
    .sort();
}

export class UnknownDatabaseError extends Error {}

export function databasePath(dbId: string, dir = databasesDir()): string {
  // REVIEW: db_id comes from the HTTP request and becomes part of a file path. Without this
  // whitelist, db_id = "../../somewhere/secret" would let a caller open any SQLite file on disk.
  // Allowing only [a-z0-9_] makes traversal impossible by construction, no path tricks to audit.
  if (!/^[a-z0-9_]+$/.test(dbId)) throw new UnknownDatabaseError(`invalid db_id: ${dbId}`);
  const path = join(dir, dbId, `${dbId}.sqlite`);
  if (!existsSync(path)) throw new UnknownDatabaseError(`unknown db_id: ${dbId}`);
  return path;
}
