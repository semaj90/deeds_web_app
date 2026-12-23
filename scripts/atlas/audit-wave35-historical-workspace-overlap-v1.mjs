import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { classifyWorkspaceOverlapV1 } from './lib/wave35-workspace-overlap-disposition-v1.mjs';

// Read-only inventory. Equal source revisions do not authorize workspace rebinding.
const workspace = process.argv[2];
const repo = process.argv[3];
if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '') || !repo) throw Error('SCOPE_REQUIRED');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 30000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS db, current_setting('transaction_read_only') AS ro")).rows[0];
  if (identity.db !== 'legal_ai_db' || identity.ro !== 'on') throw Error('READ_ONLY_DATABASE_REQUIRED');
  const candidates = (await db.query(`WITH bindings AS MATERIALIZED (
    SELECT canonical_source_ref, source_revision, workspace_revision, binding_checksum, content_digest, producer_revision
    FROM public.atlas_workspace_source_bindings WHERE repo_id=$2 AND workspace_revision=$1
      AND binding_checksum IS NOT NULL ORDER BY canonical_source_ref, source_revision LIMIT 128
  ), packets AS MATERIALIZED (
    SELECT DISTINCT p.packet_key,p.workspace_revision_key,p.source_ref,p.source_revision,p.lineage_binding_checksum
    FROM bindings b JOIN public.atlas_packets p ON p.source_ref=b.canonical_source_ref
      AND p.source_revision=b.source_revision
      AND regexp_replace(b.content_digest, '^sha256:', '')=regexp_replace(p.source_revision, '^sha256:', '')
    WHERE b.producer_revision IS NOT NULL ORDER BY p.packet_key LIMIT 128
  ), matches AS MATERIALIZED (
    SELECT p.packet_key, p.source_ref, p.source_revision, p.workspace_revision_key AS packet_workspace,
      EXISTS (SELECT 1 FROM public.codebase_chunk_index c WHERE c.source_ref=p.source_ref
        AND c.source_revision=p.source_revision AND c.workspace_revision=p.workspace_revision_key
        AND c.lineage_binding_checksum=p.lineage_binding_checksum) AS historical_chunk,
      EXISTS (SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key) AS has_lineage
    FROM packets p
  ) SELECT * FROM matches ORDER BY packet_key`, [workspace, repo])).rows;
  const refs = [...new Set(candidates.map(row => row.source_ref))];
  const chunks = refs.length ? (await db.query(`SELECT id::text,chunk_id,source_ref,source_revision,
    workspace_revision,representation_revision,content FROM public.codebase_chunk_index
    WHERE source_ref=ANY($1::text[]) ORDER BY source_ref,id LIMIT 1025`, [refs])).rows : [];
  if (chunks.length > 1024) throw Error('CHUNK_SCOPE_LIMIT');
  await db.query('ROLLBACK');
  const rows = candidates.map(row => {
    let actualSourceRevision = null;
    let sourceBytes = null;
    try {
      sourceBytes = readContainedSourceBytesV1(REPO_ROOT, row.source_ref);
      actualSourceRevision = 'sha256:' + createHash('sha256')
        .update(sourceBytes).digest('hex');
    } catch { /* Missing or unsafe source paths remain unverified. */ }
    const sourceChunks = chunks.filter(c => c.source_ref === row.source_ref && c.source_revision === row.source_revision);
    const otherRevisionChunks = chunks.filter(c => c.source_ref === row.source_ref && c.source_revision !== row.source_revision);
    const chunkEvidence = sourceChunks.map(c => {
      const span = sourceBytes && actualSourceRevision === row.source_revision && typeof c.content === 'string'
        ? qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: c.content, sourceRef: row.source_ref }) : null;
      const verified = !!span && verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes,
        chunkBytes: Buffer.from(c.content), expectedSourceRef: row.source_ref,
        expectedSourceRevision: row.source_revision }).verified;
      return { chunkRowId: c.id, canonicalChunkId: c.chunk_id, workspaceRevision: c.workspace_revision,
        representationRevision: c.representation_revision, sourceSpanVerified: verified,
        span: verified ? { startByte: span.startByte, endByte: span.endByte, rawSpanSha256: span.rawSpanSha256 } : null };
    });
    return { ...row, actualSourceRevision, sourceBytesMatch: actualSourceRevision === row.source_revision,
      chunkEvidence, otherRevisionChunkCount: otherRevisionChunks.length,
      disposition: classifyWorkspaceOverlapV1({ sourceBytesPresent: !!sourceBytes,
        sourceRevisionMatches: actualSourceRevision === row.source_revision, chunkCount: sourceChunks.length,
        verifiedSpanCount: chunkEvidence.filter(c => c.sourceSpanVerified).length }),
      workspaceRelation: row.packet_workspace === workspace ? 'SAME_WORKSPACE' :
        row.packet_workspace ? 'HISTORICAL_WORKSPACE' : 'WORKSPACE_MISSING',
      rebindAuthorized: false };
  });
  const report = { schema: 'atlas.wave35.historical-workspace-overlap.v1', workspace, repo,
    rows, scope: 'First 128 ordered bindings and at most 128 matching packets; diagnostic sample',
    readOnly: true, canonicalAuthority: false,
    productionAdmission: false, trainingEligible: false };
  writeFileSync('.tmp/review/wave35-historical-workspace-overlap-v1.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ packets: rows.length, exactCurrentSource: rows.filter(r => r.sourceBytesMatch).length,
    historicalChunks: rows.filter(r => r.historical_chunk).length, existingLineage: rows.filter(r => r.has_lineage).length,
    sourceRevisionChunks: rows.reduce((n, r) => n + r.chunkEvidence.length, 0),
    otherRevisionChunks: rows.reduce((n, r) => n + r.otherRevisionChunkCount, 0),
    verifiedSpans: rows.reduce((n, r) => n + r.chunkEvidence.filter(c => c.sourceSpanVerified).length, 0) }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
