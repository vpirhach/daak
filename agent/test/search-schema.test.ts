import { describe, expect, it } from "vitest";
import type { SchemaSearcher } from "../src/schema-index/search.ts";
import type { SearchHit } from "../src/schema-index/store.ts";
import { buildServer } from "../src/server.ts";
import { formatHits, groupByTable, searchSchemaTool } from "../src/tools/search-schema.ts";
import { makeToyDb } from "./helpers.ts";

const hit = (table: string, column: string, distance: number, extra: Partial<SearchHit> = {}): SearchHit => ({
  table,
  column,
  type: "TEXT",
  description: "",
  values: "",
  distance,
  ...extra,
});

class FakeSearcher implements SchemaSearcher {
  readonly model = "fake-embed";
  calls: { dbId: string; query: string; k: number }[] = [];
  constructor(private hits: SearchHit[]) {}
  async search(dbId: string, query: string, k: number) {
    this.calls.push({ dbId, query, k });
    return this.hits.slice(0, k);
  }
}

const toy = makeToyDb();
const ctx = { dbId: "toy", dbPath: toy.dbPath };

describe("search_schema tool", () => {
  it("groups by table in order of the best match", () => {
    const groups = groupByTable([hit("scores", "score", 0.1), hit("schools", "name", 0.2), hit("scores", "school_id", 0.3)]);
    expect(groups.map(([t, cols]) => [t, cols.map((c) => c.column)])).toEqual([
      ["scores", ["score", "school_id"]],
      ["schools", ["name"]],
    ]);
  });

  it("shows descriptions, quotes odd names and cuts long text", () => {
    const text = formatHits(
      "year",
      [hit("schools", "Academic Year", 0.1, { description: "Year of study", values: "y".repeat(300) })],
      [],
    );
    expect(text).toContain('  "Academic Year" TEXT -- Year of study [values: ' + "y".repeat(200) + "…]");
    expect(text).toContain("Missing something?");
    expect(text).not.toContain("Foreign keys");
  });

  it("searches with the server's k and adds the foreign keys of the tables found", async () => {
    const searcher = new FakeSearcher([hit("scores", "score", 0.1), hit("schools", "name", 0.2), hit("schools", "id", 0.3)]);
    const r = await searchSchemaTool(searcher, 2).execute({ query: "sat score" }, ctx);

    expect(searcher.calls).toEqual([{ dbId: "toy", query: "sat score", k: 2 }]);
    expect(r.content).toContain('Table "scores"');
    expect(r.content).not.toContain('  "id" TEXT'); // third hit is beyond k: not shown as a hit
    expect(r.content).toContain("Foreign keys of these tables:\n  scores.school_id -> schools.id");
    // The rest of each retrieved table is listed by name, so filter columns aren't invisible.
    expect(r.content).toContain('Table "scores"\n  "score" TEXT\n  Other columns: "school_id"');
    expect(r.content).toContain('  Other columns: "id", "Academic Year"');
  });

  it("points to list_tables when the index is empty", async () => {
    const r = await searchSchemaTool(new FakeSearcher([]), 5).execute({ query: "x" }, ctx);
    expect(r.content).toMatch(/list_tables/);
  });
});

describe("POST /search_schema and /healthz", () => {
  process.env.BIRD_DATABASES_DIR = toy.dir; // so "toy" is a known db_id
  const runner = { run: async () => Promise.reject(new Error("not used")) };
  const searcher = new FakeSearcher([hit("schools", "name", 0.25)]);
  const app = buildServer(runner, "m", {}, { config: { toolset: "search", k: 7 }, searcher, defaultK: 7 });

  it("returns hits using the default k", async () => {
    const res = await app.inject({ method: "POST", url: "/search_schema", payload: { db_id: "toy", query: "name" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().hits[0]).toMatchObject({ table: "schools", column: "name", distance: 0.25 });
    expect(searcher.calls.at(-1)?.k).toBe(7);
  });

  it("rejects unknown databases and bad k", async () => {
    const bad = await app.inject({ method: "POST", url: "/search_schema", payload: { db_id: "nope", query: "x" } });
    expect(bad.statusCode).toBe(400);
    const badK = await app.inject({ method: "POST", url: "/search_schema", payload: { db_id: "toy", query: "x", k: 0 } });
    expect(badK.statusCode).toBe(400);
  });

  it("reports the config on /healthz", async () => {
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.json()).toEqual({ ok: true, model: "m", toolset: "search", k: 7 });
  });
});
