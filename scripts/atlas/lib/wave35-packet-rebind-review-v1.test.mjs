import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildPacketRebindReviewV1 as build} from './wave35-packet-rebind-review-v1.mjs';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
function fixture() {
  const sourceBytes=Buffer.from('function example() {}'),rev=sha(sourceBytes),target='sha256:'+'b'.repeat(64);
  const packet={packet_key:'packet:1',source_ref:'src/a.ts',source_revision:rev,
    workspace_revision_key:'sha256:'+'a'.repeat(64),lineage_binding_checksum:'old',lineage_producer_revision:'producer',content_hash:'legacy'};
  const binding={canonical_source_ref:packet.source_ref,source_revision:rev,workspace_revision:target,
    content_digest:rev.slice(7),byte_length:sourceBytes.length,producer_revision:'source:v1',
    binding_checksum:sha(['deeds-web-app',target,packet.source_ref,rev,rev.slice(7),sourceBytes.length,'source:v1'].join(':')).slice(7)};
  const member={chunk_row_id:'row:1',canonical_chunk_id:'fullrepo:src/a.ts:0',chunk_id:'fullrepo:src/a.ts:0',
    source_ref:packet.source_ref,chunk_source_ref:packet.source_ref,relative_path:packet.source_ref,
    source_revision:rev,chunk_source_revision:rev,workspace_revision:packet.workspace_revision_key,
    lineage_binding_checksum:'old',revision_status:'PROVEN',membership_status:'EXACT_SINGLE_MEMBER',
    member_producer:'lineage:v1',source_namespace:'workspace:1',content:sourceBytes.toString(),
    content_hash:sha('src/a.ts:0:'+sourceBytes).slice(7),file_content_hash:rev.slice(7)};
  return {packet,members:[member],binding,sourceBytes,authority:{valid:true,scope:'CANONICAL_SOURCE_BINDING_WRITE',workspaceRevision:target}};
}
test('produces deterministic review without execution or legacy hash changes',()=>{
  const f=fixture(),r=build(f);
  assert.equal(r.executionAllowed,false); assert.equal(r.expected.legacyContentHash,'legacy');
  assert.equal(r.reviewChecksum,build(f).reviewChecksum);
});
test('rejects missing authority, altered bindings and partial membership',()=>{
  const f=fixture(); assert.throws(()=>build({...f,authority:null}));
  assert.throws(()=>build({...f,binding:{...f.binding,binding_checksum:'wrong'}}));
  assert.throws(()=>build({...f,members:[...f.members,...f.members]}));
  assert.throws(()=>build({...f,members:[{...f.members[0],workspace_revision:'wrong'}]}));
});
