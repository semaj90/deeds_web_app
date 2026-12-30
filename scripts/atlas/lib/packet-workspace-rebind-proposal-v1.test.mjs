import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyPacketWorkspaceRebindV1 as classify} from './packet-workspace-rebind-proposal-v1.mjs';
import {createHash} from 'node:crypto';
import { qualifyChunkSourceSpanV1 } from './chunk-source-span-v1.mjs';
import { bindingChecksum } from './workspace-source-binding-reconciliation-v1.mjs';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {comparePacketMembersV1,indexFrozenMembershipsV1,verifyExactLineageCanaryMemberV1,verifyRebindChunkV1,verifyPacketReviewScopeV1}
  from './packet-workspace-rebind-proposal-v1.mjs';
const sha = data => createHash('sha256').update(data).digest('hex');

test('exact lineage canaries rederive the binding, chunk identity, and persisted UTF-8 span', () => {
  const repo = 'deeds-web-app';
  const sourceRef = 'src/example.ts';
  const sourceBytes = Buffer.from('é\nexport const ready = true;\n');
  const content = 'export const ready = true;';
  const digest = sha(sourceBytes);
  const sourceRevision = 'sha256:' + digest;
  const workspaceRevision = 'sha256:' + 'a'.repeat(64);
  const producerRevision = 'workspace-revision-content-reconciliation.v1:test';
  const checksum = bindingChecksum({ repoId: repo, workspaceRevision, sourceRef, sourceRevision,
    contentDigest: digest, byteLength: sourceBytes.length, producerRevision });
  const packet = {
    source_ref: sourceRef, source_revision: sourceRevision, workspace_revision_key: workspaceRevision,
    content_digest: digest, byte_length: sourceBytes.length, producer_revision: producerRevision,
    packet_producer_revision: producerRevision, binding_checksum: checksum, lineage_binding_checksum: checksum,
  };
  const chunk = {
    chunk_row_id: 'stored-row', chunk_id: `fullrepo:${sourceRef}@${sourceRevision}:0`,
    chunk_source_ref: sourceRef, chunk_source_revision: sourceRevision, chunk_workspace_revision: workspaceRevision,
    relative_path: sourceRef, file_content_hash: digest, content,
    chunk_hash: sha(`${sourceRef}:0:${content}`),
    chunk_binding_checksum: checksum, chunk_producer_revision: producerRevision,
    representation_revision: 'semantic_768@v1',
    extraction_recipe_revision: 'sha256:' + 'b'.repeat(64),
    source_span: qualifyChunkSourceSpanV1({ sourceBytes, chunkContent: content, sourceRef,
      startByte: 3, endByte: 3 + Buffer.byteLength(content) }),
  };
  const verify = (overrides = {}, packetOverrides = {}) => verifyExactLineageCanaryMemberV1({
    repo, sourceBytes, packet: { ...packet, ...packetOverrides }, chunk: { ...chunk, ...overrides },
  });
  assert.equal(verify().span.startByte, 3);
  assert.equal(verify({ chunk_id: `fullrepo:${sourceRef}:0` }).canonicalChunkId, `fullrepo:${sourceRef}:0`);
  assert.throws(() => verify({ representation_revision: null }), /REPRESENTATION_REVISION_MISSING/);
  assert.throws(() => verify({ chunk_hash: sha(content) }), /CHUNK_PRODUCER_IDENTITY_UNQUALIFIED/);
  assert.throws(() => verify({ chunk_id: `fullrepo:${sourceRef}@sha256:${'f'.repeat(64)}:0` }), /CHUNK_PRODUCER_IDENTITY_UNQUALIFIED/);
  assert.throws(() => verify({ chunk_producer_revision: 'wrong' }), /CHUNK_SOURCE_BINDING_UNQUALIFIED/);
  assert.throws(() => verify({ chunk_workspace_revision: null }), /CHUNK_SOURCE_BINDING_UNQUALIFIED/);
  assert.throws(() => verify({ source_span: { ...chunk.source_span, startByte: 2 } }), /CHUNK_PRODUCER_SPAN_UNQUALIFIED/);
  assert.throws(() => verify({ source_span: { ...chunk.source_span, method: 'UNIQUE_EXACT_CONTENT_MATCH' } }), /CHUNK_PRODUCER_SPAN_UNQUALIFIED/);
  assert.throws(() => verify({}, { binding_checksum: 'f'.repeat(64) }), /PACKET_SOURCE_BINDING_UNQUALIFIED/);
});
const base={packetKey:'packet:1',historicalWorkspace:'old',targetWorkspace:'new',
  historicalPacketChecksum:'old-check',historicalSourceChecksum:'old-check',
  currentSourceVerified:true,currentSourceChecksum:'new-check',historicalMembershipQualified:true};
test('historically valid membership requires current workspace review',()=>{
  assert.equal(classify(base),'REVIEW_PACKET_WORKSPACE_REBIND');
  assert.equal(classify({...base,targetWorkspace:'old'}),'RECHECK_READER');
});
test('missing or conflicting provenance never becomes a rebind',()=>{
  assert.equal(classify({...base,historicalMembershipQualified:false}),'REVIEW_MISSING_MEMBERSHIP');
  assert.equal(classify({...base,historicalPacketChecksum:'other'}),'REVIEW_HISTORICAL_BINDING');
  assert.equal(classify({...base,currentSourceVerified:false}),'REVIEW_SOURCE_BINDING');
  assert.equal(classify({...base,currentSourceChecksum:null}),'REVIEW_SOURCE_BINDING');
});

