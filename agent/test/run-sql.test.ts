import { describe, expect, it } from "vitest";
import { runSql } from "../src/db/run-sql.ts";
import { makeToyDb } from "./helpers.ts";

const { dbPath } = makeToyDb();

describe("runSql", () => {
  it("returns columns and rows", async () => {
    const r = await runSql(dbPath, "SELECT id, name FROM schools WHERE id = 1");
    expect(r).toMatchObject({ columns: ["id", "name"], rows: [[1, "School 1"]], truncated: false, error: null });
  });

  it("keeps duplicate column names apart", async () => {
    const r = await runSql(dbPath, "SELECT s.id, c.school_id AS id FROM schools s JOIN scores c ON c.school_id = s.id");
    expect(r.columns).toEqual(["id", "id"]);
    expect(r.rows[0]).toHaveLength(2);
  });

  it("rejects writes because the database is opened read-only", async () => {
    for (const sql of ["DELETE FROM schools", "DROP TABLE schools", "INSERT INTO scores VALUES (3, 1)"]) {
      const r = await runSql(dbPath, sql);
      expect(r.error).toMatch(/readonly/);
    }
    expect((await runSql(dbPath, "SELECT COUNT(*) FROM schools")).rows).toEqual([[60]]);
  });

  it("stops at the row limit and says so", async () => {
    const r = await runSql(dbPath, "SELECT id FROM schools", { rowLimit: 50 });
    expect(r.rows).toHaveLength(50);
    expect(r.truncated).toBe(true);
  });

  it("returns SQL errors as data", async () => {
    const r = await runSql(dbPath, "SELECT nope FROM schools");
    expect(r.error).toMatch(/no such column: nope/);
  });

  it("kills a runaway query at the timeout", async () => {
    const forever = "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT COUNT(*) FROM c";
    const r = await runSql(dbPath, forever, { timeoutMs: 300 });
    expect(r.error).toBe("timeout after 0s");
    expect(r.durationMs).toBeLessThan(2000);
  });
});
