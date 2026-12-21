#!/usr/bin/env node
/**
 * E10: Batched PG18 -> Qdrant `atlas_codebase_eg2_mrl_v1` projection (default dry-run).
 * - Fetches PG18 rows in bounded 1,000-row pages.
 * - Takes a Qdrant collection snapshot pre-image before --apply writes.
 * - Upserts in 250-point batches (`eg2_256`, `eg2_768`, `bm25_code`).
 * - Verifies all projected points via paginated Qdrant scroll readback.
 * - Updates `public.atlas_qdrant_collection_mappings` only after 100% readback parity.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reconcileSelectedSourceManifestV1 } from './lib/source-selection-manifest-reconciliation-v1.mjs';
import {
  buildEg2QdrantProjectionPayloadV1,
  EG2_FP32_PROJECTION_INPUT_OWNER_V1,
  EG2_FP32_PROJECTION_INPUT_PRECISION_V1,
  evaluateEg2ProjectionServingEligibilityV1,
  isEg2ProjectionServingQualifiedV1,
  matchesEg2QdrantProjectionPayloadReadbackV1,
  validateEg2Fp32ProjectionInputV1,
} from './lib/eg2-qdrant-projection-payload-v1.mjs';
import {
  assertAllowedCollectionV1,
  fetchWithRetryV1,
  parseBatchSizeV1,
  verifyDenseVectorReadbackV1,
  writeCheckpointAtomicV1,
} from './lib/qdrant-batch-recovery-v1.mjs';

const COLLECTION = 'atlas_codebase_eg2_mrl_v1';
const REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';
const EMBEDDING_SCHEMA = 'eg2-mrl-v1';
const SPARSE_TOKENIZER_REV = 'unicode-word-lower-fnv1a32-tf-v1';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function deterministicPointUuid(chunkId, representationId, embeddingRevision, embeddingSchema) {
  const buf = createHash('sha256')
    .update([chunkId, representationId, embeddingRevision, embeddingSchema].join('\x00'), 'utf8')
    .digest();
  buf[6] = (buf[6] & 0x0f) | 0x50;
  buf[8] = (buf[8] & 0x3f) | 0x80;
  const h = buf.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function l2Slice(vec, dim) {
  const out = vec.slice(0, dim);
  let sumSq = 0;
  for (let i = 0; i < out.length; i++) sumSq += out[i] * out[i];
  const norm = Math.sqrt(sumSq);
  if (norm <= 0 || !Number.isFinite(norm)) return null;
  for (let i = 0; i < out.length; i++) out[i] = out[i] / norm;
  return out;
}

function fnv1a32(str) {
  let hash = 0x811c9dc5;
  const bytes = Buffer.from(str, 'utf8');
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function encodeBm25CodeSparse(text) {
  const tf = new Map();
  const matches = String(text ?? '').match(/[\p{L}\p{Nd}_]+/gu) ?? [];
  for (const tok of matches) {
    const idx = fnv1a32(tok.toLowerCase());
    tf.set(idx, (tf.get(idx) ?? 0) + 1);
  }
  if (tf.size === 0) return null;
  const indices = [...tf.keys()].sort((a, b) => a - b);
  const values = indices.map((idx) => tf.get(idx));
  return { indices, values };
}

function runPsql(sql) {
  return execFileSync(
    'docker',
    ['exec', '-i', 'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8', timeout: 60_000, maxBuffer: 128 * 1024 * 1024 },
  ).trim();
}

const apply = process.argv.includes('--apply');
const qualifiedFp32Only = process.argv.includes('--qualified-fp32-only');
const limitArg = process.argv.find((a) => a.startsWith('--limit='));
const manifestArg = process.argv.find((a) => a.startsWith('--manifest='))?.slice('--manifest='.length);
const receiptArg = process.argv.find((a) => a.startsWith('--receipt='))?.slice('--receipt='.length);
const collectionArg = process.argv.find((a) => a.startsWith('--collection='))?.slice('--collection='.length);
const batchSizeArg = process.argv.find((a) => a.startsWith('--batch-size='))?.slice('--batch-size='.length);
const checkpointArg = process.argv.find((a) => a.startsWith('--checkpoint='))?.slice('--checkpoint='.length);
const verifyVectors = process.argv.includes('--verify-vectors');
const targetCollection = assertAllowedCollectionV1(collectionArg ?? COLLECTION);
const admissionArg = process.argv.find((a) => a.startsWith('--source-admission='))?.slice('--source-admission='.length);
const sourcePlanArg = process.argv.find((a) => a.startsWith('--source-plan='))?.slice('--source-plan='.length);
const sourceSnapshotArg = process.argv.find((a) => a.startsWith('--source-snapshot='))?.slice('--source-snapshot='.length);
if (Boolean(admissionArg) !== Boolean(sourcePlanArg)) throw new Error('SOURCE_ADMISSION_AND_PLAN_PAIR_REQUIRED');
if ((admissionArg || sourcePlanArg) && !sourceSnapshotArg) throw new Error('SOURCE_SNAPSHOT_REQUIRED');
const maxRows = limitArg ? Math.max(1, Number(limitArg.slice(8))) : 1_000_000;
const registryRows = JSON.parse(runPsql(`BEGIN READ ONLY;
  SELECT coalesce(json_agg(r), '[]'::json) FROM public.atlas_representations r
  WHERE representation_id = '${REPRESENTATION_ID}' AND verification_status IN ('SAMPLE_VERIFIED','PRODUCTION_VERIFIED');
  ROLLBACK;`) || '[]');
if (registryRows.length !== 1) throw new Error('EG2_REPRESENTATION_REGISTRY_UNQUALIFIED');
const registryRepresentationRevision = proposeEg2RegistryRepresentationRevisionV1(registryRows[0]);
const pgPageSize = 1000;
const qdrantBatchSize = parseBatchSizeV1(batchSizeArg, 128);
const qdrantUrl = (process.env.QDRANT_URL ?? 'http://127.0.0.1:6333').replace(/\/+$/, '');
const isSubsetCanary = Boolean(limitArg || manifestArg);
const projectionScope = isSubsetCanary ? 'SUBSET_CANARY' : 'COMPLETE_COLLECTION_GENERATION';
let sourceAdmissionOwner = {
  path: 'docs/reports/workspace-revision-tournament-admission-v1.json',
  admission: 'MISSING_OWNER_REPORT',
  workspaceId: null,
  workspaceRevision: null,
  selectedSourceCount: 0,
  admittedSourceRefs: new Set(),
};
try {
  const tournamentAdmission = JSON.parse(
    readFileSync(
      admissionArg ? path.resolve(REPO_ROOT, admissionArg) : path.join(REPO_ROOT, 'docs', 'reports', 'workspace-revision-tournament-admission-v1.json'),
      'utf8'
    )
  );
  const sourcePlan = JSON.parse(
    readFileSync(
      sourcePlanArg ? path.resolve(REPO_ROOT, sourcePlanArg) : path.join(REPO_ROOT, 'docs', 'reports', 'graphify-source-selection-plan-v1.json'),
      'utf8'
    )
  );
  const snapshotRevision = tournamentAdmission.snapshotRevision;
  if (!/^sha256:[0-9a-f]{64}$/.test(snapshotRevision ?? '')) throw new Error('SOURCE_SNAPSHOT_REVISION_INVALID');
  const snapshotPath = sourceSnapshotArg ? path.resolve(REPO_ROOT, sourceSnapshotArg)
    : path.join(REPO_ROOT, 'docs', 'reports', 'workspace-source-snapshots', `${snapshotRevision.slice(7)}.json`);
  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  const { schema: snapshotSchema, snapshotRevision: declaredRevision, workspaceRevision: _workspace,
    status: snapshotStatus, canonicalAuthority, datastoreWritesPerformed, ...snapshotBody } = snapshot;
  const computedRevision = `sha256:${createHash('sha256').update(JSON.stringify(snapshotBody), 'utf8').digest('hex')}`;
  if (snapshotSchema !== 'atlas.workspace-source-snapshot-capture.v1'
    || snapshotStatus !== 'CAPTURE_VERIFIED_REQUIRES_PROCESSING_READBACK'
    || canonicalAuthority !== false || datastoreWritesPerformed !== false
    || (snapshot.violations?.length ?? 0) > 0 || declaredRevision !== snapshotRevision
    || computedRevision !== snapshotRevision) throw new Error('SOURCE_SNAPSHOT_MANIFEST_INVALID');
  const reconciliation = reconcileSelectedSourceManifestV1({ admission: tournamentAdmission, selectionPlan: sourcePlan, snapshot });
  const admitted =
    tournamentAdmission?.status === 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED' &&
    tournamentAdmission?.authority === true &&
    tournamentAdmission?.graphifyExecutionAuthorized === false &&
    tournamentAdmission?.snapshotRevision === sourcePlan?.snapshotRevision &&
    tournamentAdmission?.workspaceRevision === sourcePlan?.workspaceRevisionCandidate &&
    tournamentAdmission?.sourceSelectionChecksum === sourcePlan?.sourceSelectionChecksum &&
    sourcePlan?.status === 'SOURCE_SELECTION_PLAN_READY_NOT_ADMITTED' &&
    Array.isArray(sourcePlan?.bindings) && reconciliation.valid;
  if (admitted) {
    sourceAdmissionOwner = {
      path: admissionArg ?? 'docs/reports/workspace-revision-tournament-admission-v1.json',
      admission: 'CURRENT_SOURCE_AUTHORITY_PROVEN',
      workspaceId: tournamentAdmission.workspaceId ?? '625743d2-092b-4fa8-abe0-9dc094920c80',
      workspaceRevision: tournamentAdmission.workspaceRevision,
      selectedSourceCount: Number(tournamentAdmission.sourceCount ?? sourcePlan.bindings.length),
      admittedSourceRefs: new Set(
        sourcePlan.bindings
          .map((binding) => binding.sourceRef)
          .filter((ref) => typeof ref === 'string' && ref.trim())
      ),
    };
  } else {
    sourceAdmissionOwner.admission = 'TOURNAMENT_ADMISSION_BINDING_UNRESOLVED';
  }
} catch (error) {
  if (admissionArg || sourcePlanArg || sourceSnapshotArg) throw error;
  // Fail closed with MISSING_OWNER_REPORT; never hardcode currentness to true.
}

function buildProjectionPageSql({ ids, limit, offset }) {
  // Qualify by source binding at the admitted revision. codebase_chunk_index.workspace_revision
  // only records when the chunk was indexed. No proven admission means nothing binds.
  const admitted = sourceAdmissionOwner.admission === 'CURRENT_SOURCE_AUTHORITY_PROVEN'
    && /^sha256:[0-9a-f]{64}$/.test(sourceAdmissionOwner.workspaceRevision ?? '')
    ? `'${sourceAdmissionOwner.workspaceRevision}'`
    : 'NULL::text';
  const filters = ids
    ? `    AND e.source_id IN (${ids.map((id) => `'${id}'::uuid`).join(',')})`
    : '';
  const paging = ids ? '' : `  LIMIT ${limit} OFFSET ${offset}`;
  return [
    'BEGIN READ ONLY;',
    "SET LOCAL statement_timeout='45s';",
    "SELECT coalesce(json_agg(t), '[]') FROM (",
    '  SELECT e.source_id::text AS chunk_id, e.relative_path, coalesce(e.domain, \'\') AS domain,',
    "    CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN lineage.qualified_source_ref ELSE coalesce(c.source_ref, '') END AS source_ref,",
    `    c.source_revision, CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN ${admitted} END AS workspace_revision,`,
    '    coalesce(c.content_hash, \'\') AS content_hash, coalesce(e.content_hash, \'\') AS embedding_content_hash,',
    '    c.content_hash_scope, c.content_hash_algorithm, e.representation_id, e.model_revision,',
    '    e.embedding_fp32::text AS embedding_text, coalesce(e.input_sha256, \'\') AS input_sha256,',
    '    e.input_truncated, coalesce(c.content, \'\') AS content,',
    '    lineage.packet_key, lineage.candidate_id, lineage.qualified_source_ref, lineage.proven_lineage_count, lineage.bound_lineage_count,',
    '    CASE',
    "      WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN 'EXACT_UNIQUE_BOUND'",
    "      WHEN lineage.proven_lineage_count > 1 OR lineage.bound_lineage_count > 1 THEN 'AMBIGUOUS'",
    "      WHEN lineage.proven_lineage_count = 1 THEN 'PROVEN_LINEAGE_UNBOUND'",
    "      ELSE 'NO_PROVEN_LINEAGE'",
    '    END AS lineage_binding_status',
    '  FROM public.codebase_chunk_eg2_embeddings e',
    '  JOIN public.codebase_chunk_index c ON c.id = e.source_id',
    '  LEFT JOIN LATERAL (',
    '    SELECT',
    "      count(DISTINCT l.id) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision)::int AS proven_lineage_count,",
    "      count(DISTINCT l.id) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision AND b.canonical_source_ref IS NOT NULL)::int AS bound_lineage_count,",
    "      (array_agg(l.packet_key ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision AND b.canonical_source_ref IS NOT NULL))[1] AS packet_key,",
    "      (array_agg(l.canonical_chunk_id ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision AND b.canonical_source_ref IS NOT NULL))[1] AS candidate_id,",
    "      (array_agg(b.canonical_source_ref ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision AND b.canonical_source_ref IS NOT NULL))[1] AS qualified_source_ref",
    '    FROM public.atlas_packet_chunk_lineage l',
    '    LEFT JOIN public.atlas_workspace_source_bindings b',
    "      ON b.repo_id = 'deeds-web-app'",
    '     AND b.canonical_source_ref = l.source_ref',
    '     AND b.source_revision = l.source_revision',
    `     AND b.workspace_revision = ${admitted}`,
    '    WHERE l.chunk_row_id = c.id',
    '  ) lineage ON TRUE',
    `  WHERE e.representation_id = '${REPRESENTATION_ID}' AND e.embedding_fp32 IS NOT NULL`,
    qualifiedFp32Only
      ? (admitted === 'NULL::text' ? '    AND false\n' : '') + "    AND NOT e.input_truncated AND c.source_revision ~* '^sha256:[0-9a-f]{64}$' AND lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 AND e.input_sha256 ~* '^[0-9a-f]{64}$'"
      : '',
    filters,
    '  ORDER BY e.created_at ASC, e.source_id ASC',
    paging,
    ') t;',
    'ROLLBACK;',
  ].filter(Boolean).join('\n');
}

const manifestIds = manifestArg
  ? [...new Set(
      readFileSync(path.resolve(manifestArg), 'utf8')
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l).id)
        .filter((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)),
    )]
  : null;

async function forEachProjectionPage(onPage) {
  if (manifestIds) {
    for (let i = 0; i < manifestIds.length; i += pgPageSize) {
      const slice = manifestIds.slice(i, i + pgPageSize);
      const sql = buildProjectionPageSql({ ids: slice, limit: 0, offset: 0 });
      const page = JSON.parse(runPsql(sql) || '[]');
      if (Array.isArray(page) && page.length > 0) await onPage(page);
    }
    return;
  }
  for (let offset = 0; offset < maxRows; offset += pgPageSize) {
    const pageLimit = Math.min(pgPageSize, maxRows - offset);
    const sql = buildProjectionPageSql({ limit: pageLimit, offset });
    const page = JSON.parse(runPsql(sql) || '[]');
    if (!Array.isArray(page) || page.length === 0) break;
    await onPage(page);
    if (page.length < pageLimit) break;
  }
}

function buildPayloadForRow(row, projectionRevision) {
  return buildEg2QdrantProjectionPayloadV1(row, {
    representationId: row.representation_id,
    embeddingSchema: EMBEDDING_SCHEMA,
    sparseTokenizerRevision: SPARSE_TOKENIZER_REV,
    projectionInputOwner: EG2_FP32_PROJECTION_INPUT_OWNER_V1,
    projectionInputPrecision: EG2_FP32_PROJECTION_INPUT_PRECISION_V1,
    projectionRevision,
    representationRevision: registryRepresentationRevision,
    sourceAdmission: sourceAdmissionOwner,
  });
}

// Pass 1 (bounded streaming): validate FP32 vectors, tally eligibility, and seal projectionRevision
// without retaining full PG row contents or dense/sparse point vectors across pages.
const PLACEHOLDER_SHA256_REV = 'sha256:' + '0'.repeat(64);
const manifestEntries = [];
let pg18RowsRead = 0;
let pointsPrepared = 0;
let servingQualifiedRows = 0;
let refusedRows = 0;
const refusalReasonCounts = {};
const lineageBindingCounts = {};
let exactUniqueBoundLineageRows = 0;

await forEachProjectionPage(async (page) => {
  for (const row of page) {
    pg18RowsRead++;
    const bindingKey = row.lineage_binding_status ?? 'NO_PROVEN_LINEAGE';
    lineageBindingCounts[bindingKey] = (lineageBindingCounts[bindingKey] ?? 0) + 1;
    if (bindingKey === 'EXACT_UNIQUE_BOUND') exactUniqueBoundLineageRows++;

    const vec = validateEg2Fp32ProjectionInputV1(row);
    const v256 = l2Slice(vec, 256);
    const v768 = l2Slice(vec, 768);
    if (!v256 || !v768) continue;

    const id = deterministicPointUuid(row.chunk_id, row.representation_id, row.model_revision, EMBEDDING_SCHEMA);
    manifestEntries.push({
      pointId: id,
      chunkId: row.chunk_id,
      sourceRef: row.source_ref || null,
      sourceRevision: row.source_revision || null,
      workspaceRevision: row.workspace_revision || null,
      packetKey: row.lineage_binding_status === 'EXACT_UNIQUE_BOUND' ? row.packet_key : null,
      candidateId: row.lineage_binding_status === 'EXACT_UNIQUE_BOUND' ? row.candidate_id : null,
      lineageBindingStatus: bindingKey,
      projectionInputOwner: EG2_FP32_PROJECTION_INPUT_OWNER_V1,
      projectionInputPrecision: EG2_FP32_PROJECTION_INPUT_PRECISION_V1,
      provenLineageCount: Number(row.proven_lineage_count ?? 0),
      boundLineageCount: Number(row.bound_lineage_count ?? 0),
      contentHash: row.content_hash,
      contentHashScope: row.content_hash_scope || null,
      contentHashAlgorithm: row.content_hash_algorithm || null,
      inputSha256: row.input_sha256 || null,
      embeddingRevision: row.model_revision,
    });
    pointsPrepared++;

    const payload = buildPayloadForRow(row, PLACEHOLDER_SHA256_REV);
    const verdict = evaluateEg2ProjectionServingEligibilityV1(payload);
    if (verdict.servingQualified) {
      servingQualifiedRows++;
    } else {
      refusedRows++;
      for (const reason of verdict.refusalReasons) {
        refusalReasonCounts[reason] = (refusalReasonCounts[reason] ?? 0) + 1;
      }
    }
  }
});

manifestEntries.sort((a, b) => a.pointId.localeCompare(b.pointId));
const sealedProjectionRevision = `sha256:${createHash('sha256')
  .update(JSON.stringify({ collection: COLLECTION, representationId: REPRESENTATION_ID, entries: manifestEntries }))
  .digest('hex')}`;

let snapshotName = null;
let upserted = 0;
let readbackPointsCount = null;
let readbackVerifiedCount = 0;
let pgBindingUpdated = false;

const skipSnapshot = process.argv.includes('--skip-snapshot');
const tmpRoot = path.join(REPO_ROOT, '.tmp');
const outPath = receiptArg
  ? path.resolve(REPO_ROOT, receiptArg)
  : path.join(REPO_ROOT, '.tmp', 'atlas', 'eg2-mrl-batch-projection-receipt-v1.json');
const relativeToTmp = path.relative(tmpRoot, outPath);
if (!relativeToTmp || relativeToTmp === '..' || relativeToTmp.startsWith(`..${path.sep}`) || path.isAbsolute(relativeToTmp)) {
  throw new Error('EG2_PROJECTION_RECEIPT_MUST_BE_WRITTEN_UNDER_TMP');
}
const checkpointPath = checkpointArg
  ? path.resolve(REPO_ROOT, checkpointArg)
  : path.join(path.dirname(outPath), `${path.basename(outPath, '.json')}.checkpoint.json`);
const checkpointRel = path.relative(tmpRoot, checkpointPath);
if (!checkpointRel || checkpointRel === '..' || checkpointRel.startsWith(`..${path.sep}`) || path.isAbsolute(checkpointRel)) {
  throw new Error('EG2_PROJECTION_CHECKPOINT_MUST_BE_WRITTEN_UNDER_TMP');
}
let batchOrdinal = 0;
let vectorReadbackVerifiedCount = 0;
let partialFailureError = null;
let cancelRequested = false;
const cancelController = new AbortController();
const onCancelSignal = (sig) => {
  cancelRequested = true;
  cancelController.abort(new Error(`OPERATOR_CANCEL:${sig}`));
};

if (apply && pointsPrepared > 0) {
  if (targetCollection !== COLLECTION) {
    throw new Error(`EG2_PROJECTION_SCHEMA_MISMATCH_FOR_COLLECTION:${targetCollection}:use_turbo8_projector`);
  }
  if (refusedRows > 0) {
    throw new Error(
      `EG2_MRL_PROJECTION_NOT_SERVING_QUALIFIED:${refusedRows}/${pointsPrepared}:` +
      'requires current source admission, exact packet/chunk lineage, and registered representation scope',
    );
  }

  if (!skipSnapshot) {
    const snapRes = await fetchWithRetryV1(`${qdrantUrl}/collections/${targetCollection}/snapshots`, {
      method: 'POST',
    }, { maxAttempts: 2, timeoutMs: 30_000, replaySafe: false });
    const snapJson = await snapRes.json();
    snapshotName = snapJson?.result?.name ?? null;
  }

  process.once('SIGINT', onCancelSignal);
  process.once('SIGTERM', onCancelSignal);
  try {
    // Pass 2 (bounded streaming apply + per-page readback): at most 1 PG page (1,000 points) in RAM.
    await forEachProjectionPage(async (page) => {
      if (cancelRequested) throw new Error('EG2_PROJECTION_CANCELLED_BETWEEN_PAGES');
      const pagePoints = [];
      for (const row of page) {
        const vec = validateEg2Fp32ProjectionInputV1(row);
        const v256 = l2Slice(vec, 256);
        const v768 = l2Slice(vec, 768);
        if (!v256 || !v768) continue;
        const sparse = encodeBm25CodeSparse(`${row.relative_path}\n${row.content}`);
        const id = deterministicPointUuid(row.chunk_id, row.representation_id, row.model_revision, EMBEDDING_SCHEMA);
        const vector = { eg2_256: v256, eg2_768: v768 };
        if (sparse) vector.bm25_code = sparse;
        const payload = buildPayloadForRow(row, sealedProjectionRevision);
        if (!isEg2ProjectionServingQualifiedV1(payload)) {
          throw new Error(`EG2_MRL_PROJECTION_NOT_SERVING_QUALIFIED:${id}`);
        }
        pagePoints.push({ id, vector, payload });
      }

      for (let i = 0; i < pagePoints.length; i += qdrantBatchSize) {
        if (cancelRequested) throw new Error('EG2_PROJECTION_CANCELLED_AFTER_ACKNOWLEDGED_BATCH');
        const batch = pagePoints.slice(i, i + qdrantBatchSize);
        const pointIdsDigest = `sha256:${createHash('sha256').update(batch.map((p) => p.id).join('\n')).digest('hex')}`;
        // Qdrant PUT /points with wait=true and deterministic IDs is replay-safe on the same writer.
        const res = await fetchWithRetryV1(`${qdrantUrl}/collections/${targetCollection}/points?wait=true`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json', connection: 'close' },
          body: JSON.stringify({ points: batch }),
          signal: cancelController.signal,
        }, { maxAttempts: 5, timeoutMs: 60_000, replaySafe: true });
        const ack = await res.json();
        if (ack?.result?.status && ack.result.status !== 'completed') {
          throw new Error(`QDRANT_UPSERT_NOT_COMPLETED:${ack.result.status}`);
        }
        upserted += batch.length;
        batchOrdinal++;
        writeCheckpointAtomicV1(checkpointPath, {
          schema: 'atlas.eg2-projection-checkpoint.v1',
          collection: targetCollection,
          representationId: REPRESENTATION_ID,
          workspaceRevision: sourceAdmissionOwner.workspaceRevision,
          representationRevision: registryRepresentationRevision,
          projectionRevision: sealedProjectionRevision,
          batchOrdinal,
          pointIdsDigest,
          requestedPoints: batch.length,
          acknowledgedPoints: upserted,
          verifiedPoints: readbackVerifiedCount,
          operationId: ack?.result?.operation_id ?? null,
          status: 'ACKNOWLEDGED',
          admissionStatus: sourceAdmissionOwner.admission,
        });
      }

      const expectedById = new Map(pagePoints.map((p) => [p.id, p]));
      const pageIds = [...expectedById.keys()];
      for (let i = 0; i < pageIds.length; i += 500) {
        const slice = pageIds.slice(i, i + 500);
        const getRes = await fetchWithRetryV1(`${qdrantUrl}/collections/${targetCollection}/points`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', connection: 'close' },
          body: JSON.stringify({ ids: slice, with_payload: true, with_vector: verifyVectors }),
          signal: cancelController.signal,
        }, { maxAttempts: 5, timeoutMs: 30_000, replaySafe: true });
        const getData = await getRes.json();
        for (const pt of getData?.result ?? []) {
          const expected = expectedById.get(pt.id);
          if (!expected) continue;
          if (matchesEg2QdrantProjectionPayloadReadbackV1(expected.payload, pt.payload)) {
            readbackVerifiedCount++;
          }
          if (verifyVectors && verifyDenseVectorReadbackV1(expected.vector, pt.vector).ok) {
            vectorReadbackVerifiedCount++;
          }
        }
      }
      writeCheckpointAtomicV1(checkpointPath, {
        schema: 'atlas.eg2-projection-checkpoint.v1',
        collection: targetCollection,
        representationId: REPRESENTATION_ID,
        workspaceRevision: sourceAdmissionOwner.workspaceRevision,
        representationRevision: registryRepresentationRevision,
        projectionRevision: sealedProjectionRevision,
        batchOrdinal,
        requestedPoints: pagePoints.length,
        acknowledgedPoints: upserted,
        verifiedPoints: readbackVerifiedCount,
        vectorVerifiedPoints: verifyVectors ? vectorReadbackVerifiedCount : null,
        status: 'VERIFIED',
        admissionStatus: sourceAdmissionOwner.admission,
      });
    });
  } catch (err) {
    partialFailureError = err instanceof Error ? err.message : String(err);
  } finally {
    process.removeListener('SIGINT', onCancelSignal);
    process.removeListener('SIGTERM', onCancelSignal);
  }

  const infoRes = await fetchWithRetryV1(`${qdrantUrl}/collections/${targetCollection}`, {}, {
    maxAttempts: 3,
    timeoutMs: 10_000,
    replaySafe: true,
  }).catch(() => null);
  if (infoRes?.ok) {
    const info = await infoRes.json();
    readbackPointsCount = Number(info?.result?.points_count ?? 0);
  }

  if (!partialFailureError && !isSubsetCanary && readbackVerifiedCount === pointsPrepared) {
    const updateSql = [
      'BEGIN;',
      "SET LOCAL statement_timeout='15s';",
      `UPDATE public.atlas_qdrant_collection_mappings`,
      `SET details_jsonb = jsonb_set(coalesce(details_jsonb, '{}'::jsonb), '{eg2_mrl_binding_v1,projectionRevision}', to_jsonb('${sealedProjectionRevision}'::text), true)`,
      `WHERE collection_name = '${targetCollection}'`,
      `  AND representation_id = '${REPRESENTATION_ID}';`,
      'COMMIT;',
    ].join('\n');
    runPsql(updateSql);
    pgBindingUpdated = true;
  }
}

mkdirSync(path.dirname(outPath), { recursive: true });
const receipt = {
  schema: 'atlas.eg2-mrl-batch-projection.v1',
  mode: apply ? 'APPLY_BATCH_PROJECTION' : 'DRY_RUN',
  status: partialFailureError ? 'PARTIAL_FAILURE' : 'OK',
  partialFailureError,
  projectionScope,
  qualifiedFp32Only,
  collection: targetCollection,
  qdrantBatchSize,
  verifyVectors,
  checkpointPath: apply ? path.relative(REPO_ROOT, checkpointPath).replaceAll('\\', '/') : null,
  batchesAcknowledged: batchOrdinal,
  representationId: REPRESENTATION_ID,
  sourceAdmissionOwner: {
    path: sourceAdmissionOwner.path,
    admission: sourceAdmissionOwner.admission,
    workspaceId: sourceAdmissionOwner.workspaceId,
    workspaceRevision: sourceAdmissionOwner.workspaceRevision,
    selectedSourceCount: sourceAdmissionOwner.selectedSourceCount,
  },
  workspaceRevisionSource: 'admitted atlas_workspace_source_bindings.workspace_revision for the exact source_ref + source_revision',
  sourceRevisionSource: 'per-point codebase_chunk_index.source_revision',
  currentnessPolicy: sourceAdmissionOwner.admission === 'CURRENT_SOURCE_AUTHORITY_PROVEN'
    ? 'ADMITTED_FROM_CURRENT_SOURCE_AUTHORITY_V1'
    : 'UNRESOLVED_UNTIL_SOURCE_BINDING_AND_WORKSPACE_ADMISSION',
  projectionRevision: sealedProjectionRevision,
  boundedStreaming: true,
  snapshotPreImage: snapshotName,
  pg18RowsRead,
  pointsPrepared,
  servingQualifiedRows,
  refusedRows,
  refusalReasonCounts,
  lineageBindingCounts,
  exactUniqueBoundLineageRows,
  ...(isSubsetCanary && !apply ? { candidateManifestSample: manifestEntries.slice(0, 32) } : {}),
  pointsUpserted: upserted,
  qdrantReadbackPointsCount: readbackPointsCount,
  qdrantReadbackVerifiedCount: readbackVerifiedCount,
  qdrantVectorReadbackVerifiedCount: verifyVectors ? vectorReadbackVerifiedCount : null,
  pgBindingUpdated,
  writesPerformed: apply && upserted > 0,
  canonicalAuthority: false,
};
writeFileSync(outPath, JSON.stringify(receipt, null, 2), 'utf8');
console.log(JSON.stringify({ ...receipt, reportPath: path.relative(REPO_ROOT, outPath).replaceAll('\\', '/') }, null, 2));
if (partialFailureError) {
  throw new Error(`EG2_PROJECTION_PARTIAL_FAILURE:${partialFailureError}`);
}
