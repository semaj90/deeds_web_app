/**
 * Read-only collection for projection-gate-evidence-v1.mjs: receipt files, SQL, Qdrant and Valkey reads.
 * Nothing here writes, and it never creates a receipt. A live read happens only after the receipt's
 * envelope is valid, so with no receipts on disk the audit does no extra work.
 *
 * Receipts live at docs/reports/projection-gate-evidence/<CHECK>[.<representationId>].json.
 */
import { readFileSync, statSync } from 'node:fs';
import { register } from 'node:module';
import { relative, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { measureEg2ProjectionEvidenceV1 } from './eg2-projection-lineage-coverage-v1.mjs';
import {
  EG2_REPRESENTATION_ID_V1, LATENT_REPRESENTATION_IDS_V1, PROJECTION_SAMPLE_SIZE_V1, SEMANTIC_OWNERS_V1,
  checkGateEvidenceEnvelopeV1, evaluateAceGroundingEvidenceV1, evaluateBitfrostEvidenceV1,
  evaluateLatentFamilyEvidenceV1, evaluateProjectionAlignmentEvidenceV1, evaluateSemanticOwnerEvidenceV1,
  projectionKeyV1, sha256TextV1,
} from './projection-gate-evidence-v1.mjs';

export const GATE_EVIDENCE_DIR_V1 = 'docs/reports/projection-gate-evidence';
const MAX_EVIDENCE_BYTES = 32 * 1024 * 1024;

export function readGateEvidenceV1(dir, checkId, representationId = null) {
  const path = resolve(dir, `${checkId}${representationId ? `.${representationId}` : ''}.json`);
  try {
    if (statSync(path).size > MAX_EVIDENCE_BYTES) return {}; // an empty object is malformed, not missing
    return JSON.parse(readFileSync(path, 'utf8')) ?? {};
  } catch (error) {
    return error?.code === 'ENOENT' ? null : {};
  }
}

let ownersPromise = null;
/** Load the existing TypeScript contract owners through the repo's own loader. */
export function loadGateContractOwnersV1(repoRoot) {
  ownersPromise ??= (async () => {
    const at = (path) => pathToFileURL(resolve(repoRoot, path)).href;
    register(at('sveltekit-frontend/scripts/node-ts-loader.mjs'));
    const atlas = 'sveltekit-frontend/src/lib/server/atlas';
    const modules = [];
    for (const path of [
      'packages/parent-atlas/src/core/latent-source-manifest-v1.ts',
      'packages/parent-atlas/src/core/ace-packet-v3.ts',
      `${atlas}/prefill/canonical-hash-v1.ts`,
      `${atlas}/graph/context-manifest-v2.ts`,
      `${atlas}/context/ace-packet-v3-context-manifest-bridge-v1.ts`,
      `${atlas}/cache/ace-bitfrost-cache-identity-v1.ts`,
      `${atlas}/cache/bitfrost-residency-warming-v1.ts`,
    ]) modules.push(await import(at(path)));
    return Object.assign({}, ...modules);
  })();
  return ownersPromise;
}

// The admitted cohort is every source binding of the admitted workspace revision ($1).
const COHORT = `cohort AS (SELECT DISTINCT canonical_source_ref, source_revision
  FROM atlas_workspace_source_bindings WHERE workspace_revision = $1)`;
const COHORT_JOIN = 'JOIN cohort b ON b.canonical_source_ref = c.source_ref AND b.source_revision = c.source_revision';
const SHA = `'^sha256:[0-9a-f]{64}$'`;
const HEX = `'^[0-9a-f]{64}$'`;
const digest = (expression) => `encode(sha256(${expression}), 'hex')`;
const line = (...columns) => digest(`convert_to(concat_ws('|', ${columns.map((c) => `coalesce(${c}, '~')`).join(', ')}), 'UTF8')`);
const LEDGER = `'sha256:' || ${digest(`convert_to(coalesce(string_agg(row_digest, '' ORDER BY row_id COLLATE "C"), ''), 'UTF8')`)}`;

const SEMANTIC_ROWS = {
  [EG2_REPRESENTATION_ID_V1]: `SELECT c.id::text AS row_id, c.id::text AS point_id, c.chunk_id, c.source_ref, c.source_revision,
      c.content_hash, e.model_revision, e.input_sha256 AS input_digest, e.input_truncated,
      ${digest('vector_send(e.embedding_fp32)')} AS vector_digest,
      (e.input_truncated IS FALSE AND e.content_hash = c.content_hash AND vector_dims(e.embedding_fp32) = 768) AS row_ok
    FROM codebase_chunk_eg2_embeddings e JOIN codebase_chunk_index c ON c.id = e.source_id ${COHORT_JOIN}
    WHERE e.representation_id = '${EG2_REPRESENTATION_ID_V1}' AND e.embedding_fp32 IS NOT NULL`,
  // This table has no digest of the embedded text, so the input digest is the raw chunk content.
  semantic_768: `SELECT c.id::text AS row_id, c.qdrant_id::text AS point_id, c.chunk_id, c.source_ref, c.source_revision,
      c.content_hash, 'semantic_768:' || c.embedding_model || ':' || c.embedding_version || ':' || c.encoder_id AS model_revision,
      ${digest(`convert_to(c.content, 'UTF8')`)} AS input_digest, NULL::boolean AS input_truncated,
      ${digest('vector_send(c.content_embedding_768)')} AS vector_digest,
      (c.representation_revision IS NOT NULL AND c.lineage_binding_checksum IS NOT NULL) AS row_ok
    FROM codebase_chunk_index c ${COHORT_JOIN} WHERE c.content_embedding_768 IS NOT NULL`,
};
const semanticLedgerCte = (representationId) => `WITH ${COHORT}, src AS (${SEMANTIC_ROWS[representationId]}),
  ledger AS (SELECT *, ${line('row_id', 'source_ref', 'source_revision', 'content_hash', 'model_revision', 'input_digest', 'vector_digest')} AS row_digest,
    coalesce(row_ok AND source_revision ~ ${SHA} AND model_revision IS NOT NULL AND content_hash IS NOT NULL
      AND input_digest ~ ${HEX} AND vector_digest IS NOT NULL, false) AS qualified FROM src)`;

/** Producers must seal ledgerDigest from this same statement, at write time. */
export const semanticLedgerSqlV1 = (representationId) => `${semanticLedgerCte(representationId)}
  SELECT count(*)::int AS row_count, count(*) FILTER (WHERE qualified)::int AS qualified_row_count,
    array_agg(DISTINCT model_revision) AS model_revisions, ${LEDGER} AS ledger_digest,
    (SELECT count(*)::int FROM codebase_chunk_index c ${COHORT_JOIN}) AS cohort_chunk_count FROM ledger`;
export const semanticSampleSqlV1 = (representationId) => `${semanticLedgerCte(representationId)}
  SELECT row_id, point_id, chunk_id, source_ref, source_revision, content_hash, model_revision, input_digest, input_truncated
  FROM ledger ORDER BY row_digest LIMIT ${PROJECTION_SAMPLE_SIZE_V1}`;
/** Cohort rows of the EG2 table with no FP32 vector. They are outside the ledger, so producers report them. */
export const EG2_ROWS_WITHOUT_FP32_SQL_V1 = `WITH ${COHORT} SELECT count(*)::int AS row_count
  FROM codebase_chunk_eg2_embeddings e JOIN codebase_chunk_index c ON c.id = e.source_id ${COHORT_JOIN}
  WHERE e.representation_id = '${EG2_REPRESENTATION_ID_V1}' AND e.embedding_fp32 IS NULL`;
export const LATENT_LEDGER_SQL_V1 = `WITH ${COHORT}, src AS (SELECT c.id::text AS row_id, c.source_revision,
    c.latent_256_checkpoint_revision AS checkpoint_revision,
    ${digest('vector_send(c.content_embedding_768)')} AS input_digest, ${digest('halfvec_send(c.latent_256)')} AS l256,
    ${digest('halfvec_send(c.latent_128)')} AS l128, ${digest('vector_send(c.latent_64)')} AS l64
  FROM codebase_chunk_index c ${COHORT_JOIN} WHERE c.latent_256 IS NOT NULL),
  ledger AS (SELECT *, ${line('row_id', 'source_revision', 'checkpoint_revision', 'input_digest', 'l256', 'l128', 'l64')} AS row_digest,
    coalesce(source_revision ~ ${SHA} AND checkpoint_revision IS NOT NULL AND input_digest IS NOT NULL AND l128 IS NOT NULL AND l64 IS NOT NULL, false) AS qualified
    FROM src)
  SELECT count(*)::int AS row_count, count(*) FILTER (WHERE qualified)::int AS qualified_row_count,
    array_agg(DISTINCT checkpoint_revision) AS checkpoint_revisions, ${LEDGER} AS ledger_digest FROM ledger`;

export function fileSha256WithinRepoV1(repoRoot, path) {
  const absolute = resolve(repoRoot, path);
  const inside = relative(repoRoot, absolute);
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null;
  try { return sha256TextV1(readFileSync(absolute)); } catch { return null; }
}

/** Compare one Qdrant point payload with its PostgreSQL row. */
export function projectionPointMatchesV1({ representationId, projection, workspaceRevision, row, binding, point }) {
  if (!point || String(point.id) !== row.point_id) return false;
  if (representationId === EG2_REPRESENTATION_ID_V1) {
    return measureEg2ProjectionEvidenceV1(point, [{
      id: row.row_id, representation_id: representationId, model_revision: row.model_revision, has_vector: true,
      input_truncated: row.input_truncated, input_sha256: row.input_digest, content_hash: row.content_hash,
      source_revision: row.source_revision, source_ref: row.source_ref, chunk_id: row.chunk_id,
    }], binding ? [binding] : [], {
      representationId, workspaceRevision, modelRevision: row.model_revision, dimensions: projection.dimensions,
      representationRevision: projection.representationRevision, projectionRevision: projection.projectionRevision,
    }).metadataIntersection === true;
  }
  const p = point.payload ?? {};
  return p.source_ref === row.source_ref && p.source_revision === row.source_revision && p.content_hash === row.content_hash
    && p.workspace_revision === workspaceRevision && p.representation_id === representationId
    && p.representation_revision === projection.representationRevision;
}

async function readQdrantProjection({ fetchImpl, qdrantUrl, representationId, projection, workspaceRevision, sampleRows, bindings }) {
  const call = async (suffix, body) => {
    const response = await fetchImpl(`${qdrantUrl}/collections/${encodeURIComponent(projection.collection)}${suffix}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`QDRANT_READ_FAILED:${response.status}`);
    return (await response.json()).result;
  };
  // Both endpoints are read-only: /points/count counts, and POST /points retrieves by id.
  const total = await call('/points/count', { exact: true });
  const admitted = await call('/points/count', { exact: true, filter: { must: [
    { key: 'workspace_revision', match: { value: workspaceRevision } }, { key: 'representation_id', match: { value: representationId } },
  ] } });
  const points = new Map((await call('/points', { ids: sampleRows.map((r) => r.point_id), with_payload: true, with_vector: false }))
    .map((point) => [String(point.id), point]));
  return {
    totalCount: total.count, admittedCount: admitted.count,
    sample: sampleRows.map((row) => ({ pointId: row.point_id, matched: projectionPointMatchesV1({
      representationId, projection, workspaceRevision, row, binding: bindings.get(row.source_ref), point: points.get(row.point_id),
    }) })),
  };
}

/**
 * Evaluate the five checks. `predicates` holds the audit's own results; they are copied, not mutated.
 * Representation-scoped checks report each representation separately and pass overall only when every
 * assessed representation passes, because the overall verdict does not say which one is projected.
 */
export async function applyProjectionGateEvidenceV1({
  repoRoot, predicates, admission, ordinalMap, packetsByKey, q, createRedis, fetchImpl = fetch,
  qdrantUrl = 'http://127.0.0.1:6333', now = Date.now(), evidenceDir = resolve(repoRoot, GATE_EVIDENCE_DIR_V1),
  loadOwners = () => loadGateContractOwnersV1(repoRoot),
}) {
  const workspaceRevision = admission?.workspaceRevision ?? null;
  const cache = new Map();
  const once = (key, load) => { if (!cache.has(key)) cache.set(key, load()); return cache.get(key); };
  const semantic = (rep) => once(`semantic:${rep}`, async () => {
    const { rows: [r] } = await q(semanticLedgerSqlV1(rep), [workspaceRevision]);
    return { rowCount: r.row_count, qualifiedRowCount: r.qualified_row_count, modelRevisions: r.model_revisions, ledgerDigest: r.ledger_digest, cohortChunkCount: r.cohort_chunk_count };
  });
  const registry = () => once('registry', async () => {
    const { rows } = await q('SELECT representation_id, verification_status, artifact_digest, upstream_revision FROM atlas_representations;');
    return Object.fromEntries(rows.map((r) => [r.representation_id, { verificationStatus: r.verification_status, artifactDigest: r.artifact_digest, upstreamRevision: r.upstream_revision ?? null }]));
  });

  const collect = {
    SEMANTIC_OWNER_PROVEN: async (e, rep) => ({
      ...await semantic(rep), registry: (await registry())[rep], writerSha256: fileSha256WithinRepoV1(repoRoot, e.writer.path),
    }),
    LATENT_FAMILY_PROVEN: async () => {
      const { rows: [r] } = await q(LATENT_LEDGER_SQL_V1, [workspaceRevision]);
      const rows = await registry();
      return {
        ordinalMap, registry: Object.fromEntries(LATENT_REPRESENTATION_IDS_V1.map((id) => [id, rows[id]])),
        rowCount: r.row_count, qualifiedRowCount: r.qualified_row_count, checkpointRevisions: r.checkpoint_revisions, ledgerDigest: r.ledger_digest,
      };
    },
    PROJECTIONS_CHECKSUM_ALIGNED: async (e, rep) => {
      const { rows } = await q(`SELECT collection_name, vector_name, dimensions, is_primary, workspace_revision
        FROM atlas_qdrant_collection_mappings WHERE representation_id = $1;`, [rep]);
      const mappings = rows.map((r) => ({ collection: r.collection_name, vectorName: r.vector_name, dimensions: r.dimensions, isPrimary: r.is_primary, workspaceRevision: r.workspace_revision }));
      const { rows: sampleRows } = await q(semanticSampleSqlV1(rep), [workspaceRevision]);
      const { rows: bindingRows } = await q(`SELECT DISTINCT canonical_source_ref, workspace_revision, source_revision, binding_checksum, content_digest
        FROM atlas_workspace_source_bindings WHERE workspace_revision = $1 AND canonical_source_ref = ANY($2::text[]);`,
      [workspaceRevision, sampleRows.map((r) => r.source_ref)]);
      const bindings = new Map(bindingRows.map((r) => [r.canonical_source_ref, r]));
      const collections = {};
      for (const projection of e.projections) {
        // Only collections already mapped to this representation are contacted.
        if (!mappings.some((m) => projectionKeyV1(m) === projectionKeyV1(projection))) continue;
        collections[projectionKeyV1(projection)] = await readQdrantProjection({ fetchImpl, qdrantUrl, representationId: rep, projection, workspaceRevision, sampleRows, bindings });
      }
      return { ...await semantic(rep), ordinalMap, mappings, collections };
    },
    BITFROST_KEYS_DERIVABLE: async (e) => {
      const observed = {};
      const redis = createRedis();
      try {
        await redis.connect();
        for (const { cacheKey } of e.entries) observed[cacheKey] = { raw: await redis.get(cacheKey), ttlSeconds: await redis.ttl(cacheKey) };
      } finally { redis.disconnect(); }
      return { ordinalMap, packetsByKey, cache: observed };
    },
    ACE_EVIDENCE_GROUNDED: async () => ({ ordinalMap, packetsByKey }),
  };
  const evaluators = {
    SEMANTIC_OWNER_PROVEN: evaluateSemanticOwnerEvidenceV1,
    LATENT_FAMILY_PROVEN: evaluateLatentFamilyEvidenceV1,
    PROJECTIONS_CHECKSUM_ALIGNED: evaluateProjectionAlignmentEvidenceV1,
    BITFROST_KEYS_DERIVABLE: evaluateBitfrostEvidenceV1,
    ACE_EVIDENCE_GROUNDED: evaluateAceGroundingEvidenceV1,
  };
  const needsOwners = new Set(['LATENT_FAMILY_PROVEN', 'BITFROST_KEYS_DERIVABLE', 'ACE_EVIDENCE_GROUNDED']);

  const assess = async (checkId, representationId, fallbackVerdict) => {
    const evidence = readGateEvidenceV1(evidenceDir, checkId, representationId);
    const input = { evidence, representationId, admission, now, fallbackVerdict };
    if (checkGateEvidenceEnvelopeV1({ ...input, checkId }) === null) {
      try {
        input.live = await collect[checkId](evidence, representationId);
        if (needsOwners.has(checkId)) input.owners = await loadOwners();
      } catch (error) {
        return { verdict: fallbackVerdict, reason_code: `LIVE_EVIDENCE_UNAVAILABLE:${String(error?.message ?? error).slice(0, 160)}` };
      }
    }
    const result = await evaluators[checkId](input);
    return input.live?.rowCount === undefined ? result
      : { ...result, live_row_count: input.live.rowCount, live_qualified_row_count: input.live.qualifiedRowCount,
        ...(input.live.cohortChunkCount === undefined ? {} : { cohort_chunk_count: input.live.cohortChunkCount }) };
  };

  const results = {};
  for (const [checkId, base] of Object.entries(predicates)) {
    let next;
    if (checkId === 'LATENT_FAMILY_PROVEN') {
      const evidence = await assess(checkId, null, base.verdict);
      next = { ...base, verdict: evidence.verdict, evidence };
    } else {
      const byRepresentation = {};
      for (const id of Object.keys(SEMANTIC_OWNERS_V1)) {
        const prior = base.by_representation?.[id];
        byRepresentation[id] = { ...prior, ...await assess(checkId, id, prior?.verdict ?? base.verdict) };
      }
      const allPass = Object.values(byRepresentation).every(({ verdict }) => verdict === 'PASS');
      next = { ...base, by_representation: byRepresentation, verdict: allPass ? 'PASS' : base.verdict };
    }
    if (next.verdict === 'PASS') next.note = 'PASS was derived from sealed evidence and live readback in this run. See scripts/atlas/lib/projection-gate-evidence-v1.mjs for the rule and for what it does not prove.';
    results[checkId] = next;
  }
  return results;
}
