#!/usr/bin/env node
/**
 * E10 / RP-02: Read-only, fail-closed Qdrant `atlas_codebase_eg2_mrl_v1` upload planner.
 * Never writes to Qdrant or PostgreSQL (`writesPerformed: false`, `canonicalAuthority: false`).
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const E10_TARGET_COLLECTION = 'atlas_codebase_eg2_mrl_v1';
export const E10_CONTRACT_VECTORS = Object.freeze(['eg2_256', 'eg2_768']);
export const E10_CONTRACT_SPARSE_VECTORS = Object.freeze(['bm25_code']);

export function validateEg2MrlContractV1(spec) {
  const vectors = [...(spec.vectors ?? [])].sort();
  const sparseVectors = [...(spec.sparseVectors ?? [])].sort();
  if (spec.collection !== E10_TARGET_COLLECTION) {
    throw new Error(`RP02_COLLECTION_MISMATCH:${spec.collection}`);
  }
  if (vectors.includes('eg2_512')) {
    throw new Error('RP02_UNSUPPORTED_VECTOR_EG2_512');
  }
  if (JSON.stringify(vectors) !== JSON.stringify([...E10_CONTRACT_VECTORS])) {
    throw new Error(`RP02_VECTOR_CONTRACT_MISMATCH:${vectors.join(',')}`);
  }
  if (JSON.stringify(sparseVectors) !== JSON.stringify([...E10_CONTRACT_SPARSE_VECTORS])) {
    throw new Error(`RP02_SPARSE_CONTRACT_MISMATCH:${sparseVectors.join(',')}`);
  }
  return {
    collection: E10_TARGET_COLLECTION,
    vectors: [...E10_CONTRACT_VECTORS],
    sparseVectors: [...E10_CONTRACT_SPARSE_VECTORS],
    sparseTokenizerParity: 'SK-12 / RP-03 challenger available; production EncodeBM25CodeSparseVector preserved',
  };
}

export function buildEg2MrlNoWritePlanV1({
  pgRepresentations,
  qdrantCollectionExists,
  qdrantPointCount,
  targetRepresentationId = 'semantic_768_eg2_trt_rtx_v1',
}) {
  const contract = validateEg2MrlContractV1({
    collection: E10_TARGET_COLLECTION,
    vectors: E10_CONTRACT_VECTORS,
    sparseVectors: E10_CONTRACT_SPARSE_VECTORS,
  });

  const targetRow = (pgRepresentations ?? []).find((r) => r.representation_id === targetRepresentationId) ?? null;
  const blockers = [];
  if (!targetRow || Number(targetRow.row_count) <= 0) {
    blockers.push('MISSING_PG18_EG2_ROWS');
  }
  if (targetRow && Number(targetRow.source_id_present_count ?? 0) === 0) {
    blockers.push('NO_SOURCE_ID_EG2_ROWS');
  }
  // A source_id alone does not establish FP32 precision, exact source binding,
  // or the producer receipt required by the projection writer.
  if (targetRow && Number(targetRow.fp32_present_count ?? 0) === 0) {
    blockers.push('NO_FP32_EG2_ROWS');
  }
  if (targetRow) {
    blockers.push('EXACT_PROJECTION_ELIGIBILITY_NOT_VERIFIED');
  }
  if (!qdrantCollectionExists) {
    blockers.push('QDRANT_COLLECTION_NOT_CREATED');
  }

  const planBody = {
    schema: 'atlas.eg2-mrl-qdrant-projection-plan.v1',
    mode: 'READ_ONLY_NO_WRITE_PLAN',
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    writesPerformed: false,
    graphAddedRetrievalVote: false,
    contract,
    targetRepresentationId,
    pg18Summary: pgRepresentations ?? [],
    qdrantState: {
      collection: E10_TARGET_COLLECTION,
      exists: Boolean(qdrantCollectionExists),
      pointCount: Number.isFinite(qdrantPointCount) ? qdrantPointCount : 0,
    },
    pointIdentityRule: 'DeterministicEG2PointUUID(chunk_id, representation_id, embedding_revision, eg2-mrl-v1)',
    blockers,
    readyForAuthorizedApply: blockers.length === 0,
  };
  const planSha256 = `sha256:${createHash('sha256').update(JSON.stringify(planBody)).digest('hex')}`;
  return { ...planBody, planSha256 };
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const qdrantUrl = (process.env.QDRANT_URL ?? 'http://127.0.0.1:6333').replace(/\/+$/, '');

  let qdrantCollectionExists = false;
  let qdrantPointCount = 0;
  try {
    const res = await fetch(`${qdrantUrl}/collections/${E10_TARGET_COLLECTION}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const data = await res.json();
      qdrantCollectionExists = true;
      qdrantPointCount = Number(data?.result?.points_count ?? 0);
    }
  } catch {
    // Qdrant unreachable or collection absent -> fail-closed in plan
  }

  let pgRepresentations = [];
  try {
    const sql = [
      'BEGIN READ ONLY;',
      "SET LOCAL statement_timeout='60s';",
      "SELECT coalesce(json_agg(t ORDER BY t.representation_id), '[]') FROM (",
      '  SELECT e.representation_id, count(*)::int AS row_count,',
      '    count(*) FILTER (WHERE e.source_id IS NOT NULL)::int AS source_id_present_count,',
      '    count(*) FILTER (WHERE e.embedding_fp32 IS NOT NULL)::int AS fp32_present_count',
      '  FROM codebase_chunk_eg2_embeddings e',
      '  GROUP BY e.representation_id',
      ') t;',
      'ROLLBACK;',
    ].join('\n');
    const out = execFileSync(
      'docker',
      ['exec', '-i', 'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'],
      { input: sql, encoding: 'utf8', timeout: 20_000 },
    ).trim();
    pgRepresentations = JSON.parse(out || '[]');
  } catch {
    pgRepresentations = [];
  }

  const plan = buildEg2MrlNoWritePlanV1({
    pgRepresentations,
    qdrantCollectionExists,
    qdrantPointCount,
  });

  const outDir = path.join(root, '.tmp', 'atlas');
  mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'eg2-mrl-qdrant-projection-plan-v1.json');
  writeFileSync(outPath, JSON.stringify(plan, null, 2), 'utf8');
  console.log(JSON.stringify({ ...plan, reportPath: outPath }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
