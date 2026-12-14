import type { AssistantMessage, ChatMessage, ChatResponse, ToolSpec } from "./types.ts";

// The agent loop only knows this interface. Tests plug in a scripted fake; step 9 plugs in
// the gateway. Nothing else in the agent talks HTTP to a model.
export interface LlmClient {
  chat(model: string, messages: ChatMessage[], tools: ToolSpec[]): Promise<ChatResponse>;
}

export class LlmError extends Error {}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

export class OpenAiCompatibleClient implements LlmClient {
  constructor(
    private baseUrl: string,
    private apiKey: string,
    private timeoutMs = 120_000,
    private maxRetries = 2,
  ) {}

  async chat(model: string, messages: ChatMessage[], tools: ToolSpec[]): Promise<ChatResponse> {
    const body = JSON.stringify({
      model,
      messages,
      tools,
      temperature: 0, // same as the baseline: score changes should come from code, not luck
    });

    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        if (attempt < this.maxRetries) continue; // network blip or timeout
        throw new LlmError(`request failed: ${(e as Error).message}`);
      }

      if (!res.ok) {
        if (RETRYABLE.has(res.status) && attempt < this.maxRetries) {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt)); // 1 s, 2 s backoff
          continue;
        }
        throw new LlmError(`HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`);
      }

      const data = (await res.json()) as {
        choices?: { message: AssistantMessage }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
        error?: { message: string };
      };
      // OpenRouter can answer 200 with an error object when the upstream provider fails.
      const message = data.choices?.[0]?.message;
      if (!message) throw new LlmError(`no choices in response: ${data.error?.message ?? "unknown"}`);

      return {
        message: { role: "assistant", content: message.content ?? null, tool_calls: message.tool_calls },
        usage: {
          promptTokens: data.usage?.prompt_tokens ?? 0,
          completionTokens: data.usage?.completion_tokens ?? 0,
          // OpenRouter puts the exact charge in usage.cost on every response; local models have none.
          costUsd: data.usage?.cost ?? 0,
        },
      };
    }
  }
}
