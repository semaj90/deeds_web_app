import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT,loadRepoEnv,resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const read=p=>readFileSync('.tmp/review/'+p);
const report=JSON.parse(read('wave35-packet-rebind-review-v1.json'));
const plan=JSON.parse(read('wave35-whole-packet-rebind-plan-v1.json'));
if(report.planSha256!==sha(read('wave35-whole-packet-rebind-plan-v1.json')) ||
  report.reviews.length!==plan.results.length || report.writesPerformed!==false ||
  report.productionAdmission!==false) throw Error('REPORT_BINDING');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect(); let count=0;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  for(const r of report.reviews) {
    const {reviewChecksum,...payload}=r;
    if(sha(JSON.stringify(payload))!==reviewChecksum || r.executionAllowed!==false ||
      r.canonicalAuthority!==false || r.productionAdmission!==false || r.writesPerformed!==false ||
      !plan.results.some(p=>p.packetKey===r.packetKey)) throw Error('REVIEW_CHECKSUM');
    const packet=(await db.query('SELECT * FROM public.atlas_packets WHERE packet_key=$1',[r.packetKey])).rows[0];
    if(!packet || packet.source_ref!==r.sourceRef || packet.source_revision!==r.sourceRevision ||
      packet.workspace_revision_key!==r.expected.workspaceRevision ||
      packet.lineage_binding_checksum!==r.expected.bindingChecksum || packet.content_hash!==r.expected.legacyContentHash ||
      packet.lineage_producer_revision!==r.expected.producerRevision ||
      sha(readContainedSourceBytesV1(REPO_ROOT,r.sourceRef))!==r.sourceRevision) throw Error('PACKET_DRIFT');
    const bindings=(await db.query(`SELECT * FROM public.atlas_workspace_source_bindings WHERE repo_id='deeds-web-app'
      AND canonical_source_ref=$1 AND workspace_revision=$2 LIMIT 2`,[r.sourceRef,r.target.workspaceRevision])).rows;
    if(bindings.length!==1 || bindings[0].binding_checksum!==r.target.bindingChecksum ||
      bindings[0].producer_revision!==r.target.bindingProducerRevision || bindings[0].source_revision!==r.sourceRevision)
      throw Error('BINDING_DRIFT');
    const members=(await db.query(`SELECT l.chunk_row_id::text,l.canonical_chunk_id,l.membership_status,l.revision_status,
      l.source_namespace,l.lineage_producer_revision AS member_producer,c.workspace_revision,c.source_revision,
      c.lineage_binding_checksum,c.lineage_producer_revision,c.content_hash,c.representation_revision
      FROM public.atlas_packet_chunk_lineage l JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id
      WHERE l.packet_key=$1 LIMIT 129`,[r.packetKey])).rows;
    if(members.length!==r.members.length || members.length>128) throw Error('MEMBER_COUNT');
    for(const m of members) {
      const v=r.members.find(x=>x.chunkRowId===m.chunk_row_id && x.canonicalChunkId===m.canonical_chunk_id);
      if(!v || v.expected.workspaceRevision!==m.workspace_revision || v.expected.sourceRevision!==m.source_revision ||
        v.expected.bindingChecksum!==m.lineage_binding_checksum || v.expected.producerRevision!==m.lineage_producer_revision ||
        v.expected.contentHash!==m.content_hash || v.expected.representationRevision!==m.representation_revision ||
        v.membership.status!==m.membership_status || v.membership.revisionStatus!==m.revision_status ||
        v.membership.namespace!==m.source_namespace || v.membership.producer!==m.member_producer) throw Error('MEMBER_DRIFT');
      count++;
    }
  }
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
console.log(JSON.stringify({packets:report.reviews.length,members:count,executionAllowed:false}));