const rows = [1,2].map(i=>({packetKey:'p',chunkRowId:'id'+i,canonicalChunkId:'chunk'+i,
  sourceRevision:'source',sourceNamespace:'workspace:1',evidenceRefs:['original.json']}));
test('whole membership requires exact identities and provenance independent of order',()=>{
  assert.equal(comparePacketMembersV1(rows,[...rows].reverse()),true);
  for (const other of [[],[rows[0]],[rows[0],rows[0]],[...rows,rows[1]],
      ...['sourceRevision','canonicalChunkId','sourceNamespace','evidenceRefs','chunkRowId'].map(
        k=>[rows[0],{...rows[1],[k]:'other'}])]) assert.equal(comparePacketMembersV1(rows,other),false);
});
test('a valid empty later freeze cannot attest older live members',()=>{
  const doc={schema:'atlas.pkt-lineage-current-single-chunk-frozen-proposal.v1',
    mode:'READ_ONLY_PROPOSAL_FREEZE',writesPerformed:false,proposedMembershipRows:[],
    proposedMembershipRowCount:0,proposedMembershipSetChecksum:'sha256:'+sha('[]')};
  assert.equal(comparePacketMembersV1(indexFrozenMembershipsV1(doc).get('p'),rows),false);
  for(const change of [{proposedMembershipRowCount:2},{proposedMembershipRows:rows,proposedMembershipRowCount:2},
    {writesPerformed:true},{writesPerformed:undefined}]) {
    assert.throws(()=>indexFrozenMembershipsV1({...doc,...change}),/INTEGRITY_FAILED/);
  }
});
test('exact UTF-8 source still conflicts with a populated prior workspace',()=>{
  const source = Buffer.from('αβ\r\nx');
  const sourceRevision='sha256:'+sha(source);
  const expected={id:'1',sourceRef:'src/a',chunkId:'fullrepo:src/a:0',sourceRevision,storedWorkspace:'old',targetWorkspace:'new'};
  const chunk={id:'1',relative_path:'src/a',source_ref:'src/a',chunk_id:expected.chunkId,content:'β\nx',
    source_revision:sourceRevision,workspace_revision:'old',content_hash:sha('src/a:0:β\nx'),file_content_hash:sha(source)};
  const binding={canonical_source_ref:'src/a',workspace_revision:'new',source_revision:sourceRevision,
    byte_length:source.length,content_digest:sha(source),producer_revision:'v1',path_count:1,
    binding_checksum:sha(['deeds-web-app','new','src/a',sourceRevision,sha(source),source.length,'v1'].join(':'))};
  const verify=(c=chunk,b=binding,s=source)=>verifyRebindChunkV1(expected,c,s,b,[sourceRevision]);
  const result=verify();
  assert.equal(result.startByte,2);
  assert.equal(result.endByte,source.length);
  assert.equal(result.mirrorPolicy,'CHUNK_BINDING_WORKSPACE_REVISION_CONFLICT');
  assert.equal(result.chunkProducerMissing,true);
  assert.throws(()=>verify({...chunk,content:'changed'}),/DRIFT/);
  assert.throws(()=>verify(chunk,{...binding,binding_checksum:'wrong'}),/TARGET_BINDING_DRIFT/);
  assert.throws(()=>verify(chunk,binding,Buffer.from('β\nx')),/DRIFT/);
});
test('a plan cannot borrow another frozen cohort or ordinal map',()=>{
  const revision='sha256:'+sha('x');
  const ordinalMap=[{contentDigest:revision,ordinal:0,sourceRef:'src/a',sourceRevision:revision,workspaceRevision:revision}];
  const ordinalMapSha256='sha256:'+sha(JSON.stringify(ordinalMap));
  const body={ordinalMap,ordinalMapSha256,repoId:'deeds-web-app',schema:'atlas.svelte-source-test-cohort.v1',workspaceRevision:revision};
  const bytes=Buffer.from(JSON.stringify({...body,checksum:'sha256:'+sha(JSON.stringify(body))}));
  const plan={cohortSha256:sha(bytes),ordinalMapSha256,workspaceRevision:revision,rows:1,
    results:[{...ordinalMap[0],disposition:'BIND',sourceVerified:true,bindingVerified:true,targetWorkspace:revision}]};
  verifyPacketReviewScopeV1(plan,bytes);
  assert.throws(()=>verifyPacketReviewScopeV1({...plan,ordinalMapSha256:'other'},bytes),/SCOPE_MISMATCH/);
  assert.throws(()=>verifyPacketReviewScopeV1({...plan,results:[{...plan.results[0],sourceRef:'other'}]},bytes),/FILE_DRIFT/);
});
test('the freeze CLI refuses an existing evidence path before connecting',()=>{
  const root=fileURLToPath(new URL('../../../',import.meta.url));
  const path='docs/reports/pkt-lineage-current-single-chunk-frozen-proposal-v1.json';
  const digest=()=>sha(readFileSync(new URL('../../../'+path,import.meta.url)));
  const before=digest();
  const child=spawnSync(process.execPath,['scripts/atlas/freeze-pkt-lineage-current-single-chunk-v1.mjs'],
    {cwd:root,encoding:'utf8',timeout:5000,env:{...process.env,DATABASE_URL:'postgresql://127.0.0.1:1/disabled'}});
  assert.equal(child.status,1);
  assert.match(child.stderr,/FROZEN_PROPOSAL_EXISTS/);
  assert.equal(digest(),before);
});
