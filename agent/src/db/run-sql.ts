import { fork } from "node:child_process";

const CHILD = new URL("./sql-child.mjs", import.meta.url);

export interface SqlResult {
  columns: string[];
  rows: unknown[][];
  truncated: boolean; // true when the query had more than rowLimit rows
  error: string | null;
  durationMs: number;
}

export interface RunSqlOptions {
  timeoutMs?: number;
  rowLimit?: number;
}

export function runSql(
  dbPath: string,
  sql: string,
  { timeoutMs = 30_000, rowLimit = 50 }: RunSqlOptions = {},
): Promise<SqlResult> {
  const start = Date.now();
  const fail = (error: string): SqlResult => ({
    columns: [],
    rows: [],
    truncated: false,
    error,
    durationMs: Date.now() - start,
  });

  return new Promise((resolve) => {
    // "advanced" serialization (structured clone) carries BigInt and Uint8Array blobs over
    // IPC; the default JSON mode would throw on them.
    const child = fork(CHILD, [], {
      serialization: "advanced",
      execArgv: ["--no-warnings"],
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let stderr = "";
    child.stderr?.on("data", (d) => (stderr += d));

    let settled = false;
    const finish = (result: SqlResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    // REVIEW: the timeout kills the whole process. node:sqlite is synchronous and has no way to
    // interrupt a running query, and a worker thread can't be stopped while it is inside
    // SQLite's C code (we tested it: terminate() hung). The OS can always kill a process, so
    // SIGKILL is the one cutoff that is guaranteed to work. The cost is ~30 ms startup per query.
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(fail(`timeout after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.once("message", (msg: { columns?: string[]; rows?: unknown[][]; truncated?: boolean; error?: string }) => {
      if (msg.error !== undefined) return finish(fail(msg.error));
      finish({
        columns: msg.columns ?? [],
        rows: msg.rows ?? [],
        truncated: msg.truncated ?? false,
        error: null,
        durationMs: Date.now() - start,
      });
    });
    child.once("error", (e) => finish(fail(`query process failed: ${e.message}`)));
    // Closing without a reply = the child crashed (e.g. out of memory). Report it, don't hang.
    // "close" rather than "exit": it fires only after the IPC channel has delivered every message.
    child.once("close", (code, signal) =>
      finish(fail(`query process exited (${signal ?? code}) ${stderr.trim().slice(0, 300)}`.trim())),
    );

    child.send({ dbPath, sql, rowLimit });
  });
}
