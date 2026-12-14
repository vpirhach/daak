"""Run model-written SQL against a BIRD SQLite database, safely."""

import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path

DEFAULT_TIMEOUT_S = 30.0  # same as the official BIRD evaluation


@dataclass
class SqlResult:
    rows: list[tuple] | None  # None when the query failed
    error: str | None
    duration_s: float


def run_sql(db_path: Path, sql: str, timeout_s: float = DEFAULT_TIMEOUT_S) -> SqlResult:
    # REVIEW: read-only is enforced by SQLite itself, not by inspecting the SQL text.
    # `mode=ro` opens the file read-only, so INSERT/UPDATE/DROP fail with
    # "attempt to write a readonly database". Filtering SQL strings for "DELETE" etc. is
    # easy to bypass; letting the database refuse is the reliable approach. The same idea
    # comes back in step 2's run_sql tool.
    uri = f"file:{db_path}?mode=ro"
    start = time.monotonic()
    conn = sqlite3.connect(uri, uri=True)
    try:
        deadline = start + timeout_s

        # REVIEW: this is how the timeout works. SQLite calls this handler every N virtual
        # machine instructions (here 10_000); returning a truthy value aborts the query with
        # "interrupted". It stops a runaway query cleanly inside SQLite, with no threads to
        # kill. The trade-off: time spent *outside* the VM loop (e.g. one huge sort step)
        # is only checked between instructions, so the cutoff is approximate.
        conn.set_progress_handler(lambda: time.monotonic() > deadline, 10_000)

        # Some BIRD columns hold bytes that aren't valid UTF-8; don't crash on them.
        conn.text_factory = lambda b: b.decode("utf-8", errors="replace")

        rows = conn.execute(sql).fetchall()
        return SqlResult(rows=rows, error=None, duration_s=time.monotonic() - start)
    except sqlite3.Error as e:
        msg = str(e)
        if msg == "interrupted":
            msg = f"timeout after {timeout_s:.0f}s"
        return SqlResult(rows=None, error=msg, duration_s=time.monotonic() - start)
    finally:
        conn.close()
