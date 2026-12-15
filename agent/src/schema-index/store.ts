import pg from "pg";
import type { ColumnDoc } from "./documents.ts";

export interface SearchHit {
  table: string;
  column: string;
  type: string;
  description: string;
  values: string;
  distance: number; // cosine distance: 0 = same direction, 2 = opposite
}

// pgvector takes vectors as text like '[0.1,0.2,...]' and we cast with ::vector.
const toVector = (v: number[]) => `[${v.join(",")}]`;

export class SchemaStore {
  constructor(private pool: pg.Pool) {}

  static connect(databaseUrl: string): SchemaStore {
    return new SchemaStore(new pg.Pool({ connectionString: databaseUrl, max: 8 }));
  }

  async ensureSchema(): Promise<void> {
    // REVIEW: `vector` with no size accepts any dimension, so rows from different embedding
    // models can share the table (each search filters by model). The price: an HNSW index needs a
    // fixed size like vector(1536). We don't build one (see search below), so we pay nothing yet.
    await this.pool.query(`
      CREATE EXTENSION IF NOT EXISTS vector;
      CREATE TABLE IF NOT EXISTS schema_columns (
        id          bigserial PRIMARY KEY,
        model       text NOT NULL,
        db_id       text NOT NULL,
        table_name  text NOT NULL,
        column_name text NOT NULL,
        type        text NOT NULL,
        description text NOT NULL,
        value_notes text NOT NULL,
        content     text NOT NULL,
        embedding   vector NOT NULL,
        UNIQUE (model, db_id, table_name, column_name)
      );
      CREATE INDEX IF NOT EXISTS schema_columns_db ON schema_columns (model, db_id);
    `);
  }

  // Swap one database's documents for a fresh set. Inside a transaction, so a search that runs
  // mid-reindex sees either all the old rows or all the new ones, never a half-empty index.
  async replaceDb(model: string, dbId: string, docs: ColumnDoc[], vectors: number[][]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM schema_columns WHERE model = $1 AND db_id = $2", [model, dbId]);
      for (const [i, d] of docs.entries()) {
        await client.query(
          `INSERT INTO schema_columns
             (model, db_id, table_name, column_name, type, description, value_notes, content, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector)`,
          [model, dbId, d.table, d.column, d.type, d.description, d.values, d.content, toVector(vectors[i]!)],
        );
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  async search(model: string, dbId: string, vector: number[], k: number): Promise<SearchHit[]> {
    // REVIEW: `<=>` is pgvector's cosine-distance operator; ORDER BY it + LIMIT k is the whole
    // nearest-neighbour search. With no vector index this is an exact scan of one database's
    // ~70 rows (all of BIRD is ~800), well under a millisecond. An approximate index (HNSW) would
    // only pay off at ~100k rows, and it filters by db_id AFTER walking the graph, so a filtered
    // query can quietly return fewer than k rows unless iterative scans are switched on.
    const { rows } = await this.pool.query(
      `SELECT table_name, column_name, type, description, value_notes,
              embedding <=> $1::vector AS distance
         FROM schema_columns
        WHERE model = $2 AND db_id = $3
        ORDER BY distance
        LIMIT $4`,
      [toVector(vector), model, dbId, k],
    );
    return rows.map((r) => ({
      table: r.table_name,
      column: r.column_name,
      type: r.type,
      description: r.description,
      values: r.value_notes,
      distance: Number(r.distance),
    }));
  }

  async countDocs(model: string): Promise<number> {
    const { rows } = await this.pool.query("SELECT count(*)::int AS n FROM schema_columns WHERE model = $1", [model]);
    return rows[0].n;
  }

  close(): Promise<void> {
    return this.pool.end();
  }
}
