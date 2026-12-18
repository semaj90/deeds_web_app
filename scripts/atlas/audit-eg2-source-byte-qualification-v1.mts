import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, openSync, writeSync, closeSync } from 'node:fs';
import path from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1, verifyEg2BindingDerivedChunkProvenanceV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { validateCurrentSourceAuthorityInputsV1 } from './lib/current-source-lineage-readback-v1.mjs';
import { verifyPacketReviewScopeV1 } from './lib/packet-workspace-rebind-proposal-v1.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';

const arg = (name: string) => process.argv.slice(2).find(x => x.startsWith('--' + name + '='))?.slice(name.length + 3);
const limit = Number(arg('limit') ?? 256);
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000) throw new Error('INVALID_LIMIT');
const digest = (bytes: string | Uint8Array) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const admissionBytes = readFileSync(path.resolve(REPO_ROOT, arg('admission') ?? '.tmp/atlas/readmit-r5/admission.json'));
const admission = JSON.parse(admissionBytes.toString());
const preflightBytes = readFileSync(path.resolve(REPO_ROOT, arg('preflight') ?? '.tmp/atlas/readmit-r5/preflight.json'));
const manifestBytes = readFileSync(admission.manifestPath);
const manifestSha256 = digest(manifestBytes);
const manifest = JSON.parse(manifestBytes.toString());
const authority = validateCurrentSourceAuthorityInputsV1({ admission, preflight: JSON.parse(preflightBytes.toString()),
  manifest, admissionReceiptSha256: digest(admissionBytes),
  preflightSha256: digest(preflightBytes), manifestSha256 });
