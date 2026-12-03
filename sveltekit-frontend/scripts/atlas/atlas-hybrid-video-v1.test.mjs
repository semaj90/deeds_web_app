import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildTaskEvidenceBriefV1 } from '../../src/lib/server/atlas/recommendations/unsupervised-evidence-brief-v1.ts';
import { dhash9x8V1, hamming64V1, shortlistBrowserKeyframesV1, attachVisionModelProposalV1,
  recommendBrowserVideoTierV1, startBrowserKeyframeSamplingV1 } from '../../src/lib/evidence/video/browser-keyframe-proposals-v1.ts';
const sha = x => `sha256:${createHash('sha256').update(x).digest('hex')}`;
const ws=sha('ws'), rev=sha('source'), receipt=sha('receipt');
const c = (text, index, extra={}) => ({packetKey:`p${index}`,candidateOrdinal:index,sourceRef:`src/${index}.ts`,sourceRevision:rev,
  workspaceRevision:ws,sourceSpanStartByte:10,sourceSpanEndByte:10+Buffer.byteLength(text),sourceSpanSha256:sha(text),
  verifiedSpanText:text,fusedRank:index+1,...extra});
const request = (candidates, overrides={}) => ({taskId:'task-5',query:'fix emoji function error',workspaceRevision:ws,
  representationRevision:'eg2_768_revision_v1',ordinalMapChecksum:'d'.repeat(64),retrievalReceiptSha256:receipt,candidates,...overrides});
const gray = pattern => Uint8Array.from({length:72},(_,i)=>pattern==='ramp' ? (i%9)*20 : pattern==='reverse' ? (8-i%9)*20 : 128);

test('extractive summaries are original-source spans with exact UTF-8 byte ranges and sha256',()=>{
  const text='😀 function returns valid data. The error handler rejects the broken input.';
  const b=buildTaskEvidenceBriefV1(request([c(text,0)]));
  assert.equal(b.mode,'PROPOSAL_ONLY'); assert.equal(b.sourceAuthority,'CALLER_MUST_SEAL_WITH_ACE');
  assert.equal(b.hiddenReasoningStored,false); assert.equal(b.writesPerformed,false);
  const excerpt=b.excerpts[0].snippet; const bytes=Buffer.from(text);
  assert.equal(bytes.subarray(excerpt.startByte-10,excerpt.endByte-10).toString(),excerpt.text);
  assert.equal(sha(excerpt.text),excerpt.sha256); assert.equal(b.nextActions.length,1);
});

test('deterministic digest and downstream selection do not fabricate fusion scores',()=>{
  const candidates=[c('Function error needs a test.',0),c('Function error needs a test.',1),c('Related helper calls the function.',2)];
  const a=buildTaskEvidenceBriefV1(request(candidates));const b=buildTaskEvidenceBriefV1(request(candidates));
  assert.equal(a.contentSha256,b.contentSha256);
  assert.equal(a.excerpts[0].fusedRank,1);assert.ok(a.excerpts.every(x=>x.fusedRank>=1));
});

test('invalid digest, duplicate ordinal, stale workspace and NaN scores fail closed',()=>{
  assert.throws(()=>buildTaskEvidenceBriefV1(request([c('a valid sentence.',0,{sourceSpanSha256:sha('wrong')})])),/HASH_MISMATCH/);
  assert.throws(()=>buildTaskEvidenceBriefV1(request([c('x.',0),c('y.',0,{packetKey:'unique'})])),/DUPLICATE/);
  assert.throws(()=>buildTaskEvidenceBriefV1(request([c('x.',0,{workspaceRevision:sha('stale')})])),/WORKSPACE/);
  assert.throws(()=>buildTaskEvidenceBriefV1(request([c('text.',0,{laneDiagnostics:{mrl512:NaN}})])),/DIAGNOSTIC/);
});

test('enforces candidate and span byte budgets',()=>{
  assert.throws(()=>buildTaskEvidenceBriefV1(request([c('x'.repeat(17000),0)])),/RANGE_INVALID/);
  assert.throws(()=>buildTaskEvidenceBriefV1(request([c('text.',0)],{maxExcerpts:25})),/BUDGET_OUT_OF_BOUNDS/);
  assert.throws(()=>buildTaskEvidenceBriefV1(request(Array.from({length:65},(_,i)=>c('hello world.',i)))),/COUNT_OUT_OF_BOUNDS/);
});

