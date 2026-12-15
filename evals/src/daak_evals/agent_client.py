"""Ask the TypeScript agent service (agent/, POST /ask) to answer a BIRD question."""

import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass

from daak_evals.data import Question


@dataclass
class AgentReply:
    sql: str
    answer: str
    stop_reason: str
    error: str | None
    turns: int
    prompt_tokens: int
    completion_tokens: int
    cost_usd: float
    latency_s: float  # the whole agent run, all turns and tool calls, as the user would wait
    raw: dict  # the full response, including the step-by-step trace


class AgentClient:
    def __init__(self, url: str, model: str, timeout_s: float = 600):
        self.base = url.rstrip("/")
        self.url = self.base + "/ask"
        self.model = model
        self.timeout_s = timeout_s

    def config(self) -> dict:
        """What /healthz reports: toolset, k, embedding model. Used to name result files."""
        with urllib.request.urlopen(self.base + "/healthz", timeout=10) as resp:
            return json.load(resp)

    def search(self, db_id: str, query: str, k: int) -> list[dict]:
        """The agent's schema search on its own, no model involved (POST /search_schema)."""
        req = _json_request(self.base + "/search_schema", {"db_id": db_id, "query": query, "k": k})
        with urllib.request.urlopen(req, timeout=60) as resp:
            return json.load(resp)["hits"]

    def ask(self, q: Question) -> AgentReply:
        body = {"question": q.question, "db_id": q.db_id, "model": self.model}
        if q.evidence:
            body["evidence"] = q.evidence
        req = _json_request(self.url, body)
        start = time.monotonic()
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_s) as resp:
                data = json.load(resp)
        except urllib.error.HTTPError as e:
            # REVIEW: a 502 means the model call failed mid-run. The body still has the tokens
            # and cost spent up to then; we keep them so the run's total cost stays honest.
            # Any other status (400, 500) is a bug on our side: raise so it shows up loudly.
            if e.code != 502:
                raise RuntimeError(f"agent HTTP {e.code}: {e.read().decode()[:300]}") from e
            data = json.load(e)
        latency = time.monotonic() - start

        usage = data.get("usage", {})
        return AgentReply(
            sql=data.get("sql", ""),
            answer=data.get("answer", ""),
            stop_reason=data.get("stop_reason", ""),
            error=data.get("error"),
            turns=data.get("turns", 0),
            prompt_tokens=usage.get("prompt_tokens", 0),
            completion_tokens=usage.get("completion_tokens", 0),
            cost_usd=usage.get("cost_usd", 0.0),
            latency_s=latency,
            raw=data,
        )


def _json_request(url: str, body: dict) -> urllib.request.Request:
    return urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
