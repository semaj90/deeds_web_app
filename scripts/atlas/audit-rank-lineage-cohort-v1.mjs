import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const workspace = process.argv[2];
const repo = process.argv[3];
const limit = Number(process.argv[4] ?? 64);
const offset = Number(process.argv[5] ?? 0);
if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '') || !repo || !Number.isInteger(limit) || limit < 1 || limit > 256 || !Number.isSafeInteger(offset) || offset < 0) {
  throw new Error('USAGE: node audit-rank-lineage-cohort-v1.mjs <workspace-sha256> <repo-id> [limit:1-256]');
}
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 15000 });
try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result = await client.query(`
    WITH sources AS MATERIALIZED (
      SELECT DISTINCT b.canonical_source_ref, b.source_revision FROM public.atlas_workspace_source_bindings b
      JOIN public.codebase_chunk_index c ON c.workspace_revision = b.workspace_revision
        AND c.source_ref = b.canonical_source_ref AND c.source_revision = b.source_revision
      WHERE b.workspace_revision = $1 AND b.repo_id = $2 AND c.chunk_id LIKE 'fullrepo:%'
        AND b.binding_checksum IS NOT NULL AND b.producer_revision IS NOT NULL
      ORDER BY b.canonical_source_ref, b.source_revision LIMIT $3 OFFSET $4
    ), cohort AS MATERIALIZED (
      SELECT chosen.id, chosen.chunk_id, chosen.source_ref, chosen.source_revision, chosen.workspace_revision,
             chosen.file_content_hash, chosen.content_hash, chosen.lineage_binding_checksum,
             chosen.lineage_producer_revision, chosen.representation_revision, chosen.bytes
      FROM sources s CROSS JOIN LATERAL (
        SELECT c.*, octet_length(c.content) AS bytes FROM public.codebase_chunk_index c
        WHERE c.workspace_revision = $1 AND c.source_ref = s.canonical_source_ref
          AND c.source_revision = s.source_revision AND c.chunk_id LIKE 'fullrepo:%'
        ORDER BY c.chunk_id, c.id LIMIT 1
      ) chosen ORDER BY source_ref, chunk_id, id LIMIT $3
    )
    SELECT c.chunk_id, c.source_ref, c.source_revision, c.workspace_revision, c.bytes,
      (SELECT count(*)::int FROM public.atlas_packet_chunk_lineage l
       WHERE l.chunk_row_id = c.id AND l.canonical_chunk_id = c.chunk_id
         AND l.source_ref = c.source_ref AND l.source_revision = c.source_revision
         AND l.revision_status = 'PROVEN'
         AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
         AND coalesce(l.lineage_producer_revision, '') <> ''
         AND EXISTS (SELECT 1 FROM public.atlas_packets p WHERE p.packet_key = l.packet_key
           AND p.source_ref = l.source_ref AND p.source_revision = l.source_revision
           AND p.workspace_revision_key = c.workspace_revision
           AND p.lineage_binding_checksum = c.lineage_binding_checksum)) AS lineage_matches,
      (SELECT jsonb_agg(DISTINCT jsonb_build_array(l.membership_status, l.revision_status,
         l.source_ref = c.source_ref, l.source_revision = c.source_revision,
         l.canonical_chunk_id = c.chunk_id)) FROM public.atlas_packet_chunk_lineage l
       WHERE l.chunk_row_id = c.id) AS lineage_observed,
      (SELECT jsonb_agg(DISTINCT jsonb_build_array(b.repo_id, b.source_revision = c.source_revision,
         b.content_digest = c.file_content_hash, b.binding_checksum IS NOT NULL,
         b.producer_revision IS NOT NULL)) FROM public.atlas_workspace_source_bindings b
       WHERE b.workspace_revision = c.workspace_revision AND b.canonical_source_ref = c.source_ref) AS binding_observed,
      (SELECT count(*)::int FROM public.atlas_workspace_source_bindings b
       WHERE b.repo_id = $2 AND b.workspace_revision = c.workspace_revision
         AND b.canonical_source_ref = c.source_ref AND b.source_revision = c.source_revision
         AND b.binding_checksum IS NOT NULL AND b.producer_revision IS NOT NULL) AS binding_matches,
      EXISTS(SELECT 1 FROM public.codebase_chunk_eg2_embeddings e WHERE e.source_id = c.id
        AND e.content_hash = c.content_hash AND e.embedding_fp32 IS NOT NULL
        AND e.input_sha256 IS NOT NULL AND e.model_revision IS NOT NULL
        AND e.representation_id IS NOT NULL AND e.input_truncated IS FALSE) AS eg2_metadata_present
    FROM cohort c ORDER BY c.chunk_id, c.id`, [workspace, repo, limit, offset]);
  const rows = result.rows;
  console.log(JSON.stringify({ schema: 'atlas.rank-lineage-cohort.v1', mode: 'READ_ONLY',
    workspace, repo, limit, rows, counts: { total: rows.length,
      uniqueLineage: rows.filter(r => r.lineage_matches === 1).length,
      uniqueBinding: rows.filter(r => r.binding_matches === 1).length,
      eg2MetadataPresent: rows.filter(r => r.eg2_metadata_present).length },
    note: 'Metadata presence is diagnostic. Query-dependent scores and model/input parity require independent verification.',
    writesPerformed: false, productionAdmission: false }, null, 2));
  await client.query('ROLLBACK');
} finally { await client.end(); }