test('dhash has deterministic high bit order and 64-bit hamming',()=>{
  assert.equal(dhash9x8V1(gray('ramp')).toString(16),'0');
  assert.equal(dhash9x8V1(gray('reverse')).toString(16),'ffffffffffffffff');
  assert.equal(hamming64V1(dhash9x8V1(gray('ramp')),dhash9x8V1(gray('reverse'))),64);
});

test('keyframe shortlisting preserves PTS and selects changed and periodic frames',()=>{
  const frames=[
    {frameIndex:0,timestampMs:0,gray9x8:gray('ramp')},
    {frameIndex:1,timestampMs:500,gray9x8:gray('ramp')},
    {frameIndex:2,timestampMs:1000,gray9x8:gray('reverse')},
    {frameIndex:3,timestampMs:6000,gray9x8:gray('reverse')}
  ];
  const out=shortlistBrowserKeyframesV1({sourceRef:'webrtc:test',frames});
  assert.deepEqual(out.proposals.map(x=>x.reason),['FIRST','SCENE_CHANGE','PERIODIC']);
  assert.deepEqual(out.proposals.map(x=>x.timestampMs),[0,1000,6000]);
  assert.equal(out.sourceHashVerified,false);assert.equal(out.rawVideoUploaded,false);
});

test('keyframe shortlisting rejects nonmonotonic timestamps and invalid frame lengths',()=>{
  assert.throws(()=>shortlistBrowserKeyframesV1({sourceRef:'x',frames:[
    {frameIndex:0,timestampMs:400,gray9x8:gray('ramp')},{frameIndex:1,timestampMs:300,gray9x8:gray('reverse')}]}),/MONOTONIC/);
  assert.throws(()=>dhash9x8V1(new Uint8Array(70)),/GRAY_9X8/);
});

test('video model results are proposed and bound to the sampled frame hash',()=>{
  const f=shortlistBrowserKeyframesV1({sourceRef:'test',frames:[{frameIndex:0,timestampMs:0,gray9x8:gray('ramp')}]}).proposals[0];
  const withYolo=attachVisionModelProposalV1(f,{provider:'YOLOX',modelRevision:'revision-1',sampleDhashHex:f.dhashHex,labels:['car'],scores:[0.9],status:'PROPOSED'});
  assert.equal(withYolo.analysis[0].status,'PROPOSED'); assert.equal(f.analysis.length,0);
  assert.throws(()=>attachVisionModelProposalV1(f,{provider:'SAM2',modelRevision:'revision-1',sampleDhashHex:'deadbeef',labels:['car'],scores:[0.9],status:'PROPOSED'}),/INVALID/);
});

test('browser memory policy is advisory, queue bounded and hidden pages pause',()=>{
  assert.equal(recommendBrowserVideoTierV1({activeDerivedBytes:100,pendingFrameBytes:100,queuedFrames:1,frameProcessingP95Ms:10,pageHidden:false}),'NORMAL');
  assert.equal(recommendBrowserVideoTierV1({activeDerivedBytes:100,pendingFrameBytes:100,queuedFrames:3,frameProcessingP95Ms:10,pageHidden:false}),'DOWNSAMPLE');
  assert.equal(recommendBrowserVideoTierV1({activeDerivedBytes:100,pendingFrameBytes:100,queuedFrames:4,frameProcessingP95Ms:10,pageHidden:false}),'PAUSE');
  assert.equal(recommendBrowserVideoTierV1({activeDerivedBytes:100,pendingFrameBytes:100,queuedFrames:0,frameProcessingP95Ms:10,pageHidden:true}),'PAUSE');
});

test('browser frame capture requires explicit consent and native frame callback',()=>{
  assert.throws(()=>startBrowserKeyframeSamplingV1({video:null,userConsented:true,sourceRef:'x',onFrame:()=>{}}),/UNAVAILABLE/);
  assert.throws(()=>startBrowserKeyframeSamplingV1({video:{},userConsented:false,sourceRef:'x',onFrame:()=>{}}),/CONSENT/);
});

