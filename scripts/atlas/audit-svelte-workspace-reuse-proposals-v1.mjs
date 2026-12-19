import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { validateCurrentSourceAuthorityInputsV1 as validateCurrentSourceAuthorityInputs } from './lib/current-source-lineage-readback-v1.mjs';
import { assessSourceWorkspaceReuseV1 } from './lib/source-workspace-reuse-diagnostic-v1.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';

const [cohortPath, output, limitArg = '8'] = process.argv.slice(2);
if (!cohortPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('INVALID_ARGUMENTS');
const limit = Number(limitArg);
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw Error('INVALID_COHORT_LIMIT');
const sha = b => createHash('sha256').update(b).digest('hex');
const prefixed = b => 'sha256:' + sha(b);
const admissionBytes = readFileSync('.tmp/atlas/readmit-r5/admission.json');
const admission = JSON.parse(admissionBytes);
const preflightBytes = readFileSync('.tmp/atlas/readmit-r5/preflight.json');
const manifestBytes = readFileSync(admission.manifestPath);
const authority = validateCurrentSourceAuthorityInputs({
  admission, preflight: JSON.parse(preflightBytes), manifest: JSON.parse(manifestBytes),
  admissionReceiptSha256: prefixed(admissionBytes), preflightSha256: prefixed(preflightBytes),
  manifestSha256: prefixed(manifestBytes),
});
if (!authority.valid) throw Error('SOURCE_AUTHORITY_INVALID:' + authority.reasons.join(','));
const cohortBytes = readFileSync(cohortPath), cohort = JSON.parse(cohortBytes);
const selected = cohort.files.slice(0, limit);
if (!selected.length || new Set(selected.map(f => f.sourceRef)).size !== selected.length) throw Error('INVALID_COHORT');
const manifest = JSON.parse(manifestBytes);
const files = [], excluded = [];
for (const file of selected) {
  const matches = manifest.sources.filter(s => s.repositoryId === 'repo:root' && s.sourceRef === file.sourceRef);
  if (matches.length !== 1 || matches[0].sourceRevision !== file.sourceRevision) {
    excluded.push({ sourceRef: file.sourceRef, reason: 'ADMITTED_MANIFEST_SOURCE_MISMATCH' });
  } else files.push(file);
}
if (!files.length) throw Error('NO_ADMITTED_SOURCE_MATCHES');
const sources = new Map(files.map(f => {
  const b = readFileSync(f.sourceRef);
  if (prefixed(b) !== f.sourceRevision) throw Error('SOURCE_CHANGED');
  return [f.sourceRef, b];
}));
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='20s'");
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.read_only !== 'on') throw Error('READ_ONLY_REQUIRED');
  const refs = files.map(f => f.sourceRef);
  const bindings = (await db.query(`SELECT * FROM public.atlas_workspace_source_bindings
    WHERE repo_id='deeds-web-app' AND workspace_revision=$1 AND canonical_source_ref=ANY($2::text[])`,
    [authority.workspaceRevision, refs])).rows;
  const chunks = (await db.query(`SELECT id::text id, chunk_id, relative_path, source_ref, source_revision,
    workspace_revision, file_content_hash, content FROM public.codebase_chunk_index
    WHERE relative_path=ANY($1::text[]) ORDER BY id`, [refs])).rows;
  const vectors = (await db.query(`SELECT source_id::text id, representation_id, model_revision, input_sha256,
    input_truncated, vector_dims(embedding_fp32) dimensions FROM public.codebase_chunk_eg2_embeddings
    WHERE source_id=ANY($1::uuid[]) AND representation_id='semantic_768_eg2_trt_rtx_v1'`,
    [chunks.map(c => c.id)])).rows;
  const vectorsById = new Map();
  for (const v of vectors) vectorsById.set(v.id, [...(vectorsById.get(v.id) ?? []), v]);
  const counts = {}, reviewCounts = {}, rows = chunks.map(chunk => {
    const matches = bindings.filter(b => b.canonical_source_ref === chunk.relative_path);
    const proof = assessSourceWorkspaceReuseV1({ sourceRef: chunk.relative_path,
      sourceBytes: sources.get(chunk.relative_path), targetWorkspace: authority.workspaceRevision,
      binding: matches.length === 1 ? matches[0] : null, chunk });
    counts[proof.disposition] = (counts[proof.disposition] ?? 0) + 1;
    const candidates = vectorsById.get(chunk.id) ?? [];
    const vector = candidates.length === 1 ? candidates[0] : null;
    const input = encodeRetrievalDocument(chunk.content, chunk.relative_path).formattedTextChecksum;
    const vectorLineage = !vector ? 'MISSING_OR_AMBIGUOUS' : vector.dimensions !== 768 || vector.input_truncated !== false ||
      !vector.model_revision || vector.input_sha256 !== input ? 'UNQUALIFIED' : 'INPUT_AND_DIMENSION_MATCH';
    const nextAction = proof.disposition === 'BIND_PROPOSAL' && vectorLineage === 'INPUT_AND_DIMENSION_MATCH'
      ? 'VERIFY_BINDING_AND_EMBEDDING_RECEIPTS'
      : !proof.span ? 'RECHUNK_OR_REVIEW_SOURCE'
      : vectorLineage !== 'INPUT_AND_DIMENSION_MATCH' ? 'REVIEW_OR_REEMBED'
      : 'REVIEW_SOURCE_REMAP';
    reviewCounts[nextAction] = (reviewCounts[nextAction] ?? 0) + 1;
    return { chunkRowId: chunk.id, chunkId: chunk.chunk_id, sourceRef: chunk.relative_path, ...proof,
      vectorLineage, nextAction, modelRevision: vector?.model_revision ?? null, inputSha256: input };
  });
  await db.query('ROLLBACK');
  const bytes = JSON.stringify({ schema: 'atlas.source-workspace-reuse-diagnostic.v1',
    identity, cohortSha256: sha(cohortBytes), admissionSha256: sha(admissionBytes),
    targetWorkspace: authority.workspaceRevision, selectedFiles: selected.length, evaluatedFiles: files.length,
    excluded, counts, reviewCounts, rows, writesPerformed: false,
    canonicalAdmission: false, limitations: ['A bind proposal requires independent chunk lineage, embedding input and write admission verification.'] }, null, 2);
  writeFileSync(output, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(bytes), counts, reviewCounts }));
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
