"""Score the one-prompt baseline on BIRD Mini-Dev.

Usage:
  uv run daak-baseline --backend ollama --model qwen2.5:7b --limit 20
  uv run daak-baseline --backend openrouter --model anthropic/claude-haiku-5.5
"""

import argparse
import json
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from datetime import datetime

from daak_evals.compare import results_match
from daak_evals.data import REPO_ROOT, Question, database_path, load_questions
from daak_evals.llm import LlmClient
from daak_evals.prompt import build_prompt, extract_sql
from daak_evals.schema import schema_text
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
    reply: str  # the raw model reply, kept so you can check SQL extraction


def score_one(client: LlmClient, q: Question) -> Outcome:
    db = database_path(q.db_id)
    prompt = build_prompt(q, schema_text(db))
    try:
        c = client.complete(prompt)
    except Exception as e:  # network errors, timeouts: count as wrong, keep going
        return Outcome(q.question_id, q.db_id, q.difficulty, False, "", q.gold_sql,
                       f"llm: {e}", 0, 0, 0.0, 0.0, "")

    pred_sql = extract_sql(c.text)
    pred = run_sql(db, pred_sql)
    gold = run_sql(db, q.gold_sql)
    # REVIEW: a prediction that errors or times out scores 0, same as the official script.
    # If the GOLD query fails it's a dataset problem; we flag it rather than blame the model.
    if gold.error:
        error = f"gold: {gold.error}"
        correct = False
    elif pred.error:
        error = f"sql: {pred.error}"
        correct = False
    else:
        error = None
        correct = results_match(pred.rows, gold.rows)

    return Outcome(q.question_id, q.db_id, q.difficulty, correct, pred_sql, q.gold_sql, error,
                   c.prompt_tokens, c.completion_tokens, c.cost_usd, c.latency_s, c.text)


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
        f"Avg latency:     {sum(o.latency_s for o in outcomes) / n:.1f}s per question (model call)",
        f"Avg tokens:      {sum(o.prompt_tokens for o in outcomes) / n:.0f} in, "
        f"{sum(o.completion_tokens for o in outcomes) / n:.0f} out",
        f"Total cost:      ${cost:.4f}",
        # REVIEW: "cost per correct answer" is the headline metric of the results table. A cheap
        # model that is often wrong can cost MORE per correct answer than a pricier accurate one.
        f"Cost / correct:  ${cost / correct:.5f}" if correct else "Cost / correct:  n/a (0 correct)",
        f"Wall time:       {wall_s:.0f}s",
    ]
    return "\n".join(lines)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--backend", choices=["ollama", "openrouter"], required=True)
    p.add_argument("--model", required=True)
    p.add_argument("--limit", type=int, help="score only the first N questions")
    p.add_argument("--workers", type=int,
                   help="parallel requests (default: 1 for ollama, 8 for openrouter)")
    p.add_argument("--no-think", action="store_true",
                   help="switch off the hidden reasoning of thinking models (much faster locally)")
    args = p.parse_args()

    # REVIEW: Ollama on one laptop serves requests one at a time, so parallel calls only queue
    # up. A hosted API handles many at once, so 8 workers cut wall time ~8x.
    workers = args.workers or (1 if args.backend == "ollama" else 8)
    questions = load_questions()[: args.limit]
    client = LlmClient(args.backend, args.model, think=not args.no_think)

    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    suffix = "-nothink" if args.no_think else ""
    out_path = RESULTS_DIR / f"{stamp}-{args.model.replace('/', '_').replace(':', '_')}{suffix}.jsonl"

    print(f"Scoring {len(questions)} questions with {args.backend}:{args.model}{suffix} ({workers} workers)")
    start = time.monotonic()
    outcomes = []
    with ThreadPoolExecutor(workers) as pool, out_path.open("w") as out:
        for i, o in enumerate(pool.map(lambda q: score_one(client, q), questions), 1):
            outcomes.append(o)
            out.write(json.dumps(asdict(o)) + "\n")
            out.flush()  # partial results survive a Ctrl-C
            mark = "✓" if o.correct else "✗"
            print(f"[{i}/{len(questions)}] {mark} q{o.question_id} {o.db_id} {o.latency_s:.1f}s"
                  + (f"  ({o.error[:80]})" if o.error else ""), flush=True)

    print("\n" + summarize(outcomes, time.monotonic() - start))
    print(f"\nPer-question details: {out_path}")


if __name__ == "__main__":
    main()
