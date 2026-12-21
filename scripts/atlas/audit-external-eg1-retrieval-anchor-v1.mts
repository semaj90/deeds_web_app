import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { buildExternalDocDenseFeatureSnapshotV1, verifyExternalDocDenseFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-snapshot-v1.js';
import { searchDocCorpusDense } from '../../sveltekit-frontend/src/lib/server/atlas/docs/doc-intelligence-read-model.js';
import { readVerifiedCanonicalDocChunksV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-citation-readback-v1.js';
import { buildExternalDocCandidateOrdinalMapV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-context-manifest-v1.js';
import { buildSearchRuntimeUniverseSelectedCandidateSetV1, verifySearchRuntimeUniverseSelectedCandidateSetV1 } from '../../sveltekit-frontend/src/lib/server/atlas/retrieval/search-runtime-selected-candidate-set-v1.js';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const manifest = JSON.parse(readFileSync('docs/reports/semantic-doc-01-embedding-cohort-manifest-v1.json', 'utf8'));
const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 2, connectionTimeoutMillis: 8000 });
const client = await pool.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await client.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only, current_setting('server_version') AS version")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('DATABASE_PROFILE_MISMATCH');
  const rows = (await client.query(`SELECT c.chunk_id, c.evidence_revision, c.content_embedding::text AS vector_literal
    FROM public.atlas_external_doc_chunks c ORDER BY c.evidence_revision`)).rows;
  const embedded = rows.filter(row => row.vector_literal != null);
  const cohort = createHash('sha256');
  for (const row of embedded) cohort.update(row.evidence_revision + '\n' + row.vector_literal + '\n');
  if (embedded.length !== manifest.chunkCount || cohort.digest('hex') !== manifest.cohortChecksum) throw Error('FROZEN_COHORT_DRIFT');
  const anchor = embedded[0];
  if (!anchor) throw Error('NO_EG1_ANCHOR');
  const vector: number[] = JSON.parse(anchor.vector_literal);
  if (vector.length !== 768 || vector.some(v => !Number.isFinite(v)) || !vector.some(v => v !== 0)) throw Error('INVALID_ANCHOR');
  // Use the same read-only transaction for search and citation hydration.
  const query = 'stored-document-anchor:' + anchor.chunk_id;
  const search = await searchDocCorpusDense({ pool: client as unknown as pg.Pool, queryVector: vector,
    queryRecipeRevision: 'stored-document-anchor-diagnostic-v1', canonicalOfficialOnly: true, limit: 10 });
  const readback = await readVerifiedCanonicalDocChunksV1({ pool: client as unknown as pg.Pool, hits: search.hits });
  if (search.postgresNote || readback.status !== 'VERIFIED' || readback.blockers.length) throw Error('DOC_READBACK_BLOCKED');
  const map = buildExternalDocCandidateOrdinalMapV1({ readback, queryVectorChecksum: search.queryIdentity.vectorChecksum,
    queryRecipeRevision: search.queryIdentity.queryRecipeRevision });
  if (!map) throw Error('DOC_ORDINAL_MAP_BLOCKED');
  const universe = { universeKind: 'EXTERNAL_DOC_CHUNK' as const, ordinalMap: map };
  const vectorsById = new Map(embedded.map(row => [String(row.chunk_id), row.vector_literal as string]));
  const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0));
  const scored = map.candidates.map(row => {
    const literal = vectorsById.get(row.chunkId);
    if (!literal) throw Error('CANDIDATE_VECTOR_MISSING');
    const doc: number[] = JSON.parse(literal);
    if (doc.length !== 768 || doc.some(x => !Number.isFinite(x))) throw Error('CANDIDATE_VECTOR_INVALID');
    const denominator = norm * Math.sqrt(doc.reduce((sum, x) => sum + x * x, 0));
    if (!denominator) throw Error('CANDIDATE_ZERO_NORM');
    return vector.reduce((sum, x, i) => sum + x * doc[i], 0) / denominator;
  });
  if (scored.some((score, i) => i > 0 && score > scored[i - 1] + 1e-6)) throw Error('COSINE_ORDER_MISMATCH');
  const featureSnapshot = buildExternalDocDenseFeatureSnapshotV1({
    ordinalMap: map, representationRevision: manifest.representationRevision,
    producerRevision: 'stored-document-anchor-diagnostic-v1',
    scores: map.candidates.map((row, i) => ({ chunkId: row.chunkId, sourceRevision: row.sourceRevision,
      chunkChecksum: row.chunkChecksum, cosine: scored[i] })),
  });
  if (!featureSnapshot || !verifyExternalDocDenseFeatureSnapshotV1({
    ordinalMap: map, featureSnapshot, expectedRepresentationRevision: manifest.representationRevision,
    expectedProducerRevision: 'stored-document-anchor-diagnostic-v1',
  })) throw Error('DENSE_FEATURE_SNAPSHOT_INVALID');
  const selection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
    universeMap: universe, requestId: 'eg1-anchor-diagnostic-v1', queryDigest: sha(query),
    retrievalPolicyRevision: 'eg1-anchor-readonly-v1',
    selectedCandidates: map.candidates.map((row, index) => ({
      candidateOrdinal: row.candidateOrdinal, universeKind: 'EXTERNAL_DOC_CHUNK' as const,
      chunkId: row.chunkId, pageId: row.pageId, sourceRevision: row.sourceRevision,
      chunkEvidenceRevision: row.chunkEvidenceRevision, chunkChecksum: row.chunkChecksum,
      score: scored[index], evidenceRefs: [row.chunkEvidenceRevision],
    })),
  });
  verifySearchRuntimeUniverseSelectedCandidateSetV1(selection, universe);
  const { createSearchRuntime } = await import('../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.js');
  const fusion = await createSearchRuntime({ readOnly: true }).fuseUniverseSelections({
    requestId: 'eg1-anchor-diagnostic-v1', lanes: [selection], logicalLanes: ['SEMANTIC'],
  });
  console.log(JSON.stringify({ schema: 'atlas.external-eg1-anchor-retrieval.v1', identity,
    cohortChecksum: manifest.cohortChecksum, anchorChunkId: anchor.chunk_id, queryKind: 'STORED_DOCUMENT_VECTOR',
    representation: manifest.representationRevision, queryVectorChecksum: search.queryIdentity.vectorChecksum,
    featureSnapshotChecksum: featureSnapshot.snapshot.snapshotChecksum, featureRevision: featureSnapshot.snapshot.featureRevision, sourceReadback: readback.status, candidates: map.rowCount, independentlyScored: scored.length, anchorSelfHit: map.candidates.some(row => row.chunkId === String(anchor.chunk_id)), ordinalMapChecksum: map.ordinalMapChecksum,
    selectionChecksum: selection.selection.selectionChecksum, fusionChecksum: fusion.fusionChecksum,
    fusedCount: fusion.fused.length, representationAdmission: search.representationAdmission.status,
    productionAdmission: false, writesPerformed: false }, null, 2));
} finally {
  await client.query('ROLLBACK').catch(() => {});
  client.release();
  await pool.end();
}
