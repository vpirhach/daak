import type { EmbeddingClient } from "../llm/embeddings.ts";
import type { SchemaStore, SearchHit } from "./store.ts";

// What search_schema and POST /search_schema need. Tests pass a fake; no Postgres, no network.
export interface SchemaSearcher {
  readonly model: string;
  search(dbId: string, query: string, k: number): Promise<SearchHit[]>;
}

export class PgSchemaSearcher implements SchemaSearcher {
  constructor(
    private embeddings: EmbeddingClient,
    private store: SchemaStore,
  ) {}

  get model(): string {
    return this.embeddings.model;
  }

  async search(dbId: string, query: string, k: number): Promise<SearchHit[]> {
    // REVIEW: the query must be embedded with the SAME model as the documents: vectors from two
    // models live in unrelated spaces, and comparing them gives confident nonsense. The store
    // filters by model for that reason. The cost of one query embedding (~30 tokens, about
    // $0.0000006) is not added to the run's cost.
    const { vectors } = await this.embeddings.embed([query]);
    return this.store.search(this.embeddings.model, dbId, vectors[0]!, k);
  }
}
