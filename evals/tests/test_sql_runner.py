import sqlite3

import pytest

from daak_evals.sql_runner import run_sql


@pytest.fixture
def db(tmp_path):
    path = tmp_path / "test.sqlite"
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE t (id INTEGER, name TEXT)")
    conn.executemany("INSERT INTO t VALUES (?, ?)", [(1, "a"), (2, "b")])
    conn.commit()
    conn.close()
    return path


def test_select_returns_rows(db):
    r = run_sql(db, "SELECT id, name FROM t ORDER BY id")
    assert r.error is None
    assert r.rows == [(1, "a"), (2, "b")]


def test_writes_are_refused(db):
    r = run_sql(db, "INSERT INTO t VALUES (3, 'c')")
    assert r.rows is None
    assert "readonly" in r.error
    assert run_sql(db, "SELECT COUNT(*) FROM t").rows == [(2,)]


def test_drop_is_refused(db):
    r = run_sql(db, "DROP TABLE t")
    assert "readonly" in r.error


def test_syntax_error_is_returned_not_raised(db):
    r = run_sql(db, "SELEC id FROM t")
    assert r.rows is None
    assert "syntax error" in r.error


def test_slow_query_times_out(db):
    # An infinite recursive CTE: never finishes on its own.
    sql = "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT COUNT(*) FROM c"
    r = run_sql(db, sql, timeout_s=0.5)
    assert r.error.startswith("timeout")
    assert r.duration_s < 5
