import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const [receiptPath, query] = process.argv.slice(2);
if (!receiptPath || !query?.trim() || query.length > 1000) throw Error('USAGE: <cohort-receipt> <query>');
const sha = x => createHash('sha256').update(x).digest('hex');
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8').replace(/^\uFEFF/, ''));
if (receipt.schema !== 'atlas.rank-lineage-cohort.v1' || receipt.mode !== 'READ_ONLY' ||
    !Array.isArray(receipt.rows) || receipt.rows.length < 1 || receipt.rows.length > 256) throw Error('COHORT_INVALID');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 15000 });
const documents = [], rejected = [];
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (const row of receipt.rows) {
    if (documents.length === 64) break;
    if (row.lineage_matches !== 1 || row.binding_matches !== 1) { rejected.push({ id: row.chunk_id, reason: 'LINEAGE_UNQUALIFIED' }); continue; }
    const result = await db.query(`SELECT id, chunk_id, source_ref, source_revision, workspace_revision, content, content_hash
      FROM public.codebase_chunk_index WHERE chunk_id=$1 AND source_ref=$2 AND source_revision=$3
      AND workspace_revision=$4 LIMIT 2`, [row.chunk_id, row.source_ref, row.source_revision, receipt.workspace]);
    if (result.rows.length !== 1) { rejected.push({ id: row.chunk_id, reason: 'SOURCE_IDENTITY_AMBIGUOUS' }); continue; }
    const c = result.rows[0];
    try {
      const path = realpathSync(resolve(REPO_ROOT, c.source_ref));
      const rel = relative(realpathSync(REPO_ROOT), path);
      if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_REPO');
      const sourceBytes = readFileSync(path);
      if (`sha256:${sha(sourceBytes)}` !== c.source_revision) throw Error('SOURCE_REVISION_DRIFT');
      const prefix = `fullrepo:${c.source_ref}:`;
      const ordinal = c.chunk_id.startsWith(prefix) ? c.chunk_id.slice(prefix.length) : '';
      if (!/^(0|[1-9][0-9]*)$/.test(ordinal) ||
          sha(`${c.source_ref}:${ordinal}:${c.content}`) !== c.content_hash.replace(/^sha256:/, '')) {
        throw Error('CHUNK_HASH_INVALID');
      }
      const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: c.content, sourceRef: c.source_ref });
      if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || span.sourceRevision !== c.source_revision ||
          !verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes, chunkBytes: Buffer.from(c.content),
            expectedSourceRef: c.source_ref, expectedSourceRevision: c.source_revision }).verified) {
        throw Error(`SOURCE_SPAN_${span.reason ?? span.status}`);
      }
      if (!sourceBytes.subarray(span.startByte, span.endByte).equals(Buffer.from(c.content))) {
        throw Error('NORMALIZED_SPAN_REQUIRES_SEPARATE_BM25_RECIPE');
      }
      documents.push({ candidateId: c.id, canonicalId: c.chunk_id, sourceRef: c.source_ref,
        sourceRevision: c.source_revision, workspaceRevision: c.workspace_revision, sourceBytes,
        byteStart: span.startByte, byteEnd: span.endByte, text: c.content, contentSha256: sha(c.content) });
    } catch (e) { rejected.push({ id: row.chunk_id, reason: e.code ?? e.message }); }
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
if (!documents.length) throw Error(`NO_SOURCE_VERIFIED_CANDIDATES:${JSON.stringify(Object.entries(
  rejected.reduce((counts, r) => { counts[r.reason] = (counts[r.reason] ?? 0) + 1; return counts; }, {})))}`);
documents.sort((a,b) => a.candidateId.localeCompare(b.candidateId));
documents.forEach((d, ordinal) => { d.ordinal = ordinal; });
const corpus = buildBm25CorpusReferenceV1(documents);
const scores = new Map(scoreBm25QueryV1(corpus, query).scores.map(r => [r.candidateId, r.score]));
const rows = documents.map(d => ({ canonicalId: d.canonicalId, sourceRef: d.sourceRef,
  sourceRevision: d.sourceRevision, workspaceRevision: d.workspaceRevision,
  text: d.text, sourceSpanBytes: d.byteEnd-d.byteStart, bm25CsrScore: scores.get(d.candidateId) }));
const child = spawnSync('py', ['-3.13', '-m', 'atlas_compute.qualified_rank_feature_projection_v1'], {
  input: JSON.stringify({ query, rows }), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  env: { ...process.env, PYTHONPATH: resolve(REPO_ROOT, 'python'), CUDA_VISIBLE_DEVICES: '' }, timeout: 120000,
});
if (child.status !== 0) throw Error(`FEATURE_PROJECTION_FAILED: ${child.stderr?.slice(0,1000)}`);
const projected = JSON.parse(child.stdout);
const featureOwners = {
  bm25_csr_norm: ['bm25-corpus-reference-v1.mjs', 'atlas-code-aware-unicode-nfkc-full-plus-parts-v1'],
  byte_ngram_csr_norm: ['score_byte_ngrams_csr_torch_v1', 'existing CPU CSR producer'],
  user_term_weight_norm: ['plan_weighted_user_query_v1', 'existing weighted query recipe'],
  byte_span_log_norm: ['qualifyNormalizedLineEndingSpanV1', 'min(1,log1p(raw_span_bytes)/10)']
};
console.log(JSON.stringify({ schema: 'atlas.lineage-query-replay.v1', querySha256: sha(query),
  requestedMaximum: 64, verifiedRows: documents.length, examinedRows: documents.length + rejected.length,
  corpusManifest: documents.map(d => ({ ordinal: d.ordinal, rowId: d.candidateId,
    canonicalId: d.canonicalId, sourceRef: d.sourceRef, sourceRevision: d.sourceRevision,
    workspaceRevision: d.workspaceRevision, byteStart: d.byteStart, byteEnd: d.byteEnd,
    contentSha256: d.contentSha256, sourceSha256: sha(d.sourceBytes) })),
  cohortSha256: sha(readFileSync(receiptPath)), corpusReceiptSha256: corpus.receiptSha256,
  ordinalChecksum: corpus.orderedRowChecksum, featureNames: projected.featureNames,
  featureSchemaSha256: projected.featureSchemaSha256, identities: projected.identities,
  featureProvenance: projected.identities.map((identity, i) => ({ ...identity,
    observations: projected.featureNames.map((name, j) => ({ name, ordinal: j,
      available: projected.availability[i][j], producer: projected.availability[i][j] ? featureOwners[name] ?? null : null,
      querySha256: sha(query), featureSchemaSha256: projected.featureSchemaSha256,
      ordinalMapChecksum: corpus.orderedRowChecksum,
      refusal: projected.availability[i][j] ? null : 'QUALIFIED_PRODUCER_EVIDENCE_MISSING' })) })),
  values: projected.values.map((r,i) => r.map((v,j) => projected.availability[i][j] ? v : null)),
  availability: projected.availability, rejected, productionAdmission: false, writesPerformed: false }, null, 2));
