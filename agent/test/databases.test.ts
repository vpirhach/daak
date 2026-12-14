import { describe, expect, it } from "vitest";
import { databasePath, UnknownDatabaseError } from "../src/db/databases.ts";
import { makeToyDb } from "./helpers.ts";

const { dir, dbPath } = makeToyDb();

describe("databasePath", () => {
  it("finds a database by id", () => {
    expect(databasePath("toy", dir)).toBe(dbPath);
  });

  it.each(["../toy", "toy/../toy", "/etc/passwd", "TOY", ""])("rejects %j", (id) => {
    expect(() => databasePath(id, dir)).toThrow(UnknownDatabaseError);
  });

  it("rejects ids that don't exist", () => {
    expect(() => databasePath("missing", dir)).toThrow(/unknown db_id/);
  });
});
