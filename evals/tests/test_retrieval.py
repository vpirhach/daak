import json

from daak_evals.diff import split, trace
from daak_evals.retrieval import gold_needs, mentions, score
from daak_evals.run_agent import run_label, tool_stats
from daak_evals.scoring import Outcome

TABLES = {
    "frpm": ["CDSCode", "Free Meal Count (K-12)", "Enrollment (K-12)", "name"],
    "satscores": ["cds", "NumTstTakr"],
    "schools": ["CDSCode", "County"],
}
SQL = ("SELECT MAX(f.`Free Meal Count (K-12)` / f.`Enrollment (K-12)`) FROM frpm AS f "
       "JOIN satscores AS s ON s.cds = f.CDSCode WHERE s.NumTstTakr > 0")


def test_mentions_quoted_and_bare_names():
    assert mentions(SQL, "Free Meal Count (K-12)")  # backticks
    assert mentions('SELECT "County" FROM schools', "County")  # double quotes
    assert mentions(SQL, "cds")  # bare, after "s."
    assert not mentions(SQL, "County")
    assert not mentions("SELECT rename FROM t", "name")  # not part of a longer word
    assert not mentions(SQL, "Free Meal")  # a name with spaces must be quoted to count


def test_gold_needs_only_looks_inside_used_tables():
    tables, cols = gold_needs(SQL, TABLES)
    assert tables == {"frpm", "satscores"}
    assert cols == {("frpm", "Free Meal Count (K-12)"), ("frpm", "Enrollment (K-12)"),
                    ("frpm", "CDSCode"), ("satscores", "cds"), ("satscores", "NumTstTakr")}
    # schools.CDSCode has the same name but schools isn't used, so it isn't needed.


def test_score_all_or_partial():
    hits = [{"table": "frpm", "column": "CDSCode"}, {"table": "satscores", "column": "cds"}]
    r = score({"frpm", "satscores"}, {("frpm", "CDSCode"), ("satscores", "cds"), ("frpm", "name")}, hits)
    assert r.all_tables and not r.all_columns
    assert r.column_share == 2 / 3


def test_run_label_comes_from_agent_config():
    assert run_label({"toolset": "search", "k": 5}, "a/m") == "agent-search-k5-a/m"
    assert run_label({"ok": True}, "a/m") == "agent-explore-a/m"  # a step 2 agent


def outcome(qid: int, correct: bool, tools: list[str]) -> Outcome:
    steps = [{"turn": i + 1, "tool": t, "args": "{}", "result": ""} for i, t in enumerate(tools)]
    return Outcome(qid, "db", "simple", correct, "", "", None, 0, 0, 0.0, 0.0, json.dumps({"steps": steps}))


def test_tool_stats_counts_fallback_and_searches():
    stats = tool_stats([outcome(1, True, ["search_schema", "run_sql"]),
                        outcome(2, True, ["search_schema", "search_schema", "list_tables"])])
    assert "1/2 = 50.0%" in stats
    assert "1.5 search_schema" in stats


def test_diff_split_and_trace():
    a = {1: {"correct": True}, 2: {"correct": False}, 3: {"correct": True}, 9: {"correct": True}}
    b = {1: {"correct": False}, 2: {"correct": True}, 3: {"correct": True}}
    assert split(a, b) == ([2], [1])  # q9 is only in A: ignored
    lines = trace({"reply": outcome(1, True, ["search_schema"]).reply})
    assert lines == ["   1. search_schema {}"]
    assert trace({"reply": "not json"}) == ["(no trace)"]
