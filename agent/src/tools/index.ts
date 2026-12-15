import { describeTable } from "./describe-table.ts";
import { listTables } from "./list-tables.ts";
import { runSqlTool } from "./run-sql.ts";
import { sampleRows } from "./sample-rows.ts";
import { submitAnswer } from "./submit-answer.ts";
import type { Tool } from "./types.ts";

export const defaultTools: Tool[] = [listTables, describeTable, sampleRows, runSqlTool, submitAnswer];
