import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const folder = '.tmp/review/wave35-topology-frozen-v1';
const manifestBytes = readFileSync(folder + '/manifest.json');
const prior = JSON.parse(manifestBytes.toString());
const matrix = readFileSync(folder + '/matrix.f32le');
const corpusBytes = readFileSync('.tmp/review/wave35-structural-corpus-v1.json');
const corpus = JSON.parse(corpusBytes.toString());
const originalInput = readFileSync('.tmp/review/wave35-frozen-structural-features-v2.ndjson');
if (prior.requestedRows !== 2048 || prior.acceptedRows !== 2026 || prior.rows.length !== 2026 ||
    prior.modelRevisions.length !== 1 || sha(matrix) !== prior.matrixSha256 || matrix.length !== 2026 * 3072 ||
    sha(originalInput) !== prior.inputSha256 || sha(JSON.stringify(corpus.rows)) !== corpus.rowsSha256)
  throw Error('FROZEN_INPUT_CHANGED');
for (const r of prior.rows) if (sha(matrix.subarray(r.ordinal * 3072, (r.ordinal + 1) * 3072)) !== r.vectorSha256)
  throw Error('FROZEN_VECTOR_CHANGED');
const used = new Set(corpus.rows.map((r: any) => r.rowId));
const sources = new Set(corpus.rows.map((r: any) => r.sourceRef));
const rows = prior.rows.map((r: any) => ({ ...r }));
const vectors = [matrix], replacements: any[] = [], rejected: Record<string, number> = {};
const root = realpathSync(REPO_ROOT), db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), statement_timeout: 30000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const registry = (await db.query("SELECT upstream_revision FROM public.atlas_representations WHERE representation_id='semantic_768_eg2_trt_rtx_v1'")).rows;
  if (registry.length !== 1 || registry[0].upstream_revision !== prior.modelRevisions[0]) throw Error('MODEL_REGISTRY_CHANGED');
  for (let offset = 0; offset < 16384 && rows.length < 2048; offset += 256) {
    const scan = spawnSync(process.execPath, ['scripts/atlas/audit-rank-lineage-cohort-v1.mjs', corpus.workspace, corpus.repo, '256', String(offset)],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 90000 });
    if (scan.status !== 0) throw Error('SOURCE_SCAN_FAILED');
    const batch = JSON.parse(scan.stdout).rows;
    if (!batch.length) break;
    const ids = batch.filter((c: any) => !sources.has(c.source_ref) && c.lineage_matches === 1 && c.binding_matches === 1).map((c: any) => c.chunk_id);
    const data = (await db.query(`SELECT c.id,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,c.content,
      e.input_sha256,e.model_revision,e.representation_id,e.embedding_fp32::text AS vector
      FROM public.codebase_chunk_index c JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
      WHERE c.chunk_id=ANY($1::text[]) AND c.workspace_revision=$2 AND e.representation_id='semantic_768_eg2_trt_rtx_v1'
        AND e.input_truncated IS FALSE AND e.embedding_fp32 IS NOT NULL`, [ids, corpus.workspace])).rows;
    const byId = Map.groupBy(data, (r: any) => r.chunk_id);
    for (const c of batch) {
      if (rows.length === 2048) break;
      if (sources.has(c.source_ref)) continue;
      try {
        if (c.lineage_matches !== 1 || c.binding_matches !== 1) throw Error('LINEAGE');
        const matches = byId.get(c.chunk_id) ?? [];
        if (matches.length !== 1) throw Error('VECTOR_COUNT');
        const r = matches[0];
        if (used.has(r.id) || r.source_ref !== c.source_ref || r.source_revision !== c.source_revision ||
            r.workspace_revision !== corpus.workspace || r.model_revision !== prior.modelRevisions[0] ||
            encodeRetrievalDocument(r.content, r.source_ref).formattedTextChecksum !== r.input_sha256) throw Error('BINDING');
        const path = realpathSync(resolve(root, r.source_ref)), rel = relative(root, path);
        if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
        const bytes = readFileSync(path);
        const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: r.content, sourceRef: r.source_ref });
        if ('sha256:' + sha(bytes) !== r.source_revision || span.status !== 'BYTE_MATCH_NOT_ADMITTED' ||
            !verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes: bytes, chunkBytes: Buffer.from(r.content),
              expectedSourceRef: r.source_ref, expectedSourceRevision: r.source_revision }).verified) throw Error('SOURCE_BYTES');
        const v = JSON.parse(r.vector);
        if (!Array.isArray(v) || v.length !== 768 || !v.every(Number.isFinite) || !v.some(x => x !== 0)) throw Error('VECTOR_INVALID');
        const packed = Buffer.alloc(3072); v.forEach((x: number, i: number) => packed.writeFloatLE(x, i * 4));
        if (Array.from({ length: 768 }, (_, i) => packed.readFloatLE(i * 4)).some(x => !Number.isFinite(x))) throw Error('FLOAT32_INVALID');
        const row = { ordinal: rows.length, originalOrdinal: null, candidateId: r.id, canonicalId: r.chunk_id,
          sourceRef: r.source_ref, sourceRevision: r.source_revision, workspaceRevision: r.workspace_revision,
          contentSha256: sha(r.content), inputSha256: r.input_sha256, modelRevision: r.model_revision,
          representationId: r.representation_id, split: (() => { const bucket = parseInt(sha(bytes).slice(0, 8), 16) % 100;
            return bucket < 70 ? 'TRAIN' : bucket < 85 ? 'VALIDATION' : 'HELD_OUT'; })(), vectorSha256: sha(packed) };
        rows.push(row); vectors.push(packed); replacements.push({ ...row, sourceFamilySha256: sha(bytes) });
        used.add(r.id); sources.add(r.source_ref);
      } catch (e: any) { const reason = e.code === 'ENOENT' ? 'SOURCE_MISSING' : e.message; rejected[reason] = (rejected[reason] ?? 0) + 1; }
    }
    if (batch.length < 256) break;
  }
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
const out = '.tmp/review/wave35-topology-frozen-v2-qualified';
const bytes = Buffer.concat(vectors);
const report = { schema: 'atlas.wave35.topology-frozen.v2', status: 'DIAGNOSTIC_PROPOSAL_ONLY',
  priorManifestSha256: sha(manifestBytes), corpusSha256: sha(corpusBytes), requestedRows: 2048,
  acceptedRows: rows.length, replacementCount: replacements.length, rejected, modelRevisions: prior.modelRevisions,
  dtype: 'FLOAT32_LE', dimensions: 768, matrixSha256: sha(bytes),
  orderedIdentitySha256: sha(JSON.stringify(rows.map((r: any) => [r.candidateId, r.sourceRevision, r.vectorSha256]))),
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, replacements, rows };
mkdirSync(out, { recursive: true });
writeFileSync(out + '/matrix.f32le', bytes, { flag: 'wx' });
writeFileSync(out + '/manifest.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ accepted: rows.length, replacements: replacements.length, rejected, matrixSha256: sha(bytes) }));
