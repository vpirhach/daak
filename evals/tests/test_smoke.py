from daak_evals.scoring import Outcome
from daak_evals.smoke import pick, verdict


def run(results: dict[int, tuple[str, bool]]) -> dict[int, dict]:
    return {q: {"question_id": q, "db_id": db, "correct": ok} for q, (db, ok) in results.items()}


def test_pick_keeps_only_questions_correct_in_every_run():
    a = run({1: ("x", True), 2: ("x", True), 3: ("x", False), 4: ("y", True), 9: ("y", True)})
    b = run({1: ("x", True), 2: ("x", False), 3: ("x", True), 4: ("y", True)})
    assert pick([a, b], per_db=2) == [1, 4]  # 2 and 3 flipped; 9 is missing from b


def test_pick_spreads_across_each_database():
    a = run({q: ("x", True) for q in range(10)} | {q: ("y", True) for q in range(10, 13)})
    assert pick([a], per_db=2) == [0, 5, 10, 11]


def outcome(qid: int, ok: bool) -> Outcome:
    return Outcome(qid, "db", "simple", ok, "", "", None if ok else "sql: boom", 0, 0, 0.0, 0.0, "")


def test_verdict_allows_a_few_failures():
    ok, report = verdict([outcome(1, True), outcome(2, False)], max_failures=1)
    assert ok and "1/2 passed" in report and "FAIL q2 db  (sql: boom)" in report
    ok, report = verdict([outcome(1, False), outcome(2, False)], max_failures=1)
    assert not ok and "REGRESSION" in report
