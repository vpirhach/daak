"""The one-prompt baseline: build the prompt, and pull the SQL out of the model's reply."""

import re

from daak_evals.data import Question

# Adapted from BIRD's official baseline template (birdsql/bird_mini_dev,
# baseline_inference/prompt_template.txt) so our baseline is comparable with theirs.
TEMPLATE = """\
Task Overview:
You are a data science expert. Below, you are provided with a database schema and a natural language question. Your task is to understand the schema and generate a valid SQL query to answer the question.

Database Engine:
SQLite

Database Schema:
{schema}

This schema describes the database's structure, including tables, columns, primary keys, foreign keys, and any relevant relationships or constraints.

Question:
{question_block}

Instructions:
- Make sure you only output the information that is asked in the question. If the question asks for a specific column, make sure to only include that column in the SELECT clause, nothing more.
- The generated query should return all of the information asked in the question without any missing or extra information.
- Before generating the final SQL query, please think through the steps of how to write the query.

Output Format:
In your answer, please enclose the generated SQL query in a code block:
```sql
-- Your SQL query
```

Take a deep breath and think step by step to find the correct SQL query."""


def build_prompt(q: Question, schema: str) -> str:
    # REVIEW: "evidence" is BIRD's hint about domain knowledge, e.g. "SAT excellence rate is
    # the share of test takers scoring at least 1500". Without it, many questions can't be
    # answered from the schema alone. Real users won't give you hints like this; keep that
    # in mind when you read the accuracy numbers.
    question_block = f"{q.question}\nHint: {q.evidence}" if q.evidence else q.question
    return TEMPLATE.format(schema=schema, question_block=question_block)


_THINK = re.compile(r"<think>.*?</think>", re.DOTALL)
_SQL_BLOCK = re.compile(r"```(?:sql|sqlite)?\s*\n(.*?)```", re.DOTALL | re.IGNORECASE)


def extract_sql(reply: str) -> str:
    # REVIEW: the prompt asks the model to reason first, so the reply is prose plus SQL.
    # We take the LAST code block, because models often draft a query, critique it, then write
    # the final one. Reasoning models (e.g. qwen3.x) may also wrap their thinking in <think>
    # tags, which we drop. If extraction picks the wrong block, the question scores 0 even
    # when the model's real answer was right. Check a few raw replies in the results JSONL.
    text = _THINK.sub("", reply)
    blocks = _SQL_BLOCK.findall(text)
    sql = blocks[-1] if blocks else text
    return sql.strip().rstrip(";").strip()