// Interface-only smoke: fabricate an isolated fixture to test the *adapter*, never call it an admitted live packet.
test('qualified Top-K adapter requires admitted status and exact canonical identity',async()=>{
  const {buildTaskEvidenceBriefFromQualifiedTopKV1}=await import('../../src/lib/server/atlas/recommendations/unsupervised-evidence-brief-v1.ts');
  const text='A current function returns the expected value.';
  const ordinalMap={workspaceRevision:ws,ordinalMapChecksum:'f'.repeat(64),candidates:[{
    candidateOrdinal:0,packetKey:'pk',degradedIdentity:false,sourceRef:'src/a.ts',sourceRevision:rev,workspaceRevision:ws}]};
  const executionResult={status:'QUALIFIED_ADMITTED',verification:{status:'VERIFIED_PASS'},contextManifestAdmission:{status:'ADMITTED'},
    evidence:{qualified:[{ordinal:0,rank:1,sourceRef:'src/a.ts',sourceRevision:rev,byteStart:40,byteEnd:40+Buffer.byteLength(text),text}]}};
  const p={taskId:'task-1',query:'current function',representationRevision:'eg2-768',retrievalReceiptSha256:receipt,ordinalMap,executionResult};
  assert.equal(buildTaskEvidenceBriefFromQualifiedTopKV1(p).excerpts[0].packetKey,'pk');
  assert.throws(()=>buildTaskEvidenceBriefFromQualifiedTopKV1({...p,executionResult:{...executionResult,status:'BLOCKED_CONTEXT_ADMISSION'}}),/NOT_ADMITTED/);
  assert.throws(()=>buildTaskEvidenceBriefFromQualifiedTopKV1({...p,ordinalMap:{...ordinalMap,candidates:[{...ordinalMap.candidates[0],sourceRevision:sha('stale')}]} }),/IDENTITY_MISMATCH/);
});

test('sequential vision adapters close frame handles and retain revision-qualified proposals',async()=>{
  const {evaluateSelectedKeyframesV1}=await import('../../src/lib/evidence/video/browser-keyframe-proposals-v1.ts');
  const selected=shortlistBrowserKeyframesV1({sourceRef:'test',frames:[{frameIndex:0,timestampMs:0,gray9x8:gray('ramp')},
    {frameIndex:1,timestampMs:1000,gray9x8:gray('reverse')}]}).proposals;
  let closed=0, called=0;
  const r=await evaluateSelectedKeyframesV1({selected,userConsented:true,maxFrames:2,
    loadFrame:async()=>({width:320,height:240,close(){closed++}}),
    readMemoryPressure:()=>({activeDerivedBytes:0,pendingFrameBytes:0,queuedFrames:0,frameProcessingP95Ms:2,pageHidden:false}),
    adapters:[{provider:'YOLOX',modelRevision:'fixed-revision',async analyze(){called++;return{labels:['car'],scores:[0.7]}}}]});
  assert.equal(r.status,'PROPOSAL_ONLY');assert.equal(r.frames.length,2);assert.equal(r.frames[0].analysis[0].provider,'YOLOX');
  assert.equal(r.frames[0].analysis[0].modelRevision,'fixed-revision');assert.equal(closed,2);assert.equal(called,2);
});

test('no model inference if memory policy blocks; failed adapter is not silently promoted',async()=>{
  const {evaluateSelectedKeyframesV1}=await import('../../src/lib/evidence/video/browser-keyframe-proposals-v1.ts');
  const selected=shortlistBrowserKeyframesV1({sourceRef:'test',frames:[{frameIndex:0,timestampMs:0,gray9x8:gray('ramp')}]}).proposals;
  let loaded=0;
  const blocked=await evaluateSelectedKeyframesV1({selected,userConsented:true,
    loadFrame:async()=>{loaded++;return{width:1,height:1,close(){}}},
    readMemoryPressure:()=>({activeDerivedBytes:0,pendingFrameBytes:0,queuedFrames:4,frameProcessingP95Ms:2,pageHidden:false}),
    adapters:[{provider:'SAM2',modelRevision:'rev',async analyze(){return{labels:['obj'],scores:[0.5]}}}]});
  assert.equal(blocked.status,'BLOCKED_RESOURCE_POLICY'); assert.equal(loaded,0);
  let closed=0;
  const fail=await evaluateSelectedKeyframesV1({selected,userConsented:true,
    loadFrame:async()=>({width:1,height:1,close(){closed++}}),
    readMemoryPressure:()=>({activeDerivedBytes:0,pendingFrameBytes:0,queuedFrames:0,frameProcessingP95Ms:1,pageHidden:false}),
    adapters:[{provider:'SAM2',modelRevision:'rev',async analyze(){throw new Error('model unavailable')}}]});
  assert.equal(fail.errors.length,1);assert.equal(fail.frames[0].analysis.length,0);assert.equal(closed,1);
});