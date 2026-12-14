"""One client for local (Ollama) and hosted (OpenRouter) models."""

import os
import time
from dataclasses import dataclass

from dotenv import load_dotenv
from openai import OpenAI

from daak_evals.data import REPO_ROOT

load_dotenv(REPO_ROOT / ".env")

# REVIEW: both backends speak the same OpenAI-compatible chat API, so switching between a
# model on your laptop and a hosted one is only a different base_url and key. This is the
# idea the step 9 gateway is built on: callers see one API, the gateway picks the backend.
BACKENDS = {
    "ollama": {
        "base_url": os.getenv("OLLAMA_BASE_URL", "http://localhost:11434/v1"),
        "api_key_env": None,  # Ollama ignores the key, but the client requires one
    },
    "openrouter": {
        "base_url": "https://openrouter.ai/api/v1",
        "api_key_env": "OPEN_ROUTER_API_KEY",
    },
}


@dataclass
class Completion:
    text: str
    prompt_tokens: int
    completion_tokens: int
    cost_usd: float  # 0 for local models: no bill, but you pay in latency and hardware
    latency_s: float


class LlmClient:
    def __init__(self, backend: str, model: str, think: bool = True):
        cfg = BACKENDS[backend]
        key = os.environ[cfg["api_key_env"]] if cfg["api_key_env"] else "ollama"
        self.backend = backend
        self.model = model
        self.think = think
        # Local models can take minutes on a long prompt; hosted ones are fast.
        self.client = OpenAI(base_url=cfg["base_url"], api_key=key, timeout=600, max_retries=2)

    def complete(self, prompt: str) -> Completion:
        extra = {}
        if self.backend == "openrouter":
            # REVIEW: OpenRouter reports the exact charge for each request when asked. That's
            # more reliable than tokens × list price, because prices differ by provider and
            # cached prompts are discounted.
            extra["usage"] = {"include": True}
        if not self.think:
            # REVIEW: reasoning models (qwen3.x) write a hidden "thinking" section before the answer,
            # often thousands of tokens. On a laptop that's most of the latency. "none" switches it
            # off (Ollama maps it to its `think: false` option). The prompt still asks the model to
            # reason step by step in its visible reply, so it isn't answering blind, just shorter.
            extra["reasoning_effort"] = "none"

        start = time.monotonic()
        resp = self.client.chat.completions.create(
            model=self.model,
            messages=[{"role": "user", "content": prompt}],
            temperature=0,  # REVIEW: makes runs (mostly) repeatable, so score changes come from code, not luck
            extra_body=extra or None,
        )
        latency = time.monotonic() - start

        usage = resp.usage
        cost = (usage.model_extra or {}).get("cost") if usage else None
        return Completion(
            text=resp.choices[0].message.content or "",
            prompt_tokens=usage.prompt_tokens if usage else 0,
            completion_tokens=usage.completion_tokens if usage else 0,
            cost_usd=float(cost or 0.0),
            latency_s=latency,
        )
