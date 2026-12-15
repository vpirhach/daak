# daak: data analyst agent on Kubernetes

A learning project. A chat answers business questions from a database: an agent finds the
right tables, writes SQL, runs it, fixes its own mistakes and answers with numbers. Models run
on our own Kubernetes cluster as well as hosted providers. Every setup is scored on
BIRD Mini-Dev so we can compare accuracy, speed and cost per correct answer.

Full plan: `docs/plan.md`. Read it before starting a step.

## This is a learning project: explain as you go

The user is here to learn Kubernetes, model serving, RAG and agent workflows. Working code
alone is not the goal; the user must understand how it was built.

- **Before each action** (tool call, command, file edit), write one short line saying what you
  are about to do and why. Example: "Creating a PersistentVolumeClaim so model weights survive
  pod restarts."
- **New concept? Add one or two plain sentences** the first time it appears (e.g. what a
  readiness probe is). Don't re-explain concepts already covered in this session.
- **After finishing a step**, give a short summary: what was built, how the pieces connect,
  and what to look at first when reviewing the diff.
- Keep explanations short. One line is better than a paragraph. No lectures.
- When a command fails, say what the error means before fixing it. Debugging is part of
  the lesson.
- Comment code and manifests where the *why* is not obvious. Kubernetes YAML gets a comment
  on every non-trivial field.

## Working rules

- **One step per session.** Work only on the step the user names. Don't build ahead.
- **Plan first.** Start each step in plan mode. Wait for approval before writing code.
- **Write the "By hand" task too, and mark what to review.** The user reviews instead of
  hand-coding. In code, put `# REVIEW:` (Python, YAML) or `// REVIEW:` (TypeScript) comments on
  the lines that matter most: non-obvious decisions, trade-offs, places where a bug would hide.
  Each note says *what to look at and why*. List every REVIEW spot in the step summary.
- **Never push to `main`.** Each step gets its own branch (e.g. `step-1-baseline`) and a pull
  request on github.com/vpirhach/daak. The user reviews and asks questions in the PR, then merges.
  Propose the commit message and wait for approval before committing. No `Co-Authored-By`
  lines in commit messages. The PR description lists
  what was built, the REVIEW spots and the eval numbers.
- **Run the evals at the end of every step from step 2 on**, and report the numbers for the
  results table in `docs/plan.md`.
- **No LangChain or LangGraph before step 10.** The agent loop is hand-written first.
- **Check current docs** before choosing versions of Ollama models, vLLM Helm values,
  LangGraph.js or the MCP SDK. They change often.
- **Secrets live in `.env`** (gitignored; template in `.env.example`). The OpenRouter key is
  `OPEN_ROUTER_API_KEY`. Never print or commit its value.
- **Run Ollama natively on macOS**, not in Docker (Docker on a Mac has no GPU access).
- **Never commit BIRD data.** It is CC BY-SA 4.0: link to it and credit it; don't copy it in.
- **Ask before spending money** (cloud GPU nodes, paid API runs over the full 500 questions).
  Give an estimated cost first.

## Stack

| Part | Choice |
| --- | --- |
| Agent and gateway | TypeScript, Node.js 24 (built-in `node:sqlite`), Fastify |
| Eval runner | Python, managed with uv |
| Agent loop | Hand-written (`AgentRunner` interface); LangGraph.js from step 10 |
| Local models | Ollama on CPU |
| GPU models | vLLM on one rented GPU node (step 8) |
| Hosted models | Anthropic and OpenAI via OpenRouter |
| Schema search (RAG) | Postgres + pgvector |
| Benchmark | BIRD Mini-Dev (500 questions, SQLite) |
| Cluster | Docker Compose (steps 1–4), k3d + plain YAML (5–6), Helm (7+) |
| Observability | OpenTelemetry → Prometheus + Grafana; MLflow for evals |
| UI | React + Vite + TypeScript, streaming over SSE |
| CI | GitHub Actions |

## Commands

Run from `evals/`:

- `uv sync`: install dependencies
- `uv run pytest`: tests (no network, no BIRD data needed)
- `uv run daak-download`: fetch questions (Hugging Face, checksum-verified) and extract databases
  into `data/bird/` (gitignored)
- `uv run daak-baseline --backend ollama --model qwen2.5:7b --limit 20`: local model
- `uv run daak-baseline --backend openrouter --model anthropic/claude-haiku-5.5`: hosted model
- `uv run daak-agent --model anthropic/claude-haiku-5.5 --limit 20`: score the agent service (start it first);
  the result file is named from the agent's `/healthz` (e.g. `agent-search-k10-…`)
- `uv run daak-retrieval --k 5 10 20`: schema-search recall on its own, no LLM (agent in search mode)
- `uv run daak-diff A.jsonl B.jsonl --show 5`: questions fixed and broken between two runs, with traces
- `uv run daak-smoke`: 22 fixed questions (2 per db, correct in both reference runs); exits 1 on > 2 failures.
  `--pick A.jsonl B.jsonl` rebuilds `evals/smoke.json`
- Per-question results: `evals/results/<timestamp>-<model>.jsonl` (gitignored)

Run from `agent/` (Node 24, see `.nvmrc`; run `nvm use` first):

- `npm install`, `npm test` (no network, no BIRD data), `npm run typecheck`
- `npm start`: agent on `127.0.0.1:3000` (`POST /ask {question, evidence?, db_id, model?}`, `GET /healthz`,
  `POST /search_schema {db_id, query, k?}`). `AGENT_TOOLSET=search` (default) or `explore` (step 2);
  `SCHEMA_SEARCH_K` (default 10)
- `npm run index`: embed every BIRD column into pgvector (needs Postgres up; < $0.001)

Run from the repo root:

- `docker compose up -d --wait`: Postgres 18 + pgvector on `127.0.0.1:5432` (password from `.env`)

Data notes: the questions are BIRD "Mini-Dev 1024" (2026-10 release, 92% challenging); the databases come
from the 2024 `minidev.zip`. All 500 gold queries run cleanly against them.

## Layout

- `evals/`: Python eval runner (BIRD scoring, accuracy, latency, tokens, cost)
- `agent/`: TypeScript agent service (`POST /ask`). `src/agent/loop-runner.ts` is the hand-written
  loop; each SQL query runs in a child process (`src/db/sql-child.mjs`) so a timeout can kill it.
  `src/schema-index/` builds and searches the pgvector index (one document per column)
- `compose.yaml`: local Postgres + pgvector (steps 3–4)
- `docs/`: plan and design notes
- `notes.md`: the user's learning log, one paragraph per step. Don't edit it unless asked.

## Architecture

A question comes in from the chat UI or the eval job. The agent uses the schema index
(pgvector) and the BIRD databases (read-only), and calls models through the gateway.
The gateway (step 9) picks the model, caches repeats, enforces a budget and falls back when
a model is down. Only the hosted models are outside the cluster.

## Progress

Current step: **step 3 done** (schema search k=10: Haiku 5.5, 75.4%, a tie with step 2's 75.8%; baseline 60.4%);
step 4 next. Update this line when a step is done. `uv run daak-smoke` (22 questions, ~$0.04) catches regressions.
Local models (Ollama on the Mac) were previewed early in step 1: too slow for full runs (27B ≈ 40–70 s/question).
Use hosted models for evals until step 6.
