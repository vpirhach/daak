import { describe, expect, it } from "vitest";
import { describeTable } from "../src/tools/describe-table.ts";
import { listTables } from "../src/tools/list-tables.ts";
import { runSqlTool } from "../src/tools/run-sql.ts";
import { sampleRows } from "../src/tools/sample-rows.ts";
import { submitAnswer } from "../src/tools/submit-answer.ts";
import { ToolArgError } from "../src/tools/types.ts";
import { makeToyDb } from "./helpers.ts";

const ctx = { dbId: "toy", dbPath: makeToyDb().dbPath };

describe("tools", () => {
  it("list_tables lists user tables", async () => {
    expect((await listTables.execute({}, ctx)).content).toBe("schools\nscores");
  });

  it("describe_table shows columns, keys and quotes spaced names", async () => {
    const { content } = await describeTable.execute({ table: "scores" }, ctx);
    expect(content).toContain('"school_id" INTEGER');
    expect(content).toContain("school_id -> schools.id");
    const schools = (await describeTable.execute({ table: "schools" }, ctx)).content;
    expect(schools).toContain('"id" INTEGER PRIMARY KEY');
    expect(schools).toContain('"Academic Year" TEXT');
  });

  it("describe_table handles unknown tables", async () => {
    expect((await describeTable.execute({ table: "nope" }, ctx)).content).toMatch(/No table named nope/);
  });

  it("run_sql formats rows and reports success", async () => {
    const r = await runSqlTool.execute({ sql: "SELECT id, name FROM schools WHERE id <= 2" }, ctx);
    expect(r.content).toBe("id | name\n1 | School 1\n2 | School 2\n(2 rows)");
    expect(r.ranSql).toEqual({ sql: "SELECT id, name FROM schools WHERE id <= 2", ok: true });
  });

  it("run_sql marks truncated results", async () => {
    const r = await runSqlTool.execute({ sql: "SELECT id FROM schools" }, ctx);
    expect(r.content).toMatch(/first 50 rows shown; the query returns more/);
  });

  it("run_sql returns errors to the model", async () => {
    const r = await runSqlTool.execute({ sql: "SELECT nope FROM schools" }, ctx);
    expect(r.content).toMatch(/^SQL error: no such column/);
    expect(r.ranSql?.ok).toBe(false);
  });

  it("sample_rows returns three rows, even for hostile names", async () => {
    expect((await sampleRows.execute({ table: "schools" }, ctx)).content).toMatch(/\(3 rows\)$/);
    const hostile = await sampleRows.execute({ table: 'schools"; DROP TABLE schools; --' }, ctx);
    expect(hostile.content).toMatch(/no such table/);
  });

  it("submit_answer accepts working SQL and strips the trailing semicolon", async () => {
    const r = await submitAnswer.execute({ sql: "SELECT COUNT(*) FROM schools;", answer: "60" }, ctx);
    expect(r.final).toEqual({ sql: "SELECT COUNT(*) FROM schools", answer: "60" });
  });

  it("submit_answer refuses SQL that fails", async () => {
    const r = await submitAnswer.execute({ sql: "SELECT nope FROM schools", answer: "?" }, ctx);
    expect(r.final).toBeUndefined();
    expect(r.content).toMatch(/Not submitted/);
  });

  it("validates arguments", async () => {
    await expect(runSqlTool.execute({}, ctx)).rejects.toThrow(ToolArgError);
  });
});
