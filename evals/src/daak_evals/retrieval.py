"""Score the schema index on its own: does search find the columns the gold SQL uses?

No model is involved, only one query embedding per question, so a full run costs a fraction
of a cent. Start the agent in search mode first (cd agent && npm start), then:
  uv run daak-retrieval --k 5 10 20
"""

import argparse
import re
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import cache

from daak_evals.agent_client import AgentClient
from daak_evals.data import Question, database_path, load_questions


@cache
def schema(db_id: str) -> dict[str, list[str]]:
    """{table: [columns]} for one BIRD database."""
    conn = sqlite3.connect(f"file:{database_path(db_id)}?mode=ro", uri=True)
    try:
        tables = [r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")]
        return {t: [r[0] for r in conn.execute("SELECT name FROM pragma_table_info(?)", (t,))] for t in tables}
    finally:
        conn.close()


def mentions(sql: str, name: str) -> bool:
    """Is this identifier used in the SQL? Quoted (`x`, "x", [x]) or as a bare word."""
    # REVIEW: a regex, not a SQL parser. It can over-count (a column name that also appears in a
    # string literal, like WHERE status = 'name') and treats every same-named column in the gold
    # tables as needed. Good enough to compare k values against each other; not an exact measure.
    quoted = rf"[`\"\[]{re.escape(name)}[`\"\]]"
    if re.search(quoted, sql, re.IGNORECASE):
        return True
    # Bare form only for plain names; "T1.name" counts, "rename" doesn't.
    bare = rf"(?<!\w){re.escape(name)}(?!\w)"
    return bool(re.fullmatch(r"\w+", name)) and bool(re.search(bare, sql, re.IGNORECASE))


def gold_needs(sql: str, tables: dict[str, list[str]]) -> tuple[set[str], set[tuple[str, str]]]:
    """(tables, (table, column) pairs) the gold SQL uses. Columns only from the tables it uses."""
    used_tables = {t for t in tables if mentions(sql, t)}
    used_cols = {(t, c) for t in used_tables for c in tables[t] if mentions(sql, c)}
    return used_tables, used_cols


@dataclass
class Recall:
    all_tables: bool  # every gold table appears among the hits
    all_columns: bool  # every gold column appears among the hits
    column_share: float  # share of gold columns found


def score(needed_tables: set[str], needed_cols: set[tuple[str, str]], hits: list[dict]) -> Recall:
    found_tables = {h["table"] for h in hits}
    found_cols = {(h["table"], h["column"]) for h in hits}
    share = len(needed_cols & found_cols) / len(needed_cols) if needed_cols else 1.0
    return Recall(needed_tables <= found_tables, needed_cols <= found_cols, share)


def query_for(q: Question) -> str:
    # REVIEW: we search with the question plus its hint. The agent writes its own queries
    # (shorter, one per part of the question, and it may search several times), so this measures
    # what ONE search for the whole question finds: a floor on what the agent can find.
    return f"{q.question} {q.evidence}".strip()


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--k", type=int, nargs="+", default=[5, 10, 20])
    p.add_argument("--url", default="http://localhost:3000", help="agent service base URL")
    p.add_argument("--limit", type=int)
    args = p.parse_args()

    client = AgentClient(args.url, model="")
    questions = load_questions()[: args.limit]
    k_max = max(args.k)
    # One search at the largest k; the top-k for smaller k is a prefix of it (results are sorted).
    with ThreadPoolExecutor(8) as pool:
        all_hits = list(pool.map(lambda q: client.search(q.db_id, query_for(q), k_max), questions))

    needs = [gold_needs(q.gold_sql, schema(q.db_id)) for q in questions]
    n = len(questions)
    print(f"Retrieval on {n} questions (query = question + hint), embedding {client.config().get('embedding_model')}")
    print(f"Gold SQL uses {sum(len(t) for t, _ in needs) / n:.1f} tables and "
          f"{sum(len(c) for _, c in needs) / n:.1f} columns on average\n")
    print(f"{'k':>4}  {'all tables found':>17}  {'all columns found':>18}  {'columns found':>14}")
    for k in sorted(args.k):
        rs = [score(t, c, hits[:k]) for (t, c), hits in zip(needs, all_hits)]
        print(f"{k:>4}  {sum(r.all_tables for r in rs) / n:>17.1%}  {sum(r.all_columns for r in rs) / n:>18.1%}"
              f"  {sum(r.column_share for r in rs) / n:>14.1%}")


if __name__ == "__main__":
    main()
