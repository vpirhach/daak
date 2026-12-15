import { afterAll, describe, expect, it } from "vitest";
import { makeDoc } from "../src/schema-index/documents.ts";
import { SchemaStore } from "../src/schema-index/store.ts";

// Needs a real Postgres with pgvector, so it only runs when you point it at one:
//   DATABASE_URL=postgres://... npm test
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("SchemaStore (Postgres)", () => {
  const store = url ? SchemaStore.connect(url) : undefined!;
  const model = `test-${process.pid}`; // own rows, so a real index in the same table is untouched
  afterAll(async () => {
    await store.replaceDb(model, "toy", [], []);
    await store.close();
  });

  it("returns the nearest columns of one database, by cosine distance", async () => {
    await store.ensureSchema();
    const docs = ["a", "b", "c"].map((c) => makeDoc("toy", "t", c, "TEXT"));
    await store.replaceDb(model, "toy", docs, [[1, 0], [0, 1], [0.9, 0.1]]);
    await store.replaceDb(model, "other", [makeDoc("other", "t", "z", "TEXT")], [[1, 0]]);

    const hits = await store.search(model, "toy", [1, 0], 2);
    expect(hits.map((h) => h.column)).toEqual(["a", "c"]);
    expect(hits[0]!.distance).toBeCloseTo(0);
    await store.replaceDb(model, "other", [], []);
  });

  it("replaces a database's rows instead of adding to them", async () => {
    await store.replaceDb(model, "toy", [makeDoc("toy", "t", "only", "TEXT")], [[1, 1]]);
    expect((await store.search(model, "toy", [1, 1], 10)).map((h) => h.column)).toEqual(["only"]);
  });
});
