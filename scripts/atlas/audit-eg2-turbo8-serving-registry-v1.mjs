import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { eg2Turbo8Mrl512RecipeRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const output = process.argv[2];
if (!output) throw new Error('NEW_REPORT_PATH_REQUIRED');
const requestedWorkspaceRevision = process.argv[3] ?? null;
if (requestedWorkspaceRevision !== null && !/^sha256:[a-f0-9]{64}$/.test(requestedWorkspaceRevision)) {
  throw new Error('WORKSPACE_REVISION_INVALID');
}
const collections = ['codebase_chunks_eg2_768_turbo8','codebase_chunks_eg2_mrl512_turbo8'];
const required = ['projectionRevision','representationRevision','embeddingModelId','embeddingModelRevision',
  'modelRevision','mrlTransformRevision','mrlParentRepresentationId','projectionInputOwner','projectionInputPrecision'];
const db = new Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)), connectionTimeoutMillis:5000, query_timeout:18000, options:'-c default_transaction_read_only=on'});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='15s'");
  const identity = (await db.query("select current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  const rows = (await db.query(`select m.collection_name,m.vector_name,m.dimensions,m.workspace_revision,
    m.payload_schema_version,m.distance_metric,m.verification_status,m.payload_sample_verified,m.verified_dimensions,
    m.details_jsonb->'eg2_turbo8_binding_v1' binding,r.upstream_model_id,r.upstream_revision,r.prompt_template_revision
    from public.atlas_qdrant_collection_mappings m
    left join public.atlas_representations r on r.representation_id='semantic_768_eg2_trt_rtx_v1'
    where m.collection_name=any($1::text[]) order by m.collection_name,m.workspace_revision`,[collections])).rows;
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_REQUIRED');
  const absentCollections = collections.filter(name => !rows.some(r => r.collection_name === name));
  const results = rows.map(r => {
    const b = r.binding ?? {};
    const missing = required.filter(k => b[k] == null || b[k] === '');
    const failures = [];
    if (r.vector_name !== 'content' || r.payload_schema_version !== 'eg2-turbo8-v1' ||
        r.distance_metric !== 'Cosine' || r.verification_status !== 'PROVENANCE_CONFIRMED' ||
        !r.payload_sample_verified || r.verified_dimensions !== r.dimensions) failures.push('MAPPING_SQL_GATE');
    if (b.schema !== 'atlas.eg2-turbo8-projection-binding.v1') failures.push('BINDING_SCHEMA');
    if (b.projectionRevision !== eg2Turbo8Mrl512RecipeRevisionV1()) failures.push('PROJECTION_REVISION');
    if (!/^sha256:[a-f0-9]{64}$/.test(b.representationRevision ?? '')) failures.push('REPRESENTATION_REVISION');
    if (b.embeddingModelId !== r.upstream_model_id || b.modelRevision !== r.upstream_revision ||
        b.embeddingModelRevision !== r.prompt_template_revision) failures.push('MODEL_OR_RECIPE_IDENTITY');
    if (b.mrlTransformRevision !== 'eg2-mrl-prefix-l2-f32-v1' ||
        b.mrlParentRepresentationId !== 'semantic_768_eg2_trt_rtx_v1') failures.push('MRL_TRANSFORM');
    if (b.projectionInputOwner !== 'public.codebase_chunk_eg2_embeddings.embedding_fp32' ||
        b.projectionInputPrecision !== 'FP32') failures.push('FP32_INPUT_OWNER');
    return {collection:r.collection_name, dimensions:r.dimensions, workspaceRevision:r.workspace_revision,
      missingBindingFields:missing, failures, qualified:!missing.length && !failures.length,
      observedPoints:b.pointsCountObserved ?? null, qualifiedRevisionPoints:b.qualifiedRevisionPoints ?? null,
      nullRevisionPoints:b.nullRevisionPoints ?? null};
  });
  await db.query('ROLLBACK');
  const workspaceCoverage = requestedWorkspaceRevision === null ? null : collections.map(collection => ({
    collection,
    matchingMappings: results.filter(r => r.collection === collection && r.workspaceRevision === requestedWorkspaceRevision).length,
    qualifiedMappings: results.filter(r => r.collection === collection && r.workspaceRevision === requestedWorkspaceRevision && r.qualified).length,
    otherWorkspaceMappings: results.filter(r => r.collection === collection && r.workspaceRevision !== requestedWorkspaceRevision).length,
  }));
  const report = {schema:'atlas.eg2-turbo8-serving-registry-audit.v1', observedAt:new Date().toISOString(),
    identity, requestedWorkspaceRevision, workspaceCoverage, projectionRevision:eg2Turbo8Mrl512RecipeRevisionV1(), absentCollections, results, writesPerformed:false,
    productionAdmission:false, scope:'REGISTRY_FIELD_AUDIT', limitations:['Does not prove live Go execution or point-level lineage.']};
  const text = JSON.stringify(report,null,2);
  writeFileSync(output,text,{flag:'wx'});
  console.log(JSON.stringify({sha256:createHash('sha256').update(text).digest('hex'),absentCollections,workspaceCoverage, results:results.map(
    ({collection,qualified,missingBindingFields,failures})=>({collection,qualified,missingBindingFields,failures})),writesPerformed:false}));
} finally {
  await db.query('ROLLBACK').catch(()=>{});
  await db.end();
}