if (!authority.valid) throw new Error('SOURCE_AUTHORITY_INVALID:' + authority.reasons.join(','));
// Retain the frozen file map and only compare its exact chunk IDs to the separately admitted snapshot.
const planPath = arg('svelte-plan');
const scope = new Map<string, {chunkId:string;sourceRef:string;sourceRevision:string}>();
let frozenScope = null;
const sourceRows = new Map<string,any[]>();
if (planPath !== undefined) {
  const bytes = readFileSync(planPath);
  const plan = JSON.parse(bytes.toString());
  if (plan.schema !== 'atlas.svelte-chunk-recovery-plan.v1' || plan.writesPerformed !== false)
    throw Error('INVALID_FROZEN_PLAN');
  verifyPacketReviewScopeV1(plan,readFileSync(arg('cohort') ?? '.tmp/review/svelte-source-test-cohort-v1.json'));
  for (const row of plan.results.filter((r:any)=>r.disposition==='BIND')) {
    if (scope.has(row.id) || !row.id || !row.chunkId) throw Error('INVALID_FROZEN_CHUNK');
    scope.set(row.id,row);
  }
  if (!scope.size || scope.size>1000 || scope.size!==plan.counts.BIND) throw Error('FROZEN_SCOPE_INVALID');
  frozenScope = {planSha256:digest(bytes),workspaceRevision:plan.workspaceRevision,
    ordinalMapSha256:plan.ordinalMapSha256,requested:scope.size};
  for (const row of manifest.sources) if (row.repositoryId==='repo:root') {
    const key = row.sourceRef.toLowerCase();
    const entries = sourceRows.get(key) ?? [];
    entries.push(row);
    sourceRows.set(key,entries);
  }
}
const seen = new Set<string>();
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000, query_timeout: 65000, options: '-c default_transaction_read_only=on' });
const reasons: Record<string, number> = {};
const cache = new Map<string, Buffer>();
let cacheBytes = 0, checked = 0, verified = 0, exhausted = false;
let identity: unknown;
const rowsDigest = createHash('sha256');
const evidenceDigest = createHash('sha256');
// Optional proposal evidence stream. Exclusive creation prevents replacing prior receipts.
const evidencePath = arg('evidence');
const evidenceFd = evidencePath ? openSync(path.resolve(evidencePath), 'wx') : null;
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='60s'");
  const profile = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only, current_setting('server_version_num') AS version, current_user AS role")).rows[0];
  if (profile.read_only!=='on' || (frozenScope && (profile.database!=='legal_ai_db' || !profile.version.startsWith('18'))))
    throw Error('SOURCE_AUDIT_PROFILE_INVALID');
  identity = profile;
  await db.query(`DECLARE eg2_source_audit NO SCROLL CURSOR FOR
    WITH bound AS MATERIALIZED (
      SELECT l.chunk_row_id,l.source_ref,l.source_revision,l.canonical_chunk_id,count(DISTINCT l.id) AS n
      FROM public.atlas_workspace_source_bindings b JOIN public.atlas_packet_chunk_lineage l
        ON l.source_ref=b.canonical_source_ref AND l.source_revision=b.source_revision
      WHERE b.repo_id='deeds-web-app' AND b.workspace_revision=$1 AND l.revision_status='PROVEN'
        ${frozenScope ? 'AND l.chunk_row_id=ANY($2::uuid[])' : ''}
        AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
      GROUP BY l.chunk_row_id,l.source_ref,l.source_revision,l.canonical_chunk_id
    )
      SELECT c.id::text AS id,c.chunk_id,c.relative_path,c.source_ref,c.source_revision,c.workspace_revision,
        c.content,c.content_hash,c.file_content_hash,c.content_hash_scope,c.content_hash_algorithm,
        c.content_hash_length,c.content_hash_version,c.line_start,c.line_end,c.metadata->'source_span' AS source_span,
        b.canonical_source_ref,b.repo_id,b.workspace_revision AS binding_workspace_revision,
        b.source_revision AS binding_source_revision,b.content_digest,b.byte_length,b.binding_checksum,b.producer_revision,
        e.input_sha256,e.model_revision,e.representation_id
      FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id
      JOIN public.atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app' AND b.workspace_revision=$1
        AND b.canonical_source_ref=c.source_ref AND b.source_revision=c.source_revision
      JOIN bound l ON l.chunk_row_id=c.id AND l.source_ref=c.source_ref
        AND l.source_revision=c.source_revision AND l.canonical_chunk_id=c.chunk_id AND l.n=1
      WHERE e.representation_id='semantic_768_eg2_trt_rtx_v1'
        AND e.embedding_fp32 IS NOT NULL AND e.input_truncated IS FALSE
        AND e.content_hash=c.content_hash AND e.relative_path=c.relative_path
      ORDER BY c.id`, frozenScope ? [authority.workspaceRevision,[...scope.keys()]] : [authority.workspaceRevision]);
  while (checked < limit) {
    const { rows } = await db.query(`FETCH FORWARD ${Math.min(128, limit - checked)} FROM eg2_source_audit`);
    if (!rows.length) { exhausted = true; break; }
    for (const r of rows) {
      if (frozenScope && (!scope.has(r.id) || seen.has(r.id))) throw Error('FROZEN_CHUNK_CARDINALITY_DRIFT');
      if (frozenScope) seen.add(r.id);
      checked++;
      let proof: ReturnType<typeof verifyEg2BindingDerivedChunkProvenanceV1> | { verified: false; reasons: string[] };
      try {
        let bytes = cache.get(r.relative_path);
        if (!bytes) {
          bytes = readContainedSourceBytesV1(REPO_ROOT, r.relative_path);
          if (cacheBytes + bytes.length > 128 * 1024 * 1024 || cache.size >= 512) { cache.clear(); cacheBytes = 0; }
          if (bytes.length <= 128 * 1024 * 1024) { cache.set(r.relative_path, bytes); cacheBytes += bytes.length; }
        }
        const actualInputSha256 = digest(encodeRetrievalDocument(r.content, r.relative_path).formattedText).slice(7);
        proof = verifyEg2BindingDerivedChunkProvenanceV1({
          row: { relativePath: r.relative_path, sourceRef: r.source_ref, bindingSourceRef: r.canonical_source_ref,
            content: r.content, storedSourceSpan: r.source_span, chunkId: r.chunk_id, contentHash: r.content_hash,
            contentHashScope: r.content_hash_scope, contentHashAlgorithm: r.content_hash_algorithm,
            contentHashLength: r.content_hash_length, contentHashVersion: r.content_hash_version,
            fileContentHash: r.file_content_hash, lineStart: r.line_start == null ? null : Number(r.line_start),
            lineEnd: r.line_end == null ? null : Number(r.line_end), workspaceRevision: r.workspace_revision,
            bindingSourceRevision: r.binding_source_revision, bindingWorkspaceRevision: r.binding_workspace_revision,
            bindingContentDigest: r.content_digest, bindingByteLength: r.byte_length == null ? null : Number(r.byte_length),
            bindingRepoId: r.repo_id, bindingProducerRevision: r.producer_revision, bindingChecksum: r.binding_checksum,
            bindingPresent: true },
          sourceBytes: bytes, trustedWorkspaceRevision: authority.workspaceRevision,
          manifestSha256, expectedInputSha256: r.input_sha256, actualInputSha256,
        });
      } catch { proof = { verified: false, reasons: ['SOURCE_READ_OR_RECIPE_FAILED'] }; }
      if (frozenScope) {
        const expected=scope.get(r.id)!;
        const files=sourceRows.get(expected.sourceRef.toLowerCase()) ?? [];
        if (files.length!==1 || files[0].sourceRef!==expected.sourceRef ||
            files[0].repositoryRelativePath!==expected.sourceRef || files[0].sourceRevision!==expected.sourceRevision ||
            files[0].contentDigest!==expected.sourceRevision.slice(7) || Number(r.byte_length)!==files[0].byteLength ||
            r.chunk_id!==expected.chunkId || r.source_ref!==expected.sourceRef || r.source_revision!==expected.sourceRevision)
          proof={verified:false,reasons:[...(proof.reasons??[]),'FROZEN_MANIFEST_IDENTITY_MISMATCH']};
      }
      if (proof.verified) verified++;
      else for (const reason of proof.reasons ?? ['UNKNOWN']) reasons[reason] = (reasons[reason] ?? 0) + 1;
      rowsDigest.update(JSON.stringify([r.id, r.source_revision, proof.verified, proof.reasons ?? []]) + '\n');
      if (evidenceFd !== null) {
        const line = JSON.stringify({ chunkRowId: r.id, chunkId: r.chunk_id, sourceRef: r.source_ref,
          sourceRevision: r.source_revision, workspaceRevision: authority.workspaceRevision,
          representationId: r.representation_id, modelRevision: r.model_revision, inputSha256: r.input_sha256,
          verified: proof.verified, proof }) + '\n';
        writeSync(evidenceFd, line);
        evidenceDigest.update(line);
      }
    }
  }
  if (frozenScope && checked===limit)
    exhausted=(await db.query('FETCH FORWARD 1 FROM eg2_source_audit')).rows.length===0;
  const graphRows = frozenScope ? (await db.query(`SELECT count(*)::int AS n FROM public.graphify_execution_file_membership_v2
    WHERE repository_id='repo:root' AND workspace_revision=$1 AND source_ref=ANY($2::text[])`,
    [authority.workspaceRevision,[...new Set([...scope.values()].map(r=>r.sourceRef))]])).rows[0].n : null;
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.eg2-source-byte-qualification.v1', identity, workspaceRevision: authority.workspaceRevision,
    manifestSha256, limit, checked, verified, rejected: checked - verified, reasons,
    ...(frozenScope ? {frozenScope,admissionReceiptSha256:digest(admissionBytes),graphRows,
      excludedByJoin:exhausted ? [...scope.keys()].filter(id=>!seen.has(id)).sort() : null,
      canonicalAuthority:false,projectionWritesAuthorized:false} : {}),
    exhausted, rowReadbackSha256: rowsDigest.digest('hex'),
    evidenceSha256: evidenceFd === null ? null : evidenceDigest.digest('hex'),
    evidencePath: evidencePath ?? null, writesPerformed: false, productionAdmission: false };
  const json = JSON.stringify(report, null, 2);
  if (arg('output')) writeFileSync(path.resolve(arg('output')!), json, { flag: 'wx' });
  console.log(json);
} finally {
  if (evidenceFd !== null) closeSync(evidenceFd);
  await db.query('ROLLBACK').catch(() => {}); await db.end();
}
