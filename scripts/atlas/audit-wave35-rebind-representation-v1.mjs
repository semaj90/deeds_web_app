import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const input = readFileSync('.tmp/review/wave35-rebind-eg2-input-v1.json');
const members = JSON.parse(input).results.flatMap(r => r.members);
if (members.length !== 33) throw Error('SCOPE_MISMATCH');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='15s'");
  const state = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (state.db !== 'legal_ai_db' || state.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  const rows = (await db.query(`SELECT representation_id,schema_version,upstream_model_id,upstream_revision,
    tokenizer_revision,artifact_digest,native_dimensions,output_dimensions,dimension_method,normalization,
    pooling,quantization,input_role,prompt_template_id,prompt_template_revision,max_input_tokens,truncation_policy
    FROM public.atlas_representations WHERE representation_id=$1`,
    ['semantic_768_eg2_trt_rtx_v1'])).rows;
  if (rows.length !== 1) throw Error('REGISTRY_IDENTITY_NOT_UNIQUE');
  const registry = rows[0];
  const proposedRevision = proposeEg2RegistryRepresentationRevisionV1(registry);
  const checks = members.map(m => ({
    chunkRowId: m.chunkRowId,
    matches: m.representationId === registry.representation_id && m.modelRevision === registry.upstream_revision
      && m.inputMatches === true && m.vectorValid === true && m.inputTruncated === false && m.sourceRevisionMatches === true
  }));
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave35.rebind-representation-audit.v1',
    inputSha256: 'sha256:' + createHash('sha256').update(input).digest('hex'),
    registry, proposedRevision, checks, matchingMembers: checks.filter(c => c.matches).length,
    revisionAuthority: 'CONTENT_DIGEST_PROPOSAL', packetRevisionBindingVerified: false,
    writesPerformed: false, productionAdmission: false };
  writeFileSync('.tmp/review/wave35-rebind-representation-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ matchingMembers: report.matchingMembers, proposedRevision, packetRevisionBindingVerified: false }));
} finally {
  try { await db.query('ROLLBACK'); } finally { await db.end(); }
}
