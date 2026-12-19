import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { classifyEg2RowProvenanceV1 } from './eg2-rtx-evidence-inventory-readonly-v1.mjs';
import { matchingProfileNamesV1, verifyGpuRunV1 } from './lib/eg2-reembed-batch-v1.mjs';

const [input, expectedSha, output] = process.argv.slice(2);
const sha = b => createHash('sha256').update(b).digest('hex');
if (!input || !/^[a-f0-9]{64}$/.test(expectedSha ?? '') || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? ''))
  throw Error('INVALID_ARGUMENTS');
const bytes = readFileSync(input), proposal = JSON.parse(bytes);
if (sha(bytes) !== expectedSha || proposal.schema !== 'atlas.source-workspace-reuse-diagnostic.v1' ||
    proposal.writesPerformed !== false || proposal.canonicalAdmission !== false) throw Error('PROPOSAL_INTEGRITY_INVALID');
const candidates = proposal.rows.filter(r => r.disposition === 'BIND_PROPOSAL');
const ids = candidates.map(r => r.chunkRowId);
if (!ids.length || ids.length > 10000 || new Set(ids).size !== ids.length) throw Error('INVALID_SCOPE');
const runDir = '.tmp/review/eg2-gpu-runs', runs = new Map();
for (const name of readdirSync(runDir).filter(n => n.endsWith('.json') && !n.endsWith('.acceptance.json') && !n.startsWith('canary-acceptance-'))) {
  const file = path.join(runDir,name), raw = readFileSync(file), run = JSON.parse(raw);
  if (!run.runId) continue;
  let profileCheck = { verified: false }, acceptance = null;
  try {
    const dir = path.dirname(path.resolve(run.profilePrefix));
    const profiles = matchingProfileNamesV1(readdirSync(dir),path.basename(run.profilePrefix)).map(n => ({
      name:n, bytes:readFileSync(path.join(dir,n)), mtimeMs:statSync(path.join(dir,n)).mtimeMs
    }));
    const proof = verifyGpuRunV1(run,profiles);
    profileCheck = { verified:true, profileSha256:proof.profileSha256 };
  } catch { /* unverified historical profile */ }
  try {
    const a = JSON.parse(readFileSync(file+'.acceptance.json'));
    acceptance = { status:a.status, runSha256Matches:a.runSha256===sha(raw),
      profileSha256Matches:profileCheck.verified && a.proof?.profileSha256===profileCheck.profileSha256 };
  } catch { /* no acceptance */ }
  if (runs.has(run.runId)) throw Error('DUPLICATE_RUN_ID');
  runs.set(run.runId,{ ...run, profileCheck, acceptance });
}
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json',import.meta.url))('pg');
const frontendRequire = createRequire(new URL('../../sveltekit-frontend/package.json',import.meta.url));
frontendRequire('tsx/cjs/api').register();
const { validateEg2BatchExecutionReceiptV1 } = frontendRequire('./src/lib/server/atlas/execution/topk-execution-receipt-v1.ts');
const db = new Client({ connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)), options:'-c default_transaction_read_only=on' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='60s'");
  const receipts = (await db.query(`SELECT execution_id,workflow_id,action_id,compute_backend,representation_revision,
    source_snapshot_revision,input_checksum,output_checksum,manifest_checksum,manifest
    FROM atlas_algorithm_execution_receipts WHERE algorithm='embeddinggemma2' AND logical_lane='semantic_768'
    AND manifest->>'schema'='atlas.eg2-batch-row-provenance.v1'
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(manifest->'rows') x WHERE x->>'sourceId'=ANY($1::text[]))`,[ids])).rows;
  const stored = (await db.query(`SELECT source_id::text,representation_id,model_revision,input_sha256,
    encode(halfvec_send(embedding),'hex') halfvec_wire_hex,embedding_fp32::text fp32_text,
    encode(vector_send(embedding_fp32),'hex') fp32_wire_hex,
    halfvec_send(embedding_fp32::halfvec(768))=halfvec_send(embedding) fp32_cast_matches_halfvec,
    vector_send(embedding_fp32)=vector_send(embedding::vector(768)) fp32_equals_halfvec_expansion,
    (embedding_fp32 <=> embedding::vector(768))::float8 fp32_halfvec_cosine_distance
    FROM codebase_chunk_eg2_embeddings WHERE source_id=ANY($1::uuid[])
    AND representation_id='semantic_768_eg2_trt_rtx_v1'`,[ids])).rows;
  const claims = new Map();
  for (const receipt of receipts) for (const row of receipt.manifest.rows) {
    if (!claims.has(row.sourceId)) claims.set(row.sourceId,[]);
    claims.get(row.sourceId).push({ receipt,row });
  }
  const validation = new Map();
  for (const receipt of receipts) {
    let error = null;
    try { validateEg2BatchExecutionReceiptV1(receipt); } catch (e) { error=e.message; }
    validation.set(receipt.execution_id,error);
  }
  const results = candidates.map(c => {
    const allClaims = claims.get(c.chunkRowId) ?? [];
    const matches = allClaims.filter(x => x.receipt.manifest.modelRevision === c.modelRevision &&
      x.receipt.manifest.representationId === 'semantic_768_eg2_trt_rtx_v1');
    const dbRows = stored.filter(x => x.source_id === c.chunkRowId && x.model_revision === c.modelRevision);
    if (matches.length !== 1 || dbRows.length !== 1) return { chunkRowId:c.chunkRowId,status:'REVIEW_RECEIPT_OR_VECTOR_IDENTITY',
      receiptCount:matches.length, otherIdentityClaimCount:allClaims.length-matches.length, storedCount:dbRows.length };
    const {receipt,row} = matches[0], s = dbRows[0], m = receipt.manifest;
    const proof = classifyEg2RowProvenanceV1({receipt,row,run:runs.get(m.runId),stored:s});
    let fp32Sha256 = null, textFp32Sha256 = null, fp32State = 'MISSING_OR_INVALID';
    try {
      const values = JSON.parse(s.fp32_text);
      if (Array.isArray(values) && values.length === 768 && values.every(Number.isFinite)) {
        const b = Buffer.alloc(768*4); values.forEach((v,i) => b.writeFloatLE(v,i*4)); textFp32Sha256=sha(b);
        const wire = Buffer.from(s.fp32_wire_hex ?? '', 'hex');
        if (wire.length === 4+768*4 && wire.readUInt16BE(0)===768 && wire.readUInt16BE(2)===0) {
          const little = Buffer.from(wire.subarray(4)); little.swap32(); fp32Sha256=sha(little);
          fp32State = fp32Sha256===row.fp32OutputSha256 ? 'MATCH' : 'DIGEST_MISMATCH';
        }
      }
    } catch { /* missing or malformed FP32 */ }
    const identityMatch = row.sourceRef===c.sourceRef && row.chunkId===c.chunkId &&
      row.sourceRevision===c.sourceRevision && row.inputSha256===c.inputSha256;
    const validationError = validation.get(receipt.execution_id);
    const status = !identityMatch ? 'REVIEW_SOURCE_IDENTITY' : proof.status!=='GPU_ROW_VERIFIED' ? proof.status :
      !fp32Sha256 || fp32Sha256!==row.fp32OutputSha256 ? 'REVIEW_FP32_DIGEST' : 'HISTORICAL_EG2_RECEIPT_VERIFIED';
    return { chunkRowId:c.chunkRowId,status,executionId:receipt.execution_id,
      fp32DigestMatches:!!fp32Sha256 && fp32Sha256===row.fp32OutputSha256,identityMatch,
      validationError, fp32State, fp32Sha256, textFp32Sha256, receiptFp32Sha256:row.fp32OutputSha256,
      fp32CastMatchesHalfvec:s.fp32_cast_matches_halfvec, fp32HalfvecCosineDistance:s.fp32_halfvec_cosine_distance,
      fp32EqualsHalfvecExpansion:s.fp32_equals_halfvec_expansion,
      receiptRevision:receipt.representation_revision, recipeRevision:m.representationRevision ?? null };
  });
  await db.query('ROLLBACK');
  const counts = results.reduce((a,r)=>(a[r.status]=(a[r.status]??0)+1,a),{});
  const out = JSON.stringify({schema:'atlas.svelte-binding-eg2-receipt-audit.v1',inputSha256:expectedSha,
    counts,results,writesPerformed:false,canonicalAdmission:false,
    limitations:['Historical vector proof does not establish target workspace or packet admission.']},null,2);
  writeFileSync(output,out,{flag:'wx'});
  console.log(JSON.stringify({output,sha256:sha(out),counts}));
} finally {
  await db.query('ROLLBACK').catch(()=>{}); await db.end();
}
