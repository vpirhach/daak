import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAiCompatibleEmbeddings } from "../src/llm/embeddings.ts";
import { buildDocs, decodeCsv, makeDoc } from "../src/schema-index/documents.ts";
import { makeToyDb } from "./helpers.ts";

const HEADER = "original_column_name,column_name,column_description,data_format,value_description\n";

// The toy db plus a BIRD-style database_description folder next to it.
function toyWithDescriptions() {
  const toy = makeToyDb();
  const dir = join(toy.dir, "toy", "database_description");
  mkdirSync(dir);
  // UTF-8 with a byte-order mark, a quoted multi-line value note, and a stray row for a column
  // that doesn't exist.
  writeFileSync(
    join(dir, "schools.csv"),
    "﻿" +
      HEADER +
      'id,,School id,integer,\n' +
      ' NAME ,school name,The official name,text,"Names are\nunique"\n' +
      "ghost,,Not a real column,text,\n",
  );
  // Windows-1252: 0xE9 is "é" there, but not valid UTF-8 on its own.
  writeFileSync(
    join(dir, "scores.csv"),
    Buffer.concat([Buffer.from(HEADER + "score,,SAT score (caf"), Buffer.from([0xe9]), Buffer.from("),integer,\n")]),
  );
  return toy;
}

describe("documents", () => {
  it("decodes UTF-8 with a BOM and falls back to Windows-1252", () => {
    expect(decodeCsv(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe("a");
    expect(decodeCsv(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe("café");
  });

  it("builds one doc per real column, matched to its CSV row", () => {
    const { docs, skipped } = buildDocs("toy", toyWithDescriptions().dbPath);

    expect(docs.map((d) => `${d.table}.${d.column}`)).toEqual([
      "schools.id",
      "schools.name",
      "schools.Academic Year",
      "scores.school_id",
      "scores.score",
    ]);
    expect(skipped).toEqual(["schools.ghost"]);

    // " NAME " in the CSV matches the real column "name"; SQLite's spelling wins.
    const name = docs.find((d) => d.column === "name")!;
    expect(name.description).toBe("The official name");
    expect(name.values).toBe("Names are unique"); // newline inside quotes, collapsed
    expect(name.content).toBe(
      "Table: schools\nColumn: name (TEXT)\nName: school name\nDescription: The official name\nValues: Names are unique",
    );

    expect(docs.find((d) => d.column === "score")!.description).toBe("SAT score (café)");
    // A column with no CSV row still gets a doc, from its name and type alone.
    expect(docs.find((d) => d.column === "Academic Year")!.content).toBe("Table: schools\nColumn: Academic Year (TEXT)");
  });

  it("falls back to the expanded name and cuts long value notes", () => {
    const d = makeDoc("db", "t", "FRPM", "REAL", {
      column_name: "free meal count",
      column_description: "",
      value_description: "x".repeat(1000),
    });
    expect(d.description).toBe("free meal count");
    expect(d.values).toHaveLength(301); // 300 + "…"
    expect(d.content).not.toContain("Description:"); // same as the name: not repeated
  });
});

describe("OpenAiCompatibleEmbeddings", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("batches, keeps input order by index, and sums usage", async () => {
    const bodies: { input: string[] }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { input: string[] };
      bodies.push(body);
      // Answer out of order on purpose: the client must sort by index.
      const data = body.input.map((t, index) => ({ index, embedding: [t.length] })).reverse();
      return Response.json({ data, usage: { prompt_tokens: body.input.length, cost: 0.5 } });
    });

    const r = await new OpenAiCompatibleEmbeddings("http://x", "key", "m", 2).embed(["a", "bb", "ccc"]);

    expect(bodies.map((b) => b.input)).toEqual([["a", "bb"], ["ccc"]]);
    expect(r.vectors).toEqual([[1], [2], [3]]);
    expect(r).toMatchObject({ tokens: 3, costUsd: 1 });
  });

  it("fails loudly when the count of embeddings is wrong", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ data: [] }));
    await expect(new OpenAiCompatibleEmbeddings("http://x", "key", "m").embed(["a"])).rejects.toThrow(/expected 1/);
  });
});
