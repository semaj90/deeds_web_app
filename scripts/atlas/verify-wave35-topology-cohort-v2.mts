import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const folder = '.tmp/review/wave35-topology-frozen-v2-qualified';
const raw = readFileSync(folder + '/manifest.json'), m = JSON.parse(raw.toString());
const previousBytes = readFileSync('.tmp/review/wave35-topology-frozen-v1/manifest.json');
const previous = JSON.parse(previousBytes.toString());
const matrix = readFileSync(folder + '/matrix.f32le');
if (sha(previousBytes) !== m.priorManifestSha256 || sha(matrix) !== m.matrixSha256 ||
    m.rows.length !== 2048 || matrix.length !== 2048 * 3072 || m.replacements.length !== 22 ||
    new Set(m.rows.map((r: any) => r.candidateId)).size !== 2048 ||
    sha(JSON.stringify(m.rows.map((r: any) => [r.candidateId, r.sourceRevision, r.vectorSha256]))) !== m.orderedIdentitySha256)
  throw Error('MANIFEST_BINDING');
const root = realpathSync(REPO_ROOT), families = new Map<string, Set<string>>();
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), statement_timeout: 30000 });
let checked = 0;
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (let i = 0; i < m.rows.length; i += 128) {
    const batch = m.rows.slice(i, i + 128);
    const data = (await db.query(`SELECT c.id,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,c.content,
      e.input_sha256,e.model_revision,e.representation_id,e.embedding_fp32::text AS vector
      FROM public.codebase_chunk_index c JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
      WHERE c.id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1'
        AND e.input_truncated IS FALSE AND e.embedding_fp32 IS NOT NULL`, [batch.map((r: any) => r.candidateId)])).rows;
    const byId = Map.groupBy(data, (r: any) => r.id);
    for (const r of batch) {
      const matches = byId.get(r.candidateId) ?? [];
      if (r.ordinal !== checked || matches.length !== 1) throw Error('ROW_IDENTITY');
      const c = matches[0], bytes = readFileSync((() => {
        const p = realpathSync(resolve(root, r.sourceRef)), rel = relative(root, p);
        if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
        return p;
      })());
      if (r.originalOrdinal === null) {
        const lineage = (await db.query(`SELECT
          (SELECT count(*)::int FROM public.atlas_workspace_source_bindings b WHERE b.repo_id=$1
            AND b.workspace_revision=$2 AND b.canonical_source_ref=$3 AND b.source_revision=$4
            AND b.binding_checksum IS NOT NULL AND b.producer_revision IS NOT NULL) AS bindings,
          (SELECT count(*)::int FROM public.atlas_packet_chunk_lineage l
            JOIN public.atlas_packets p ON p.packet_key=l.packet_key
            WHERE l.chunk_row_id=$5 AND l.canonical_chunk_id=$6 AND l.source_ref=$3 AND l.source_revision=$4
              AND l.revision_status='PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
              AND coalesce(l.lineage_producer_revision,'')<>'' AND p.source_ref=l.source_ref
              AND p.source_revision=l.source_revision AND p.workspace_revision_key=$2
              AND p.lineage_binding_checksum=(SELECT lineage_binding_checksum FROM public.codebase_chunk_index WHERE id=$5)) AS lineage`,
          ['deeds-web-app', r.workspaceRevision, r.sourceRef, r.sourceRevision, r.candidateId, r.canonicalId])).rows[0];
        if (lineage.bindings !== 1 || lineage.lineage !== 1) throw Error('REPLACEMENT_LINEAGE');
      }
      const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: c.content, sourceRef: c.source_ref });
      if (c.chunk_id !== r.canonicalId || c.source_ref !== r.sourceRef || c.source_revision !== r.sourceRevision ||
          c.workspace_revision !== r.workspaceRevision || 'sha256:' + sha(bytes) !== r.sourceRevision ||
          sha(c.content) !== r.contentSha256 || c.model_revision !== m.modelRevisions[0] ||
          c.representation_id !== r.representationId || c.input_sha256 !== r.inputSha256 ||
          encodeRetrievalDocument(c.content, c.source_ref).formattedTextChecksum !== c.input_sha256 ||
          span.status !== 'BYTE_MATCH_NOT_ADMITTED' || !verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span,
            sourceBytes: bytes, chunkBytes: Buffer.from(c.content), expectedSourceRef: r.sourceRef,
            expectedSourceRevision: r.sourceRevision }).verified) throw Error('SOURCE_BINDING');
      const values = JSON.parse(c.vector), packed = Buffer.alloc(3072);
      if (values.length !== 768 || !values.every(Number.isFinite)) throw Error('VECTOR_INVALID');
      values.forEach((v: number, j: number) => packed.writeFloatLE(v, j * 4));
      if (sha(packed) !== r.vectorSha256 || !packed.equals(matrix.subarray(checked * 3072, (checked + 1) * 3072))) throw Error('VECTOR_BINDING');
      const family = sha(bytes);
      if (!families.has(family)) families.set(family, new Set());
      families.get(family)!.add(r.split);
      checked++;
    }
  }
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
const splitConflicts = [...families.values()].filter(s => s.size > 1).length;
const report = { schema: 'atlas.wave35.topology-readback.v2', manifestSha256: sha(raw), matrixSha256: sha(matrix),
  checked, replacementCount: m.replacements.length, sourceFamilyCount: families.size, splitConflicts,
  productionAdmission: false, trainingEligible: false, writesPerformed: false };
writeFileSync(folder + '/readback.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
