# Data analyst agent on Kubernetes: step-by-step plan

Dec 12, 2026 · @Valentyn

> Source: https://claude.ai/artifact/CsZ3RFEAcrHzZgMbD3tfuX (exported 2026-12-14)

## What you are building

A chat that answers business questions from a database. You ask in plain English. An agent finds the right tables, writes the SQL, runs it, fixes its own mistakes and answers with the numbers.

The AI models run on your own Kubernetes cluster, not only at an outside provider. Every setup is scored on [BIRD](https://bird-bench.github.io), an open benchmark of questions with known correct answers, so you can say how often each setup is right and what each answer costs.

Claude Code writes the code. Your job in every step is to understand what was built, review it, and change one small thing by hand.

**What you show at the end**

- A working chat with streaming answers.
- One results table: model and setup, how often it is right, how fast, cost per correct answer.
- A public repository with a Helm chart that installs everything with one command.
- A short write-up of the decisions and what surprised you.

**What you learn**

- Kubernetes: deploying, debugging, scaling and observing services.
- Serving open models yourself, on CPU and on a GPU.
- RAG, tools and agent workflows, by hand and then with LangChain and LangGraph.
- Evals and cost tracking as part of deployment, not as an afterthought.

## Tech choices

Each pick has two reasons: what you already know, and what the openings you applied to ask for. Where they disagree, the openings win, because the project exists to close gaps.

| Part | Pick | From your experience | From the openings |
| --- | --- | --- | --- |
| Agent and gateway | TypeScript on Node.js | Your main stack for 10+ years, so the new things are the AI and the cluster, not the language | Levi9 (TypeScript/Node agents), GitLab (Python or TypeScript), Supabase |
| Eval runner | Python | A gap. The runner is small, so it is a safe place to learn | Most Forward Deployed and Applied AI roles list Python. BIRD's scoring script and MLflow are Python |
| Agent loop | Hand-written first, then [LangGraph.js](https://docs.langchain.com/oss/javascript/releases/langgraph-v1) with LangChain pieces | You built the Uma harness and planned VACA the same way | Forward Deployed postings name LangChain and LangGraph. Cast AI and VPTeam ask for harness and multi-agent work |
| Models on your laptop | Ollama with a small open coding model on CPU | You used open models through APIs at Upwork, never deployed one | Cast AI asks whether you have deployed a model on Kubernetes |
| Models on a GPU | [vLLM](https://docs.vllm.ai/en/latest/deployment/integrations/production-stack.html) on one rented GPU node | New | The standard way teams serve open models in production |
| Hosted models | Anthropic and OpenAI through your OpenRouter account | Already set up | GitLab uses Anthropic, OpenAI and open-source providers side by side |
| Search over the schema (RAG) | Postgres with pgvector | Your preferred setup, and Postgres from Upwork | Supabase, and most RAG requirements |
| Benchmark data | BIRD Mini-Dev, 500 questions over SQLite databases | New | Evals with real ground truth: GitLab, EPAM, VPTeam |
| Cluster | k3d on your laptop, Helm, then one cloud GPU node | Docker and AWS, but little Kubernetes | Cast AI (strong plus), and "basic Kubernetes" in Forward Deployed roles |
| Observability | OpenTelemetry into Prometheus and Grafana; MLflow for eval runs and traces | You used all four at Upwork and contributed to MLflow | Cast AI lists Prometheus, Grafana and OpenTelemetry. Honeycomb is an observability company |
| Chat UI | React with Vite, answers streamed over SSE | Your React choice for VACA | Superhuman streams AI content in real time |
| MCP | A small MCP server as an add-on at the end | You built MCP servers before | Levi9 and Taskade use MCP |
| CI | GitHub Actions | Familiar | Builds images and runs a small eval on every change |

**Left out on purpose**

- **Java and Spring AI.** Your Upwork work already proves them, and the target roles are TypeScript and Python.
- **Go.** Ask Cast AI how much the team writes before investing time in it.
- **Fine-tuning.** It is a different skill set and rarely required in these openings.
- **A ready-made gateway.** Tools such as LiteLLM exist. You build a small one yourself because "design an LLM gateway" is a likely interview question.

## Architecture

_[Embedded architecture diagram (9 parts, 1 cluster) — not exportable; see the source doc.]_

A question enters from the chat or from the eval job. The agent works on it using the schema index and the databases, and the gateway decides which model answers. Only the hosted models sit outside your cluster.

## How to work on it

The rules are the same as in the VACA plan.

- **One step per session.** Start a fresh Claude Code session for each step.
- **Plan first.** Begin in plan mode, ask why for anything unclear, then let it write code.
- **Keep a CLAUDE.md in the repo.** It holds the stack, the architecture and the rule "no LangChain or LangGraph before step 10".
- **Review before you commit.** Read the diff. One commit per step, with a message you write.
- **Do the by-hand task without the agent.** It is small on purpose.
- **Run the evals at the end of every step** from step 2 on, and write the numbers into the results table. The table growing step by step is the story you tell in interviews.
- **Keep a learning log.** One paragraph per step in notes.md: what surprised you and what you still do not understand.

Each step below has the same parts: **Goal** (what exists when it is done), **Read first** (15 to 20 minutes of concepts), **Prompt** (text for Claude Code; adapt the wording, keep the scope), **Review** (questions you should be able to answer) and **By hand** (one change you make yourself).

## Phase A: the agent by hand, on your laptop

No Kubernetes yet. Everything runs with Docker Compose so you can focus on the agent and the evals.

### Step 1: Data and a baseline score

**Goal:** the BIRD Mini-Dev data on disk, and a Python script that scores a one-prompt baseline: question and full schema in, SQL out, no agent.

**Read first:** the BIRD site and its Mini-Dev page; what execution accuracy means; Python virtual environments with uv.

**Prompt:** *Create a repository with two folders: evals (Python, managed with uv) and agent (empty for now). In evals, write a script that loads BIRD Mini-Dev, sends each question with its database schema to a model through the OpenRouter API, runs the returned SQL against the SQLite database with a 30 second timeout, and compares the returned rows with the gold query's rows as sets. Print accuracy, average latency, tokens and cost. Add a flag to run only the first N questions. Write CLAUDE.md. Then explain how the scoring works and where it can be unfair.*

**Review:**

- Why compare result rows and not the SQL text?
- Find three questions the baseline gets wrong. Is the model wrong, or is the question unclear?
- What does one full run cost?

**By hand:** write the function that compares two result sets yourself, with tests.

### Step 2: The agent loop with database tools

**Goal:** a TypeScript service where the model explores the database through tools and corrects its own SQL. The eval script scores it through an HTTP endpoint.

**Read first:** the agent loop (model call, tool call, tool result, repeat); the tool-use section of the provider's API reference.

**Prompt:** *In agent, create a Node.js TypeScript service with Fastify. Write a minimal agent loop by hand, with no agent framework: an LlmClient that calls an OpenAI-compatible chat endpoint, a Tool interface, and tools list_tables, describe_table and run_sql. run_sql must be read-only, with a timeout and a row limit, and must return SQL errors to the model as tool results. Stop after a maximum number of turns. Hide the loop behind an AgentRunner interface with one run method. Expose POST /ask that returns the answer, the final SQL, and token usage. Add tests with a fake LlmClient. Point the eval script at this endpoint. Then walk me through one full run, message by message.*

**Review:**

- Draw the loop on paper from memory.
- What does the model see when its SQL fails?
- How is run_sql prevented from changing data?
- Did accuracy go up against the baseline? What did it cost in tokens?

**By hand:** add a sample_rows tool that returns three example rows from a table.

### Step 3: Finding the right tables (RAG)

**Goal:** the agent no longer receives the whole schema. It searches an index of table and column descriptions and gets only the relevant ones.

**Read first:** embeddings and vector similarity; pgvector; why big schemas hurt accuracy and cost.

**Prompt:** *Add Postgres with pgvector through Docker Compose. Write an indexing script that turns every table and column of each BIRD database, with its description, into one document, embeds it, and stores it. Add a search_schema tool that returns the top matches for a question, and remove the full schema from the prompt. Make the number of results configurable. Run the evals with and without retrieval and report accuracy, tokens and cost side by side. Then explain which questions retrieval made worse and why.*

**Review:**

- What exactly is in one indexed document?
- When retrieval misses a needed table, can the agent recover? How?
- What is the trade between accuracy and tokens as the number of results grows?

**By hand:** run the evals with three different result counts and add the numbers to the results table.

### Step 4: Run journal, cost and the chat UI

**Goal:** every model call and tool call is recorded with tokens, duration and cost. A small web chat streams the agent's work.

**Read first:** OpenTelemetry traces and spans; Server-Sent Events.

**Prompt:** *Add a run journal in Postgres: one row per run and one per event (model request, model response, tool call, tool result) with timestamps, tokens, cost and duration. Emit the same steps as OpenTelemetry spans. Add GET /runs/{id}. Stream run events from POST /ask over SSE. Create a React app with Vite and TypeScript: a chat that shows the answer, the SQL, each tool call as it happens, and the cost of the answer. Trim large tool results before they enter the conversation. Then explain what is lost by trimming.*

**Review:**

- Open a recorded run and explain what happened without reading the code.
- Which step of a typical run costs the most?
- What happens to a run if the browser tab closes?

**By hand:** write a SQL query that shows cost per correct answer for the last eval run.

## Phase B: Kubernetes and your own models

This phase is the main learning goal. Go slowly and break things on purpose.

### Step 5: Move everything into a local cluster

**Goal:** the agent, the UI and Postgres run in a k3d cluster on your laptop, installed from plain YAML files you can explain line by line.

**Read first:** the Kubernetes concepts pages for Pods, Deployments, Services, ConfigMaps, Secrets and PersistentVolumeClaims; liveness and readiness probes.

**Prompt:** *Add Dockerfiles for the agent and the UI. Create a k3d cluster with a local image registry. Write plain Kubernetes manifests, no Helm yet: Deployments and Services for the agent and the UI, a StatefulSet with a PersistentVolumeClaim for Postgres, a ConfigMap for settings, a Secret for the API key, an Ingress, and readiness and liveness probes. Mount the BIRD databases read-only. Add a Makefile target that builds, loads and applies everything. Comment every manifest. Then explain how a request travels from my browser to the agent pod.*

**Review:**

- What is the difference between a Deployment and a StatefulSet, and why is Postgres the second?
- What happens to in-flight requests during a rolling update?
- Where does the API key live, and who can read it?

**By hand:** break it three ways (a wrong image tag, a failing readiness probe, a missing Secret) and find each cause with kubectl describe, logs and events.

### Step 6: Your first self-hosted model

**Goal:** an open model runs inside the cluster and the agent uses it. You get your first eval numbers for a model you serve yourself.

**Read first:** what quantization is; resource requests and limits; how Kubernetes decides where a pod runs.

**Prompt:** *Deploy Ollama into the cluster: a Deployment, a PersistentVolumeClaim for model weights so they survive restarts, a job that pulls a small open coding model that fits in my laptop's memory on CPU, a readiness probe that passes only when the model is loaded, and CPU and memory requests and limits. Check Ollama's current model library before choosing the model. Make the agent's model endpoint configurable and point it at Ollama's OpenAI-compatible API. Run the first 50 eval questions against it. Then explain why the first request is slow and what the probe protects against.*

**Review:**

- How much memory does the model need, and where did you tell Kubernetes?
- What happens if the pod restarts: is the model downloaded again?
- How do accuracy, speed and cost compare with the hosted model?

**By hand:** set the memory limit too low, watch the pod get killed, and find the reason in the pod's status.

### Step 7: Helm, dashboards and evals as cluster jobs

**Goal:** one Helm chart installs the whole system. Grafana shows requests, latency, tokens and cost. Evals run inside the cluster as a Job, and every night as a CronJob.

**Read first:** Helm charts, values and templates; Prometheus metrics and scraping; Kubernetes Jobs and CronJobs.

**Prompt:** *Turn the manifests into one Helm chart with a values file for images, model choice and resources. Install the kube-prometheus-stack chart. Export Prometheus metrics from the agent: request count, latency, tokens in and out, cost, and tool errors, and collect Ollama's metrics too. Build a Grafana dashboard stored as code. Package the eval runner as an image and run it as a Job that writes results to MLflow, plus a nightly CronJob on a 50-question subset. Then explain what each panel tells me and which alert I would set first.*

**Review:**

- What changes between your local values and a cloud install?
- How does Prometheus find the agent's metrics?
- A Job fails halfway. What does Kubernetes do, and how do you see the logs?

**By hand:** add one dashboard panel yourself: cost per correct answer over time.

### Step 8: A GPU, vLLM and scaling

**Goal:** the same chart runs on a cloud cluster with one GPU node. vLLM serves a larger open model, and you have full Mini-Dev results for two or three models.

**Read first:** vLLM's quickstart and its production stack guide; how GPUs are requested in Kubernetes; the Horizontal Pod Autoscaler.

**Prompt:** *Help me choose the cheapest way to get a Kubernetes cluster with one GPU node for a few hours, and compare current prices before I pay for anything. Add a vLLM deployment to the chart, switched on by a value, with a GPU request, a volume for weights and a readiness probe. Check vLLM's current docs for the Helm values. Run the full Mini-Dev eval for each model and store results in MLflow. Add autoscaling for the agent based on requests in flight, and a script that tears everything down. Then give me a table of accuracy, latency and cost per model, with the GPU rental included in the cost.*

**Review:**

- How does a pod end up on the GPU node and not on another one?
- What is the real cost per answer once the idle GPU time is counted?
- At what request volume does self-hosting become cheaper than the hosted API?

**By hand:** work out that break-even point yourself from your own numbers, and delete the cloud cluster when you finish.

## Phase C: routing by cost, LangGraph, and safe rollouts

### Step 9: The gateway

**Goal:** the agent talks to one endpoint. Behind it, a small service you wrote decides which model answers, caches repeats, enforces a budget and falls back when a model is down.

**Read first:** the OpenAI-compatible chat API shape; caching and rate limiting basics; how a Kubernetes Service load-balances.

**Prompt:** *Create a gateway service in TypeScript that exposes an OpenAI-compatible chat endpoint and forwards to several backends: the small self-hosted model, the larger self-hosted model and OpenRouter. Add routing rules in a config file, a cache for identical requests, a daily budget per API key, a timeout with fallback to the next backend, and Prometheus metrics per backend. Add an escalation rule in the agent: start on the cheapest model and move up one level when the SQL fails twice. Deploy it with the chart. Run the evals with escalation on and off. Then explain what I gave up by building this instead of using an existing gateway.*

**Review:**

- A model pod dies mid-request. What does the user see?
- How much accuracy does escalation keep, and how much cost does it save?
- Where could the cache return a wrong answer?

**By hand:** add one routing rule yourself: questions that touch more than three tables go straight to the strong model.

### Step 10: The same agent in LangGraph

**Goal:** a second AgentRunner built with LangGraph.js, selectable by configuration, scored by the same evals as the hand-written one.

**Read first:** LangGraph's concepts pages for state, nodes, edges, checkpointers and interrupts; LangChain's chat model and retriever interfaces.

**Prompt:** *Add LangGraph.js and LangChain. Implement LangGraphAgentRunner as a graph: find tables, write query, run query, check result, answer, with an edge back to write query when the check fails. Use LangChain's chat model pointed at our gateway and a retriever over our pgvector index. Add a Postgres checkpointer so a run survives a pod restart, and an interrupt that asks for approval before a query expected to scan a very large table. Keep the hand-written runner working. Check the current docs for the versions you add. Run the evals on both runners. Then give me a table: for each part of my hand-written loop, what replaces it in LangGraph and what I can no longer control directly.*

**Review:**

- Kill the agent pod in the middle of a run. Does the LangGraph run continue? Does the hand-written one?
- Do both runners reach the same accuracy and cost? Where do they differ?
- Which requirement was awkward to express as a graph?

**By hand:** add one node to the graph yourself: a final step that rewrites the answer in one plain sentence.

### Step 11: Rollouts gated by evals

**Goal:** a new prompt or model version receives traffic only after its eval Job passes. A worse version is stopped automatically.

**Read first:** canary releases; how labels and selectors decide which pods receive traffic; GitHub Actions basics.

**Prompt:** *Add a release flow. A new version of the agent is deployed as a canary Deployment that receives no user traffic. An eval Job runs a fixed 100-question set against the canary and compares accuracy and cost with the current version's last result in MLflow. If accuracy drops by more than a threshold, the flow stops and removes the canary. Otherwise it shifts traffic to the new version in steps and removes the old one. Implement it with plain Kubernetes objects and a script first. Add a GitHub Actions workflow that builds the image and starts the flow. Then explain how I would do the same with Argo Rollouts and what it would add.*

**Review:**

- Why a fixed question set for the gate and not a random one?
- What threshold did you choose, and how noisy are the results from run to run?
- How do you roll back after traffic has already shifted?

**By hand:** ship a deliberately worse prompt and watch the gate block it.

### Step 12: Write-up, MCP add-on and demo

**Goal:** a stranger can understand the project in five minutes and install it in fifteen.

**Prompt:** *Write the README: what the project does in three sentences, the architecture diagram, the results table from MLflow, the five most important decisions with their trade-offs, and install steps for a laptop. Add a small MCP server that exposes one tool, ask_database, backed by the agent, and show how to connect it to Claude Code. Check the current MCP SDK docs first. List what is unfinished or weak, without softening it.*

**Review:**

- Can you explain every row of the results table without notes?
- What would you change first with two more weeks?

**By hand:** record a three-minute demo, and write the ten-minute spoken version of the project for interviews.

## Schedule

Six weeks, two steps a week, starting Monday 14 December 2026. Each week's steps double as practice for an interview topic you are already preparing.

| Week | Steps | Interview preparation it doubles as |
| --- | --- | --- |
| 14 to 20 Dec | 1 and 2: baseline score, agent loop | Live coding: an agent tool loop with a mock LLM |
| 21 to 27 Dec | 3 and 4: schema search, journal, cost, UI | Live coding: trimming context. Applied-AI design: RAG |
| 28 Dec to 3 Jan | 5 and 6: local cluster, first self-hosted model | System design mock: remote agents on Kubernetes |
| 4 to 10 Jan | 7 and 8: Helm, dashboards, GPU and vLLM | System design: metrics and monitoring, scaling |
| 11 to 17 Jan | 9 and 10: gateway, LangGraph | System design mock: LLM gateway and router. Rate limiter |
| 18 to 24 Jan | 11 and 12: gated rollouts, write-up | Project deep-dive story, told in ten minutes |

**Time per day**

- **Weeks 1 and 2:** about one hour a day, so the Cast AI preparation keeps priority.
- **Weeks 3 to 6:** two hours a day if no interview loop is running.

**If an interview comes early**

- Before a system design round on Kubernetes or model serving: read the "Read first" parts of steps 5, 6 and 9, even if you have not built them yet.
- Before live coding: finish step 2 and redo its loop from memory in 45 minutes.

## Results table

Fill in one row whenever a step produces new numbers. This table goes into the README at the end.

| Setup | From step | Accuracy | Average time per answer | Cost per correct answer |
| --- | --- | --- | --- | --- |
| One prompt, hosted model (Claude Haiku 5.5) | 1 | 60.4% (302/500) | 5.1 s | $0.0016 |
| Agent with tools, hosted model (Claude Haiku 5.5) | 2 | 75.8% (379/500) | 9.6 s | $0.0029 |
| Agent with schema search (k=10), hosted model (Claude Haiku 5.5) | 3 | 75.4% (377/500) | 9.7 s | $0.0032 |
| Agent, small self-hosted model on CPU | 6 |  |  |  |
| Agent, larger self-hosted model on GPU | 8 |  |  |  |
| Agent with cheapest-first escalation | 9 |  |  |  |
| LangGraph runner, same routing | 10 |  |  |  |

Early preview from step 1 (one prompt, local Ollama on the M2 Max, partial runs, so small samples). Redo properly in step 6:

| Setup | Questions | Accuracy | Average time per answer | Same questions on Haiku |
| --- | --- | --- | --- | --- |
| qwen2.5:7b | first 62 | 3% (2/62) | 14.5 s | n/a |
| qwen3.8:27b, thinking on | first 15 | 40% (6/15) | 70 s | 60% (9/15) |
| qwen3.8:27b, thinking off | first 15 | 27% (4/15) | 39 s | 60% (9/15) |

Data: BIRD "Mini-Dev 1024" (2026-10 release); 460 of 500 questions are "challenging".

## Checklist

- [x] Step 1: Data and a baseline score
- [ ] Step 2: The agent loop with database tools
- [ ] Step 3: Finding the right tables (RAG)
- [ ] Step 4: Run journal, cost and the chat UI
- [ ] Step 5: Move everything into a local cluster
- [ ] Step 6: Your first self-hosted model
- [ ] Step 7: Helm, dashboards and evals as cluster jobs
- [ ] Step 8: A GPU, vLLM and scaling
- [ ] Step 9: The gateway
- [ ] Step 10: The same agent in LangGraph
- [ ] Step 11: Rollouts gated by evals
- [ ] Step 12: Write-up, MCP add-on and demo

## Open questions

- Does your Windows PC have an Nvidia GPU, and how much memory? If yes, step 8 can run at home and the cloud node becomes optional.
- What is the project called?
- BIRD's data is under CC BY-SA 4.0, so the repository links to the dataset and credits it; it does not copy the databases in.

## Sources

- [BIRD benchmark and Mini-Dev](https://bird-bench.github.io)
- [vLLM production stack on Kubernetes](https://docs.vllm.ai/en/latest/deployment/integrations/production-stack.html)
- [Serving models on Kubernetes without a GPU, with Ollama](https://perfectscale.io/blog/llms-without-gpus)
- [LangGraph.js v1 release notes](https://docs.langchain.com/oss/javascript/releases/langgraph-v1)
