// Runs ONE query in its own process, then exits. Started by run-sql.ts.
//
// Plain JS on purpose: it must start fast (~30 ms) and needs no TypeScript loader, because
// every run_sql tool call starts a fresh copy of this process.
import { DatabaseSync } from "node:sqlite";

process.once("message", ({ dbPath, sql, rowLimit }) => {
  let reply;
  try {
    // REVIEW: readOnly is enforced by SQLite itself, like `mode=ro` in the Python runner.
    // INSERT/UPDATE/DROP fail with "attempt to write a readonly database" no matter how the
    // SQL is written. We never try to detect writes by reading the SQL text.
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const stmt = db.prepare(sql);
    // Arrays, not objects: with objects, `SELECT a.id, b.id` collapses into one "id" key.
    stmt.setReturnArrays(true);
    const columns = stmt.columns().map((c) => c.name);

    // REVIEW: iterate() pulls rows one at a time, so a query matching millions of rows stops
    // after rowLimit + 1 instead of loading everything into memory. The extra row tells us
    // whether there was more.
    const rows = [];
    let truncated = false;
    for (const row of stmt.iterate()) {
      if (rows.length === rowLimit) {
        truncated = true;
        break;
      }
      rows.push(row);
    }
    reply = { columns, rows, truncated };
  } catch (e) {
    reply = { error: e.message };
  }
  // Exit only after the reply has been handed to the IPC channel.
  process.send(reply, () => process.exit(0));
});
