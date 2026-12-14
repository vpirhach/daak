"""Turn a SQLite database into schema text for the prompt."""

import sqlite3
from functools import cache
from pathlib import Path

SAMPLE_ROWS = 3
MAX_VALUE_CHARS = 60


@cache  # each of the 11 databases is described once per run, not once per question
def schema_text(db_path: Path, sample_rows: int = SAMPLE_ROWS) -> str:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.text_factory = lambda b: b.decode("utf-8", errors="replace")
    try:
        tables = conn.execute(
            "SELECT name, sql FROM sqlite_master "
            "WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ).fetchall()
        parts = []
        for name, create_sql in tables:
            parts.append(create_sql.strip() + ";")
            if sample_rows:
                parts.append(_sample_block(conn, name, sample_rows))
        return "\n\n".join(parts)
    finally:
        conn.close()


def _sample_block(conn: sqlite3.Connection, table: str, n: int) -> str:
    cur = conn.execute(f'SELECT * FROM "{table}" LIMIT {n}')
    cols = [d[0] for d in cur.description]
    lines = [f"/* {n} example rows from {table}:", " | ".join(cols)]
    for row in cur.fetchall():
        lines.append(" | ".join(_short(v) for v in row))
    lines.append("*/")
    return "\n".join(lines)


def _short(value) -> str:
    # REVIEW: long text values (e.g. forum posts in codebase_community) are cut short.
    # Sample rows show the model what values LOOK like (is gender 'M' or 'Male'? are dates
    # '2020-01-31' or '31/01/2020'?), which fixes many WHERE-clause mistakes. But every
    # sample costs tokens on every question. This is the token-vs-accuracy trade-off
    # that step 3 (schema search / RAG) attacks.
    s = "NULL" if value is None else str(value)
    return s if len(s) <= MAX_VALUE_CHARS else s[: MAX_VALUE_CHARS - 3] + "..."
