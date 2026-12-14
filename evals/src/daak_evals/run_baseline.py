"""Score the one-prompt baseline on BIRD Mini-Dev.

Usage:
  uv run daak-baseline --backend ollama --model qwen2.5:7b --limit 20
  uv run daak-baseline --backend openrouter --model anthropic/claude-haiku-5.5
"""

import argparse

from daak_evals.data import Question, database_path, load_questions
from daak_evals.llm import LlmClient
from daak_evals.prompt import build_prompt, extract_sql
from daak_evals.schema import schema_text
from daak_evals.scoring import Outcome, check_sql, run_all


def score_one(client: LlmClient, q: Question) -> Outcome:
    prompt = build_prompt(q, schema_text(database_path(q.db_id)))
    try:
        c = client.complete(prompt)
    except Exception as e:  # network errors, timeouts: count as wrong, keep going
        return Outcome(q.question_id, q.db_id, q.difficulty, False, "", q.gold_sql,
                       f"llm: {e}", 0, 0, 0.0, 0.0, "")

    pred_sql = extract_sql(c.text)
    correct, error = check_sql(q, pred_sql)
    return Outcome(q.question_id, q.db_id, q.difficulty, correct, pred_sql, q.gold_sql, error,
                   c.prompt_tokens, c.completion_tokens, c.cost_usd, c.latency_s, c.text)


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
    client = LlmClient(args.backend, args.model, think=not args.no_think)
    suffix = "-nothink" if args.no_think else ""
    run_all(f"{args.model}{suffix}", load_questions()[: args.limit], lambda q: score_one(client, q), workers)


if __name__ == "__main__":
    main()
