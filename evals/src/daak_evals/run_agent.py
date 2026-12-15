"""Score the agent service (agent/, step 2+) on BIRD Mini-Dev.

Start the agent first (cd agent && npm start), then:
  uv run daak-agent --model anthropic/claude-haiku-5.5 --limit 20
"""

import argparse
import json

from daak_evals.agent_client import AgentClient
from daak_evals.data import Question, load_questions
from daak_evals.scoring import Outcome, check_sql, run_all


def score_one(client: AgentClient, q: Question) -> Outcome:
    try:
        r = client.ask(q)
    except Exception as e:  # agent down or a bug: count as wrong, keep going
        return Outcome(q.question_id, q.db_id, q.difficulty, False, "", q.gold_sql,
                       f"agent: {e}", 0, 0, 0.0, 0.0, "", turns=0, stop_reason="error")

    # REVIEW: we score r.sql by running it HERE, against the gold query, with the same
    # check_sql as the baseline. We never trust the agent's own result rows or its prose
    # answer: the agent shows the model at most 50 rows, and scoring must not depend on that.
    if r.stop_reason == "error":
        correct, error = False, f"agent: {r.error}"
    elif not r.sql:
        correct, error = False, f"agent: no SQL ({r.stop_reason})"
    else:
        correct, error = check_sql(q, r.sql)

    return Outcome(q.question_id, q.db_id, q.difficulty, correct, r.sql, q.gold_sql, error,
                   r.prompt_tokens, r.completion_tokens, r.cost_usd, r.latency_s,
                   json.dumps(r.raw), turns=r.turns, stop_reason=r.stop_reason)


def run_label(config: dict, model: str) -> str:
    """E.g. agent-search-k10-anthropic/claude-haiku-5.5, from what the agent says it runs."""
    # REVIEW: the label comes from the running agent (/healthz), not from a flag you type. Runs
    # at k=5, 10 and 20 differ only in an env var on the agent; a hand-typed label could easily
    # say k=10 for a run that was really k=5, and the comparison would be wrong without a trace.
    toolset = config.get("toolset", "explore")  # a step 2 agent reports no toolset
    k = f"-k{config['k']}" if toolset == "search" and "k" in config else ""
    return f"agent-{toolset}{k}-{model}"


def tool_stats(outcomes: list[Outcome]) -> str:
    """How the agent used its tools, read from each run's step trace."""
    fallback = searches = 0
    for o in outcomes:
        try:
            tools = [s["tool"] for s in json.loads(o.reply).get("steps", [])]
        except (json.JSONDecodeError, AttributeError):
            continue  # agent was down for this question
        fallback += "list_tables" in tools
        searches += tools.count("search_schema")
    n = len(outcomes)
    return (f"Used list_tables: {fallback}/{n} = {fallback / n:.1%} of runs\n"
            f"Avg searches:     {searches / n:.1f} search_schema calls per run")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--model", required=True)
    p.add_argument("--url", default="http://localhost:3000", help="agent service base URL")
    p.add_argument("--limit", type=int, help="score only the first N questions")
    p.add_argument("--workers", type=int, default=8, help="parallel requests to the agent")
    args = p.parse_args()

    client = AgentClient(args.url, args.model)
    label = run_label(client.config(), args.model)
    outcomes = run_all(label, load_questions()[: args.limit], lambda q: score_one(client, q), args.workers)
    print("\n" + tool_stats(outcomes))


if __name__ == "__main__":
    main()
