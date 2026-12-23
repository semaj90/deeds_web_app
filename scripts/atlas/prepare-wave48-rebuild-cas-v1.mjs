import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave48-structural-rebuild-proposal-v2.json');
const plan = JSON.parse(raw);
const receipt = JSON.parse(readFileSync('.tmp/review/wave48-structural-rebuild-readback-v2.json'));
if (receipt.proposalSha256 !== sha(raw) || receipt.parserVerified !== receipt.named || plan.results.length !== 8)
  throw Error('REBUILD_READBACK_REQUIRED');
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,statement_timeout:15000});
await db.connect();
const proposals = [];
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (identity.db !== 'legal_ai_db' || identity.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  for (const row of plan.results) {
    const bytes = readContainedSourceBytesV1(REPO_ROOT,row.sourceRef);
    if ('sha256:'+sha(bytes) !== row.sourceRevision) throw Error('SOURCE_DRIFT');
    const packets = (await db.query(`SELECT p.packet_key,p.source_ref,p.source_revision,p.workspace_revision_key,
      p.content_hash,p.lineage_binding_checksum,p.lineage_producer_revision,b.content_digest,b.byte_length,
      b.binding_checksum,b.producer_revision FROM public.atlas_packets p JOIN public.atlas_workspace_source_bindings b
      ON b.repo_id='deeds-web-app' AND b.canonical_source_ref=p.source_ref AND b.source_revision=p.source_revision
      AND b.workspace_revision=p.workspace_revision_key WHERE p.packet_key=$1`,[row.packetKey])).rows;
    const p = packets[0];
    if (packets.length !== 1 || p.source_ref !== row.sourceRef || p.source_revision !== row.sourceRevision ||
      p.workspace_revision_key !== row.historicalWorkspace || p.binding_checksum !== row.workspaceBindingChecksum ||
      p.lineage_binding_checksum !== p.binding_checksum || p.content_digest !== sha(bytes) || Number(p.byte_length) !== bytes.length ||
      sha(['deeds-web-app',row.historicalWorkspace,row.sourceRef,row.sourceRevision,p.content_digest,bytes.length,p.producer_revision].join(':')) !== p.binding_checksum)
      throw Error('PACKET_BINDING_DRIFT');
    const old = (await db.query('SELECT canonical_chunk_id FROM public.atlas_packet_chunk_lineage WHERE packet_key=$1 LIMIT 1',[row.packetKey])).rows;
    const graph = (await db.query(`SELECT DISTINCT repository_id FROM public.graphify_execution_file_membership_v2
      WHERE repository_id='repo:root' AND workspace_revision=$1 AND source_ref=$2 AND code_source_revision=$3
      AND replace(content_hash,'sha256:','')=$4 AND byte_length=$5`,
      [row.historicalWorkspace,row.sourceRef,row.sourceRevision,sha(bytes),bytes.length])).rows;
    const chunks = (await db.query(`SELECT id FROM public.codebase_chunk_index WHERE source_ref=$1 AND source_revision=$2
      AND workspace_revision=$3 AND lineage_binding_checksum=$4 LIMIT 1`,
      [row.sourceRef,row.sourceRevision,row.historicalWorkspace,p.binding_checksum])).rows;
    if (old.length || chunks.length || graph.length !== 1 || graph[0].repository_id !== row.graphRepositoryId) throw Error('PREIMAGE_DRIFT');
    proposals.push({packetKey:row.packetKey,expectedOld:{sourceRef:p.source_ref,sourceRevision:p.source_revision,
      workspaceRevision:p.workspace_revision_key,contentHash:p.content_hash,lineageBindingChecksum:p.lineage_binding_checksum,
      lineageProducerRevision:p.lineage_producer_revision,membershipCount:0,matchingChunkCount:0},
      proposedRebuild:{sourceRevision:row.sourceRevision,historicalWorkspace:row.historicalWorkspace,
        sourceRepository:graph[0].repository_id,sourceSpanSetSha256:sha(JSON.stringify(row.units)),unitCount:row.units.length},
      requires:['TRUSTED_WORKSPACE_ADMISSION','CANONICAL_CHUNK_PRODUCER','SOURCE_NAMESPACE_AUTHORITY',
        'REPRESENTATION_AND_OUTBOX_RECEIPTS','SCOPED_OPERATOR_APPROVAL'],executionEligible:false});
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const report = {schema:'atlas.wave48.rebuild-cas-review.v1',mode:'PROPOSAL_ONLY',planSha256:sha(raw),
  proposals,proposalSha256:sha(JSON.stringify(proposals)),trustedWorkspaceRevision:null,writesPerformed:false,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-rebuild-cas-review-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({conditionalRebuildProposals:proposals.length,executionEligible:0}));
