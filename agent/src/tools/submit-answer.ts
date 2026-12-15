import { runSql } from "../db/run-sql.ts";
import { stringArg, type Tool } from "./types.ts";

export const submitAnswer: Tool = {
  name: "submit_answer",
  description:
    "Finish: submit the final SQL query and a short answer in plain words. The SQL must return " +
    "exactly the columns the question asks for, nothing more. Call this once, at the end.",
  parameters: {
    type: "object",
    properties: {
      sql: { type: "string", description: "The final SQLite query" },
      answer: { type: "string", description: "One or two sentences answering the question, with the numbers" },
    },
    required: ["sql", "answer"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const sql = stringArg(args, "sql").trim().replace(/;\s*$/, "");
    const answer = stringArg(args, "answer");
    // REVIEW: the final SQL is run once more before we accept it. If it fails, the run does NOT
    // end: the model gets the error and another chance. Without this check, a typo in the
    // final query would be scored as a wrong answer even though the model could have fixed it.
    const r = await runSql(ctx.dbPath, sql, { rowLimit: 1 });
    if (r.error) {
      return { content: `Not submitted: this SQL fails with "${r.error}". Fix it and call submit_answer again.` };
    }
    return { content: "Submitted.", final: { sql, answer } };
  },
};
