"""Compare two eval runs question by question: what got fixed, what broke.

  uv run daak-diff results/<step2-run>.jsonl results/<step3-run>.jsonl
  uv run daak-diff A.jsonl B.jsonl --show 10     # also print B's tool trace for 10 regressions
"""

import argparse
import json
from pathlib import Path

from daak_evals.data import load_questions


def load(path: Path) -> dict[int, dict]:
    with path.open() as f:
        return {o["question_id"]: o for o in map(json.loads, filter(str.strip, f))}


def split(a: dict[int, dict], b: dict[int, dict]) -> tuple[list[int], list[int]]:
    """(fixed: wrong in A, right in B), (broken: right in A, wrong in B), over shared questions."""
    shared = sorted(a.keys() & b.keys())
    fixed = [q for q in shared if not a[q]["correct"] and b[q]["correct"]]
    broken = [q for q in shared if a[q]["correct"] and not b[q]["correct"]]
    return fixed, broken


def trace(outcome: dict) -> list[str]:
    """One line per tool call from an agent run: tool name and its arguments, shortened."""
    try:
        steps = json.loads(outcome["reply"]).get("steps", [])
    except (json.JSONDecodeError, AttributeError):
        return ["(no trace)"]
    return [f"  {s['turn']:>2}. {s['tool']} {s['args'][:110]}" for s in steps]


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("a", type=Path)
    p.add_argument("b", type=Path)
    p.add_argument("--show", type=int, default=0, help="print the B trace for this many regressions")
    args = p.parse_args()

    a, b = load(args.a), load(args.b)
    fixed, broken = split(a, b)
    shared = len(a.keys() & b.keys())
    ca = sum(a[q]["correct"] for q in a.keys() & b.keys())
    cb = sum(b[q]["correct"] for q in a.keys() & b.keys())
    print(f"{shared} shared questions: A {ca} correct, B {cb} correct")
    print(f"Fixed by B (wrong in A, right in B): {len(fixed)}")
    print(f"Broken by B (right in A, wrong in B): {len(broken)}\n")

    questions = {q.question_id: q for q in load_questions()}
    print("Broken by B:")
    for i, qid in enumerate(broken):
        q, o = questions[qid], b[qid]
        print(f"q{qid} {q.db_id} [{q.difficulty}] {q.question[:100]}")
        if o.get("error"):
            print(f"  error: {o['error'][:120]}")
        if i < args.show:
            print(f"  hint: {q.evidence[:150]}")
            print(f"  gold: {q.gold_sql[:200]}")
            print(f"  B:    {o['pred_sql'][:200]}")
            print("\n".join(trace(o)) + "\n")


if __name__ == "__main__":
    main()
