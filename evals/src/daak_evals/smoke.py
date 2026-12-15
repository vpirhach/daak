"""Smoke eval: a small fixed set of questions the agent reliably gets right, to catch regressions.

About 22 questions (2 per database), a few cents, under a minute. Exits 1 when too many fail,
so CI can gate on it later.

  uv run daak-smoke                                   # run it (start the agent first)
  uv run daak-smoke --pick results/A.jsonl results/B.jsonl   # rebuild smoke.json from full runs
"""

import argparse
import json
import sys
from pathlib import Path

from daak_evals.agent_client import AgentClient
from daak_evals.data import REPO_ROOT, load_questions
from daak_evals.diff import load
from daak_evals.run_agent import run_label, score_one
from daak_evals.scoring import Outcome, run_all

SMOKE_PATH = REPO_ROOT / "evals" / "smoke.json"


def pick(runs: list[dict[int, dict]], per_db: int) -> list[int]:
    """Question ids correct in EVERY given run, `per_db` per database, spread across each db's list."""
    # REVIEW: only questions that passed in all reference runs. A smoke set is for catching
    # regressions, not measuring accuracy: if a question flips between two good runs it is noise,
    # and a smoke test that fails on noise gets ignored. Hard questions belong in the full eval.
    shared = set.intersection(*(set(r) for r in runs))
    stable = sorted(q for q in shared if all(r[q]["correct"] for r in runs))
    by_db: dict[str, list[int]] = {}
    for q in stable:
        by_db.setdefault(runs[0][q]["db_id"], []).append(q)
    chosen = []
    for db in sorted(by_db):
        ids = by_db[db]
        # Evenly spaced, not the first N: BIRD orders questions by topic within a database.
        step = max(1, len(ids) // per_db)
        chosen += ids[::step][:per_db]
    return sorted(chosen)


def verdict(outcomes: list[Outcome], max_failures: int) -> tuple[bool, str]:
    failed = [o for o in outcomes if not o.correct]
    lines = [f"Smoke: {len(outcomes) - len(failed)}/{len(outcomes)} passed (allowed failures: {max_failures})"]
    lines += [f"  FAIL q{o.question_id} {o.db_id}" + (f"  ({o.error[:80]})" if o.error else "") for o in failed]
    ok = len(failed) <= max_failures
    lines.append("PASS" if ok else "REGRESSION: more failures than allowed")
    return ok, "\n".join(lines)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--pick", type=Path, nargs="+", metavar="RUN", help="rebuild smoke.json from these full runs")
    p.add_argument("--per-db", type=int, default=2)
    p.add_argument("--model", default="anthropic/claude-haiku-5.5")
    p.add_argument("--url", default="http://localhost:3000", help="agent service base URL")
    # REVIEW: 2 of ~22 allowed. temperature 0 is not fully deterministic across providers, so a
    # zero-tolerance gate would fail now and then for no reason; 3+ failures is a real signal.
    p.add_argument("--max-failures", type=int, default=2)
    args = p.parse_args()

    if args.pick:
        ids = pick([load(r) for r in args.pick], args.per_db)
        SMOKE_PATH.write_text(json.dumps({"question_ids": ids, "picked_from": [r.name for r in args.pick]},
                                         indent=2) + "\n")
        print(f"Wrote {len(ids)} questions to {SMOKE_PATH}")
        return

    ids = set(json.loads(SMOKE_PATH.read_text())["question_ids"])
    questions = [q for q in load_questions() if q.question_id in ids]
    client = AgentClient(args.url, args.model)
    outcomes = run_all("smoke-" + run_label(client.config(), args.model), questions,
                       lambda q: score_one(client, q), workers=8)
    ok, report = verdict(outcomes, args.max_failures)
    print("\n" + report)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
