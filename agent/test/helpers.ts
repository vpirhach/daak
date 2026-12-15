import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { LlmClient } from "../src/llm/client.ts";
import type { AssistantMessage, ChatMessage, ChatResponse, ToolCall } from "../src/llm/types.ts";

// A tiny BIRD-shaped database: <dir>/toy/toy.sqlite, with a spaced column name and a foreign key.
export function makeToyDb(): { dir: string; dbPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "daak-agent-"));
  mkdirSync(join(dir, "toy"));
  const dbPath = join(dir, "toy", "toy.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE schools (id INTEGER PRIMARY KEY, name TEXT NOT NULL, "Academic Year" TEXT);
    CREATE TABLE scores (school_id INTEGER REFERENCES schools(id), score INTEGER);
  `);
  const insert = db.prepare(`INSERT INTO schools VALUES (?, ?, '2014-2015')`);
  for (let i = 1; i <= 60; i++) insert.run(i, `School ${i}`);
  db.exec("INSERT INTO scores VALUES (1, 1500), (2, 1200)");
  db.close();
  return { dir, dbPath };
}

let nextId = 0;
export function call(name: string, args: object | string): ToolCall {
  return {
    id: `call_${++nextId}`,
    type: "function",
    function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) },
  };
}

export function toolTurn(...calls: ToolCall[]): AssistantMessage {
  return { role: "assistant", content: null, tool_calls: calls };
}

// Plays back scripted replies in order, and records what the loop sent each time.
export class FakeLlm implements LlmClient {
  sent: ChatMessage[][] = [];
  constructor(private replies: (AssistantMessage | Error)[]) {}

  async chat(_model: string, messages: ChatMessage[]): Promise<ChatResponse> {
    this.sent.push(structuredClone(messages)); // snapshot: the loop keeps appending to the array
    const next = this.replies.shift();
    if (!next) throw new Error("FakeLlm ran out of scripted replies");
    if (next instanceof Error) throw next;
    return { message: next, usage: { promptTokens: 100, completionTokens: 10, costUsd: 0.001 } };
  }
}
