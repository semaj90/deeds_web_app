import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildTaskScopedEvidenceBriefV1, type EvidenceTaskScopeV1, type RankedEvidenceCandidateV1, type IndependentEvidenceReadbackV1 } from './task-scoped-evidence-brief-v1.js';
const sha=(b:Uint8Array|string)=>`sha256:${createHash('sha256').update(b).digest('hex')}`;
const scope: EvidenceTaskScopeV1={actorId:'fixture-actor',tenantId:'fixture-tenant',taskId:'fixture-task',taskRevision:sha('task'),workspaceRevision:sha('workspace'),representationId:'semantic_768',representationRevision:'fixture-model-recipe',candidateSnapshotRevision:sha('snapshot'),candidateOrdinalMapChecksum:sha('candidate-map').slice(7),featureOrdinalMapChecksum:sha('feature-map').slice(7),featureSchemaRevision:'fixture-feature-schema'};
function fixture() {
  const source=Buffer.from('😀 header\r\n  naïve café. Verify résumé!\r\nAnother line.');
  const startByte=Buffer.byteLength('😀 header\r\n');
  const endByte=source.length;
  const c:RankedEvidenceCandidateV1={...scope,packetKey:'fixture-packet',canonicalId:'fixture-candidate',sourceRef:'fixture.ts',sourceRevision:sha(source),symbolVersionId:'fixture-symbol',candidateOrdinal:8,featureOrdinal:17,startByte,endByte,spanSha256:sha(source.subarray(startByte,endByte)),upstreamScore:0};
  const r:IndependentEvidenceReadbackV1={...c,sourceBytes:source,representationAvailable:true,readbackReceiptId:'fixture-readback'};
  return {c,r,source};
}
const run=(c:RankedEvidenceCandidateV1[],r:IndependentEvidenceReadbackV1|null)=>buildTaskScopedEvidenceBriefV1({scope,query:'verify résumé',candidates:c,readback:async()=>r});
test('exact Unicode, CRLF, byte offsets and both digests',async()=>{const {c,r,source}=fixture();const b=await run([c],r);assert.equal(b.ranked[0].expectedSourceSha256,b.ranked[0].actualSourceSha256);assert.equal(b.ranked[0].expectedSpanSha256,b.ranked[0].actualSpanSha256);assert.equal(b.extractiveSummary[0].text,'Verify résumé!');for(const s of b.extractiveSummary){assert.equal(source.subarray(s.startByte,s.endByte).toString('utf8'),s.text);assert.equal(sha(source.subarray(s.startByte,s.endByte)),s.sha256)}assert.equal(b.proposedActions.length,3);assert.ok(b.proposedActions.every(a=>!a.dispatchAuthorized));assert.equal(b.contextManifestSealed,false);assert.equal(b.serverAuthorityValidated,false);assert.equal(b.learning.metrics,null)});
test('wrong full source SHA',async()=>{const {c,r}=fixture();await assert.rejects(run([c],{...r,sourceBytes:Buffer.from('changed')}),/SOURCE_SHA_MISMATCH/)});
test('wrong span SHA even when provider echoes it',async()=>{const {c,r}=fixture();const spanSha256=sha('wrong');await assert.rejects(run([{...c,spanSha256}],{...r,spanSha256}),/SPAN_SHA_MISMATCH/)});
test('mixed task ID',async()=>{const {c,r}=fixture();await assert.rejects(run([{...c,taskId:'other'}],r),/SCOPE_MISMATCH/)});
test('cross tenant',async()=>{const {c,r}=fixture();await assert.rejects(run([{...c,tenantId:'other'}],r),/SCOPE_MISMATCH/)});
test('stale workspace revision',async()=>{const {c,r}=fixture();await assert.rejects(run([{...c,workspaceRevision:sha('stale')}],r),/SCOPE_MISMATCH/)});
test('independent source revision mismatch',async()=>{const {c,r}=fixture();await assert.rejects(run([c],{...r,sourceRevision:sha('stale')}),/READBACK_IDENTITY_MISMATCH/)});
test('missing representation',async()=>{const {c,r}=fixture();await assert.rejects(run([c],{...r,representationAvailable:false}),/REPRESENTATION_UNAVAILABLE/)});
test('changed model recipe',async()=>{const {c,r}=fixture();await assert.rejects(run([c],{...r,representationRevision:'wrong'}),/READBACK_IDENTITY_MISMATCH/)});
test('truncated preview',async()=>{const {c,r}=fixture();await assert.rejects(run([{...c,exactText:'naïve'}],r),/TRUNCATED_OR_CHANGED_PREVIEW/)});
test('overlapping source spans',async()=>{const {c,r}=fixture();await assert.rejects(run([c,{...c,packetKey:'other',canonicalId:'other',candidateOrdinal:9,featureOrdinal:18}],r),/OVERLAPPING_SPANS/)});
test('zero score stays zero, missing stays null',async()=>{const {c,r}=fixture();assert.equal((await run([c],r)).ranked[0].upstreamScore,0);assert.equal((await run([{...c,upstreamScore:null}],r)).ranked[0].upstreamScore,null)});
test('NaN and absent score refused',async()=>{const {c,r}=fixture();await assert.rejects(run([{...c,upstreamScore:NaN}],r),/SCORE_INVALID/);await assert.rejects(run([{...c,upstreamScore:undefined as unknown as null}],r),/SCORE_INVALID/)});
test('ordinal rejoin mismatch',async()=>{const {c,r}=fixture();await assert.rejects(run([c],{...r,featureOrdinal:18}),/READBACK_IDENTITY_MISMATCH/)});
test('missing source readback refused',async()=>{const {c}=fixture();await assert.rejects(run([c],null),/READBACK_UNAVAILABLE/)});
test('invalid UTF-8 byte boundary even with valid digest',async()=>{const {c,r,source}=fixture();const startByte=1,endByte=4,spanSha256=sha(source.subarray(startByte,endByte));await assert.rejects(run([{...c,startByte,endByte,spanSha256}],{...r,startByte,endByte,spanSha256}),/INVALID_UTF8/)});
test('duplicate packet rejected',async()=>{const {c,r}=fixture();await assert.rejects(run([c,c],r),/DUPLICATE_IDENTITY/)});
test('same input gives same receipt',async()=>{const {c,r}=fixture();assert.equal((await run([c],r)).receiptSha256,(await run([c],r)).receiptSha256)});
test('no retrieval reranking, multiple independent candidates',async()=>{const {c,r}=fixture();const other={...c,packetKey:'second',canonicalId:'second',sourceRef:'second.ts',symbolVersionId:'second-symbol',candidateOrdinal:1,featureOrdinal:2,upstreamScore:1};const b=await buildTaskScopedEvidenceBriefV1({scope,query:'line',candidates:[c,other],readback:async(_,key)=>key===c.packetKey?r:{...r,...other}});assert.deepEqual(b.ranked.map(x=>x.packetKey),[c.packetKey,other.packetKey]);assert.equal(b.ranked[0].candidateOrdinal,8)});

test('same ordinal but different map checksum refused',async()=>{const {c,r}=fixture();await assert.rejects(run([c],{...r,candidateOrdinalMapChecksum:sha('other map').slice(7)}),/READBACK_IDENTITY_MISMATCH/)});
test('symbol version mismatch refused',async()=>{const {c,r}=fixture();await assert.rejects(run([c],{...r,symbolVersionId:'stale'}),/READBACK_IDENTITY_MISMATCH/)});
