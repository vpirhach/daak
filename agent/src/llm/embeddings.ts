import { LlmError } from "./client.ts";

export interface EmbeddingResult {
  vectors: number[][]; // same order as the input texts
  tokens: number;
  costUsd: number;
}

// The indexer and search_schema only know this interface, so tests use a fake and a local
// embedding server (Ollama, vLLM) is a base-URL change.
export interface EmbeddingClient {
  readonly model: string;
  embed(texts: string[]): Promise<EmbeddingResult>;
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

export class OpenAiCompatibleEmbeddings implements EmbeddingClient {
  constructor(
    private baseUrl: string,
    private apiKey: string,
    readonly model: string,
    private batchSize = 256,
    private timeoutMs = 60_000,
    private maxRetries = 2,
  ) {}

  async embed(texts: string[]): Promise<EmbeddingResult> {
    const out: EmbeddingResult = { vectors: [], tokens: 0, costUsd: 0 };
    for (let i = 0; i < texts.length; i += this.batchSize) {
      const batch = await this.embedBatch(texts.slice(i, i + this.batchSize));
      out.vectors.push(...batch.vectors);
      out.tokens += batch.tokens;
      out.costUsd += batch.costUsd;
    }
    return out;
  }

  private async embedBatch(input: string[]): Promise<EmbeddingResult> {
    const body = JSON.stringify({ model: this.model, input });
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}/embeddings`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        if (attempt < this.maxRetries) continue;
        throw new LlmError(`embedding request failed: ${(e as Error).message}`);
      }
      if (!res.ok) {
        if (RETRYABLE.has(res.status) && attempt < this.maxRetries) {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          continue;
        }
        throw new LlmError(`embeddings HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`);
      }

      const data = (await res.json()) as {
        data?: { index: number; embedding: number[] }[];
        usage?: { prompt_tokens?: number; cost?: number };
        error?: { message: string };
      };
      if (!data.data || data.data.length !== input.length) {
        throw new LlmError(`expected ${input.length} embeddings: ${data.error?.message ?? "got a different count"}`);
      }
      // REVIEW: each embedding carries the index of its input. Sort by it instead of trusting
      // the array order: a swapped pair would silently attach one column's vector to another.
      const vectors = [...data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      return { vectors, tokens: data.usage?.prompt_tokens ?? 0, costUsd: data.usage?.cost ?? 0 };
    }
  }
}
