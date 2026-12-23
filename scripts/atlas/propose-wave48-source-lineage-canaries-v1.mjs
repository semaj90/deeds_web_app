import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave48-frozen-enriched-v4.ndjson');
const manifest = JSON.parse(readFileSync('.tmp/review/wave48-frozen-enriched-v4.json'));
if (sha(raw) !== manifest.payloadSha256) throw Error('CORPUS_DRIFT');
const corpus = raw.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const refs = [...new Set(corpus.filter(r => r.coordinateSpace === 'SOURCE_UTF8_BYTES').map(r => r.sourceRef))];
const root = realpathSync('.');
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,
  statement_timeout:10000,options:'-c default_transaction_read_only=on'});
const proposals = [], rejected = [];
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const state = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (state.db !== 'legal_ai_db' || state.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  const packets = (await db.query(`SELECT p.packet_key,p.source_ref,p.source_revision,p.workspace_revision_key,
    p.workspace_id,p.content_hash,p.lineage_binding_checksum FROM public.atlas_packets p
    WHERE p.source_ref=ANY($1::text[]) AND p.workspace_revision_key IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)
    ORDER BY p.packet_key LIMIT 64`,[refs])).rows;
  for (const p of packets) {
    if (proposals.length === 8) break;
    try {
      const workspace = p.workspace_revision_key;
      if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '')) throw Error('WORKSPACE_IDENTITY');
      const bindings = (await db.query(`SELECT content_digest,byte_length,binding_checksum,producer_revision
        FROM public.atlas_workspace_source_bindings WHERE repo_id='deeds-web-app' AND canonical_source_ref=$1
        AND source_revision=$2 AND workspace_revision=$3`,[p.source_ref,p.source_revision,workspace])).rows;
      if (bindings.length !== 1 || !p.workspace_id || !p.lineage_binding_checksum) throw Error('BINDING_MISSING');
      const b = bindings[0], file = realpathSync(path.resolve(root,p.source_ref));
      if (!file.startsWith(root + path.sep)) throw Error('SOURCE_SCOPE');
      const bytes = readFileSync(file), digest = sha(bytes);
      const checksum = sha(['deeds-web-app',workspace,p.source_ref,p.source_revision,digest,bytes.length,b.producer_revision].join(':'));
      if (p.source_revision !== 'sha256:' + digest || b.content_digest?.replace(/^sha256:/,'') !== digest ||
          Number(b.byte_length) !== bytes.length || !b.producer_revision || b.binding_checksum !== checksum)
        throw Error('SOURCE_BINDING_MISMATCH');
      const members = (await db.query(`SELECT id::text,chunk_id,content,content_hash,representation_revision
        FROM public.codebase_chunk_index WHERE source_ref=$1 AND source_revision=$2 AND workspace_revision=$3
        AND lineage_binding_checksum=$4 ORDER BY chunk_id LIMIT 65`,
        [p.source_ref,p.source_revision,workspace,p.lineage_binding_checksum])).rows;
      if (!members.length || members.length > 64 || new Set(members.map(m => m.id)).size !== members.length)
        throw Error('MEMBERSHIP_BOUND');
      const verified = members.map(m => {
        const span = qualifyNormalizedLineEndingSpanV1({sourceBytes:bytes,chunkContent:m.content,sourceRef:p.source_ref});
        if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || !verifyNormalizedLineEndingSpanReadbackV1({
          descriptor:span,sourceBytes:bytes,chunkBytes:Buffer.from(m.content),expectedSourceRef:p.source_ref,
          expectedSourceRevision:p.source_revision}).verified) throw Error('SPAN_MISMATCH');
        return {chunkRowId:m.id,canonicalChunkId:m.chunk_id,expectedContentHash:m.content_hash,
          representationRevision:m.representation_revision,span};
      });
      proposals.push({packetKey:p.packet_key,sourceRef:p.source_ref,sourceRevision:p.source_revision,
        storedWorkspaceRevision:workspace,expectedPacketHash:p.content_hash,expectedOldMembershipCount:0,
        workspaceBindingChecksum:checksum,lineageBindingChecksum:p.lineage_binding_checksum,members:verified,
        requiresCanonicalProducerValidation:true,executionEligible:false});
    } catch (e) { rejected.push({packetKey:p.packet_key,reason:e.message}); }
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const report = {schema:'atlas.wave48.source-lineage-proposal.v1',inputSha256:sha(raw),scope:'FROZEN_SOURCE_REFS_MAX_64_PACKETS',
  trustedWorkspaceRevision:null,blocker:'NO_OPERATOR_PIN',proposals,rejected,
  proposalChecksum:sha(JSON.stringify(proposals)),writesPerformed:false,canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-source-lineage-proposal-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({proposals:proposals.length,rejected:rejected.length}));
