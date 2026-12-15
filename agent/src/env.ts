import { existsSync } from "node:fs";
import { resolve } from "node:path";

// The repo-root .env holds OPEN_ROUTER_API_KEY and DATABASE_URL (shared with the Python evals).
export function loadRepoEnv(): void {
  const envFile = resolve(import.meta.dirname, "../../.env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is not set (see .env.example)`);
    process.exit(1);
  }
  return v;
}

export const LLM_BASE_URL = () => process.env.LLM_BASE_URL ?? "https://openrouter.ai/api/v1";
// Embeddings can come from a different server than chat (e.g. a local Ollama), so separate knobs.
export const EMBEDDING_BASE_URL = () => process.env.EMBEDDING_BASE_URL ?? LLM_BASE_URL();
export const EMBEDDING_MODEL = () => process.env.EMBEDDING_MODEL ?? "openai/text-embedding-3-small";
