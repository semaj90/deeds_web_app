import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync('.tmp/review/' + p);
const proposalBytes = read('wave35-span-bound-review-v1.json');
const inputBytes = read('wave35-rebind-eg2-input-v1.json');
const proposal = JSON.parse(proposalBytes), input = JSON.parse(inputBytes);
const members = proposal.packets.flatMap(p => p.members);
const observations = input.results.flatMap(p => p.members);
if (members.length !== 33 || new Set(members.map(m => m.chunkRowId)).size !== 33 || observations.length !== 33) throw Error('SCOPE');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='15s'");
  const state = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (state.db !== 'legal_ai_db' || state.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  const registryRows = (await db.query(`SELECT representation_id,schema_version,upstream_model_id,upstream_revision,
    tokenizer_revision,artifact_digest,native_dimensions,output_dimensions,dimension_method,normalization,
    pooling,quantization,input_role,prompt_template_id,prompt_template_revision,max_input_tokens,truncation_policy
    FROM public.atlas_representations WHERE representation_id=$1`, ['semantic_768_eg2_trt_rtx_v1'])).rows;
  if (registryRows.length !== 1) throw Error('REGISTRY_NOT_UNIQUE');
  const registry = registryRows[0], registryDigest = proposeEg2RegistryRepresentationRevisionV1(registry);
  const rows = [];
  for (const p of proposal.packets) {
    const packets = (await db.query(`SELECT packet_key,source_revision,workspace_revision_key,representation_revision,
      source_representation_id,encoder_revision,lineage_binding_checksum FROM public.atlas_packets WHERE packet_key=$1`, [p.packetKey])).rows;
    if (packets.length !== 1 || packets[0].source_revision !== p.sourceRevision ||
        packets[0].workspace_revision_key !== p.expected.workspaceRevision ||
        packets[0].lineage_binding_checksum !== p.expected.bindingChecksum) throw Error('PACKET_DRIFT');
    const embeddings = (await db.query(`SELECT source_id::text,representation_id,model_revision,input_sha256,input_truncated
      FROM public.codebase_chunk_eg2_embeddings WHERE source_id=ANY($1::uuid[]) AND representation_id=$2 AND model_revision=$3 LIMIT 129`,
      [p.members.map(m => m.chunkRowId), registry.representation_id, registry.upstream_revision])).rows;
    const checks = p.members.map(m => {
      const expected = observations.filter(o => o.chunkRowId === m.chunkRowId);
      const actual = embeddings.filter(e => e.source_id === m.chunkRowId);
      if (expected.length !== 1 || actual.length !== 1) throw Error('EMBEDDING_IDENTITY_NOT_UNIQUE');
      const e = actual[0], o = expected[0];
      return { chunkRowId:m.chunkRowId, representationMatches:e.representation_id === o.representationId,
        modelMatches:e.model_revision === o.modelRevision, inputMatches:e.input_sha256 === o.inputSha256,
        inputNotTruncated:e.input_truncated === false, priorVectorValid:o.vectorValid === true };
    });
    rows.push({ packetKey:p.packetKey, packetIntegerRevision:packets[0].representation_revision,
      packetSourceRepresentationId:packets[0].source_representation_id, packetEncoderRevision:packets[0].encoder_revision,
      checks, integerToDigestBinding:'UNPROVEN' });
  }
  await db.query('ROLLBACK');
  const report = { schema:'atlas.wave35.representation-bridge-audit.v1', proposalSha256:sha(proposalBytes),
    embeddingInputSha256:sha(inputBytes), registry, registryDigest, rows,
    matchingEmbeddingMetadata:rows.flatMap(r=>r.checks).filter(c=>Object.entries(c).filter(([k])=>k!=='chunkRowId').every(([,v])=>v===true)).length,
    packetRevisionType:'INTEGER', registryDigestType:'SHA256_STRING', bridgeAuthority:false,
    canonicalAuthority:false, productionAdmission:false, writesPerformed:false };
  writeFileSync('.tmp/review/wave35-representation-bridge-audit-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({ packets:rows.length, matchingEmbeddingMetadata:report.matchingEmbeddingMetadata,
    integerRevisions:rows.map(r=>r.packetIntegerRevision), bridgeAuthority:false }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
