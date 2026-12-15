"""Scoring shared by every runner: check one prediction, run all questions, summarize.

The baseline and the agent go through the same code here, so their numbers are comparable.
"""

import json
import time
from collections import Counter, defaultdict
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from datetime import datetime

from daak_evals.compare import results_match
from daak_evals.data import REPO_ROOT, Question, database_path
from daak_evals.sql_runner import run_sql

RESULTS_DIR = REPO_ROOT / "evals" / "results"


@dataclass
class Outcome:
    question_id: int
    db_id: str
    difficulty: str
    correct: bool
    pred_sql: str
    gold_sql: str
    error: str | None  # model call failure or SQL error, if any
    prompt_tokens: int
    completion_tokens: int
    cost_usd: float
    latency_s: float
    reply: str  # the raw model reply (baseline) or agent response JSON, for debugging
    turns: int = 1  # model calls for this question; always 1 for the baseline
    stop_reason: str = ""  # agent only: answered | no_tool_call | max_turns | error


def check_sql(q: Question, pred_sql: str) -> tuple[bool, str | None]:
    """Run predicted and gold SQL, compare rows. Returns (correct, error)."""
    db = database_path(q.db_id)
    pred = run_sql(db, pred_sql)
    gold = run_sql(db, q.gold_sql)
    # REVIEW: a prediction that errors or times out scores 0, same as the official script.
    # If the GOLD query fails it's a dataset problem; we flag it rather than blame the model.
    if gold.error:
        return False, f"gold: {gold.error}"
    if pred.error:
        return False, f"sql: {pred.error}"
    return results_match(pred.rows, gold.rows), None


def summarize(outcomes: list[Outcome], wall_s: float) -> str:
    n = len(outcomes)
    correct = sum(o.correct for o in outcomes)
    cost = sum(o.cost_usd for o in outcomes)
    by_diff = defaultdict(lambda: [0, 0])
    for o in outcomes:
        by_diff[o.difficulty][0] += o.correct
        by_diff[o.difficulty][1] += 1
    errors = sum(1 for o in outcomes if o.error)

    lines = [
        f"Accuracy:        {correct}/{n} = {correct / n:.1%}",
        *(f"  {d:12s}   {c}/{t} = {c / t:.1%}" for d, (c, t) in sorted(by_diff.items())),
        f"Errors:          {errors} (SQL errors, timeouts, failed calls)",
        f"Avg latency:     {sum(o.latency_s for o in outcomes) / n:.1f}s per question",
        f"Avg tokens:      {sum(o.prompt_tokens for o in outcomes) / n:.0f} in, "
        f"{sum(o.completion_tokens for o in outcomes) / n:.0f} out",
        f"Total cost:      ${cost:.4f}",
        # REVIEW: "cost per correct answer" is the headline metric of the results table. A cheap
        # model that is often wrong can cost MORE per correct answer than a pricier accurate one.
        f"Cost / correct:  ${cost / correct:.5f}" if correct else "Cost / correct:  n/a (0 correct)",
        f"Wall time:       {wall_s:.0f}s",
    ]
    if any(o.stop_reason for o in outcomes):
        reasons = Counter(o.stop_reason for o in outcomes)
        lines.insert(-1, f"Avg turns:       {sum(o.turns for o in outcomes) / n:.1f}")
        lines.insert(-1, "Stop reasons:    " + ", ".join(f"{r} {c}" for r, c in reasons.most_common()))
    return "\n".join(lines)


def run_all(label: str, questions: list[Question], score_one: Callable[[Question], Outcome],
            workers: int) -> list[Outcome]:
    """Score every question in parallel, stream results to a JSONL file, print a summary."""
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out_path = RESULTS_DIR / f"{stamp}-{label.replace('/', '_').replace(':', '_')}.jsonl"

    print(f"Scoring {len(questions)} questions with {label} ({workers} workers)")
    start = time.monotonic()
    outcomes = []
    with ThreadPoolExecutor(workers) as pool, out_path.open("w") as out:
        for i, o in enumerate(pool.map(score_one, questions), 1):
            outcomes.append(o)
            out.write(json.dumps(asdict(o)) + "\n")
            out.flush()  # partial results survive a Ctrl-C
            mark = "✓" if o.correct else "✗"
            print(f"[{i}/{len(questions)}] {mark} q{o.question_id} {o.db_id} {o.latency_s:.1f}s"
                  + (f"  ({o.error[:80]})" if o.error else ""), flush=True)

    print("\n" + summarize(outcomes, time.monotonic() - start))
    print(f"\nPer-question details: {out_path}")
    return outcomes
