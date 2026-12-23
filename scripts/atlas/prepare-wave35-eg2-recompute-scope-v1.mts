import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { bindEg2RecomputeScopeV1 } from './lib/eg2-recompute-scope-v1.mjs';
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const planBytes = readFileSync('.tmp/review/wave35-eg2-fp32-recovery-plan-v1.json');
const plan = JSON.parse(planBytes.toString('utf8'));
const priorBytes = readFileSync('.tmp/review/wave35-eg2-packet-binding-readonly-v13.json');
if (sha(priorBytes) !== plan.inputSha256) throw Error('EG2_RECOMPUTE_PRIOR_RECEIPT_MISMATCH');
const prior = JSON.parse(priorBytes.toString('utf8'));
const proposals = plan.proposals.filter((p: any) => p.action === 'SEARCH_ORIGINAL_ARTIFACT_THEN_REQUEST_SCOPED_RECOMPUTE');
if (proposals.length !== 7 || new Set(proposals.map((p: any) => p.chunkRowId)).size !== 7)
  throw Error('EG2_RECOMPUTE_SCOPE_INVALID');
const output = process.argv[2];
if (!output) throw Error('NEW_OUTPUT_PATH_REQUIRED');
const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv()), max: 1, connectionTimeoutMillis: 5000 });
try {
  const client = await pool.connect();
  let rows;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout='15s'");
    rows = (await client.query(`SELECT DISTINCT c.id::text AS "chunkRowId", c.chunk_id AS "canonicalChunkId",
      l.packet_key AS "packetKey", c.source_ref AS "sourceRef", c.source_revision AS "sourceRevision",
      c.workspace_revision AS "workspaceRevision", c.content AS "chunkContent",
      p.lineage_binding_checksum AS "bindingChecksum"
      FROM public.codebase_chunk_index c
      JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id AND l.canonical_chunk_id=c.chunk_id
        AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision
      JOIN public.atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=l.source_ref
        AND p.source_revision=l.source_revision AND p.workspace_revision_key=c.workspace_revision
        AND p.lineage_binding_checksum=c.lineage_binding_checksum
      WHERE c.id=ANY($1::uuid[]) AND l.revision_status='PROVEN'
        AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
        AND coalesce(l.lineage_producer_revision,'') <> ''
        AND EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b WHERE b.repo_id='deeds-web-app'
          AND b.workspace_revision=c.workspace_revision AND b.canonical_source_ref=c.source_ref
          AND b.source_revision=c.source_revision AND b.content_digest=c.file_content_hash)
      ORDER BY c.id::text LIMIT 8`, [proposals.map((p: any) => p.chunkRowId)])).rows;
  } finally { try { await client.query('ROLLBACK'); } finally { client.release(); } }
  if (rows.length !== proposals.length) throw Error('EG2_RECOMPUTE_SOURCE_COUNT_MISMATCH');
  const scope = proposals.map((p: any) => {
    const matches = rows.filter((r: any) => r.chunkRowId === p.chunkRowId);
    if (matches.length !== 1) throw Error('EG2_RECOMPUTE_SOURCE_NOT_UNIQUE');
    const row = matches[0];
    const evidence = prior.results.filter((r: any) => r.chunkRowId === p.chunkRowId);
    if (evidence.length !== 1 || sha(readFileSync(row.sourceRef)) !== p.sourceRevision.replace(/^sha256:/, ''))
      throw Error('EG2_RECOMPUTE_SOURCE_BYTES_MISMATCH');
    return bindEg2RecomputeScopeV1(p, row, encodeRetrievalDocument(row.chunkContent, row.sourceRef).formattedText,
      evidence[0].receiptIdentity);
  });
  const result = { schema: 'atlas.wave35.eg2-recompute-scope.v1', planSha256: sha(planBytes),
    priorReadbackSha256: sha(priorBytes),
    scope, excluded: plan.proposals.filter((p: any) => !proposals.includes(p)).map((p: any) =>
      ({ chunkRowId: p.chunkRowId, reason: p.classification })),
    executionAuthorized: false, writeAuthorized: false, gpuExecuted: false };
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ scoped: scope.length, excluded: result.excluded.length, writes: 0 }));
} finally { await pool.end(); }
