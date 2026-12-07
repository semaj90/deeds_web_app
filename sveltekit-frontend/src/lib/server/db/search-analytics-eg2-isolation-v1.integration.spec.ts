// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { ENV } from '$lib/server/env.server.js';

const enabled = process.env.ATLAS_SEARCH_ANALYTICS_SCRATCH_REHEARSAL === '1';
const scratchDatabase = 'legal_ai_live_integration_scratch';

describe.skipIf(!enabled)('search analytics EG2 identity DDL rollback rehearsal', () => {
  it('applies the candidate DDL on local PG18 scratch, verifies columns/indexes, and rolls back', async () => {
    const connectionUrl = new URL(ENV.DATABASE_URL);
    if (!['127.0.0.1', 'localhost'].includes(connectionUrl.hostname) ||
        (connectionUrl.port && connectionUrl.port !== '5434')) {
      throw new Error('SCRATCH_DATABASE_MUST_BE_LOCAL_PG18');
    }
    connectionUrl.pathname = `/${scratchDatabase}`;
    const client = new Client({ connectionString: connectionUrl.toString() });
    let transactionStarted = false;

    try {
      await client.connect();
      const identity = await client.query<{
        database_name: string;
        server_version: string;
      }>(`SELECT current_database() AS database_name, current_setting('server_version') AS server_version`);
      expect(identity.rows[0]).toMatchObject({
        database_name: scratchDatabase,
        server_version: expect.stringMatching(/^18\./),
      });

      const tables = await client.query<{ table_name: string; present: boolean }>(`
        SELECT t.table_name, to_regclass('public.' || t.table_name) IS NOT NULL AS present
        FROM unnest(ARRAY['chunk_hit_log','rag_query_log','qlora_examples']) AS t(table_name)
      `);
      expect(tables.rows).toHaveLength(3);
      expect(tables.rows.every((row) => row.present)).toBe(true);

      const before = await client.query<{ representation_columns: number }>(`
        SELECT COUNT(*)::int AS representation_columns
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('chunk_hit_log','rag_query_log','qlora_examples')
          AND column_name IN ('representation_id','model_revision')
      `);
      const beforeCount = before.rows[0]?.representation_columns ?? 0;

      await client.query('BEGIN');
      transactionStarted = true;
      const migration = await readFile(resolve(
        process.cwd(),
        'drizzle/manual/20261206_search_analytics_eg2_isolation_v1.sql',
      ), 'utf8');
      await client.query(migration);

      const columns = await client.query<{ table_name: string; column_name: string; is_nullable: string }>(`
        SELECT table_name, column_name, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('chunk_hit_log','rag_query_log','qlora_examples')
          AND column_name IN ('representation_id','model_revision')
        ORDER BY table_name, column_name
      `);
      expect(columns.rows).toHaveLength(6);
      expect(columns.rows.every((column) => column.is_nullable === 'YES')).toBe(true);

      const indexes = await client.query<{ indexname: string; indexdef: string }>(`
        SELECT indexname, indexdef FROM pg_indexes
        WHERE schemaname = 'public'
          AND indexname IN ('chunk_hit_representation_idx','rag_query_log_rep_created_idx','qlora_examples_rep_created_idx')
        ORDER BY indexname
      `);
      expect(indexes.rows).toHaveLength(3);
      for (const row of indexes.rows) {
        expect(row.indexdef).toMatch(/\(representation_id, model_revision, (hit_at|created_at)\)/);
      }

      await client.query('ROLLBACK');
      transactionStarted = false;
      const afterRollback = await client.query<{ representation_columns: number }>(`
        SELECT COUNT(*)::int AS representation_columns
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('chunk_hit_log','rag_query_log','qlora_examples')
          AND column_name IN ('representation_id','model_revision')
      `);
      expect(afterRollback.rows[0]?.representation_columns).toBe(beforeCount);
    } finally {
      if (transactionStarted) await client.query('ROLLBACK').catch(() => undefined);
      await client.end().catch(() => undefined);
    }
  });
});
