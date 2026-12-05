#!/usr/bin/env node
/**
 * Read-Only PG18 Summary Upsert & July 2026 Timestamp Audit (v1)
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const root = process.cwd();
const outPath = path.resolve(root, '.tmp/atlas/pg18-july-summaries-audit-v1.json');
const databaseUrl = process.env.ATLAS_DATABASE_URL ?? 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';

const pool = new pg.Pool({ connectionString: databaseUrl });
try {
  const tablesRes = await pool.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND (table_name LIKE '%summar%' OR table_name IN ('atlas_packets', 'codebase_chunk_index'))
    ORDER BY table_name
  `);
  const tables = tablesRes.rows.map((r) => r.table_name);

  const atlasPackets = await pool.query(`
    SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE summary IS NOT NULL AND length(trim(summary)) > 0)::int AS non_empty_summary,
      count(*) FILTER (WHERE updated_at >= '2026-07-01' AND updated_at < '2026-08-01')::int AS updated_july_2026,
      count(*) FILTER (WHERE created_at >= '2026-07-01' AND created_at < '2026-08-01')::int AS created_july_2026,
      min(updated_at)::text AS min_updated_at,
      max(updated_at)::text AS max_updated_at
    FROM public.atlas_packets
  `);

  let embeddedSummaries = null;
  if (tables.includes('embedded_summaries')) {
    const esRes = await pool.query(`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE summary_text IS NOT NULL AND length(trim(summary_text)) > 0)::int AS non_empty_summary,
        count(*) FILTER (WHERE created_at >= '2026-07-01' AND created_at < '2026-08-01')::int AS created_july_2026,
        min(created_at)::text AS min_created_at,
        max(created_at)::text AS max_created_at
      FROM public.embedded_summaries
    `).catch(async () => {
      const c = await pool.query(`SELECT count(*)::int AS total FROM public.embedded_summaries`);
      return { rows: [c.rows[0]] };
    });
    embeddedSummaries = esRes.rows[0];
  }

  let codebaseChunkIndex = null;
  if (tables.includes('codebase_chunk_index')) {
    const ccRes = await pool.query(`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE summary IS NOT NULL AND length(trim(summary)) > 0)::int AS non_empty_summary,
        count(*) FILTER (WHERE summary_embedding IS NOT NULL)::int AS with_summary_embedding,
        count(*) FILTER (WHERE updated_at >= '2026-07-01' AND updated_at < '2026-08-01')::int AS updated_july_2026,
        min(updated_at)::text AS min_updated_at,
        max(updated_at)::text AS max_updated_at
      FROM public.codebase_chunk_index
    `).catch(async () => {
      const c = await pool.query(`SELECT count(*)::int AS total FROM public.codebase_chunk_index`);
      return { rows: [c.rows[0]] };
    });
    codebaseChunkIndex = ccRes.rows[0];
  }

  const report = {
    schema: 'atlas.pg18-july-summaries-audit.v1',
    canonicalAuthority: false,
    writesPerformed: false,
    summaryTablesFound: tables,
    atlasPackets: atlasPackets.rows[0],
    embeddedSummaries,
    codebaseChunkIndex,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await pool.end();
}
