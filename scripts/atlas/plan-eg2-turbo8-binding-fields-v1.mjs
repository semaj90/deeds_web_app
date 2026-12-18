import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { buildEg2Turbo8BindingV1, eg2Turbo8Mrl512RecipeRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const [auditPath, output] = process.argv.slice(2);
if (!auditPath || !output) throw new Error('USAGE: node script registry-audit.json new-proposal.json');
const sha = b => createHash('sha256').update(b).digest('hex');
const input = readFileSync(auditPath);
if (sha(input) !== '8e0b6e2641ce00c429e968f18bb2f6d551ad2bc1d013d7f325cb08818d9d7802') {
  throw new Error('REGISTRY_AUDIT_DIGEST_MISMATCH');
}
const audit = JSON.parse(input);
if (audit.writesPerformed !== false || audit.results.length !== 2) throw new Error('INVALID_AUDIT');
const db = new Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env))});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='15s'");
  const rep = (await db.query(`select upstream_model_id,upstream_revision,prompt_template_revision,
    artifact_digest,tokenizer_revision,normalization,verification_status
    from public.atlas_representations where representation_id=$1`,['semantic_768_eg2_trt_rtx_v1'])).rows;
  if (rep.length !== 1 || rep[0].verification_status !== 'SAMPLE_VERIFIED' || rep[0].normalization !== 'L2' ||
      !/^eg2-trt-epcontext@sha256:[a-f0-9]{64}$/.test(rep[0].upstream_revision) ||
      !rep[0].upstream_model_id || !rep[0].prompt_template_revision ||
      !/^sha256:[a-f0-9]{64}$/.test(rep[0].artifact_digest) || !/^sha256:[a-f0-9]{64}$/.test(rep[0].tokenizer_revision)) {
    throw new Error('MODEL_REGISTRY_UNQUALIFIED');
  }
  const base = rep[0], projection = eg2Turbo8Mrl512RecipeRevisionV1();
  const rows = (await db.query(`select collection_name,representation_id,dimensions,workspace_revision,
    details_jsonb->'eg2_turbo8_binding_v1' binding from public.atlas_qdrant_collection_mappings
    where collection_name=any($1::text[]) order by collection_name`,
    [['codebase_chunks_eg2_768_turbo8','codebase_chunks_eg2_mrl512_turbo8']])).rows;
  if (rows.length !== 2) throw new Error('MAPPING_PAIR_MISSING');
  const proposals = rows.map(r => {
    const old = r.binding ?? {}, prior = audit.results.find(x=>x.collection===r.collection_name);
    if (!prior || prior.workspaceRevision !== r.workspace_revision ||
        old.modelRevision !== base.upstream_revision) throw new Error('REGISTRY_PREIMAGE_CHANGED');
    // The paired recipe digest is a proposal. The batch writer seals a cohort-specific digest.
    // Neither digest proves the historical point payload. Leave that field unresolved.
    const version = null;
    const fields = buildEg2Turbo8BindingV1({projectionRevisions:[projection],representationRevisions:[version],
      sampleModelRevision:base.upstream_revision,pointsCount:old.pointsCountObserved,
      qualifiedRevisionPoints:old.qualifiedRevisionPoints,nullRevisionPoints:old.nullRevisionPoints},base);
    const blockers = ['POINT_LEVEL_REPRESENTATION_AND_PROJECTION_DIGEST_REQUIRED'];
    blockers.push('POINT_LEVEL_PROJECTION_AND_WORKSPACE_ADMISSION_REQUIRED');
    return {collection:r.collection_name,representationId:r.representation_id,dimensions:r.dimensions,
      workspaceRevision:r.workspace_revision,priorBindingSha256:sha(JSON.stringify(old)),proposedBinding:fields,
      blockers,writeAuthorized:false};
  });
  await db.query('ROLLBACK');
  const report = {schema:'atlas.eg2-turbo8-binding-field-proposal.v1',inputSha256:sha(input),
    observedAt:new Date().toISOString(),modelArtifactDigest:base.artifact_digest,tokenizerRevision:base.tokenizer_revision,
    proposals,writesPerformed:false,productionAdmission:false};
  const serialized = JSON.stringify(report,null,2);
  writeFileSync(output,serialized,{flag:'wx'});
  console.log(JSON.stringify({sha256:sha(serialized),collections:proposals.length,
    unresolved:proposals.map(p=>({collection:p.collection,blockers:p.blockers})),writesPerformed:false}));
} finally {
  await db.query('ROLLBACK').catch(()=>{});
  await db.end();
}
