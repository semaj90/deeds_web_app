import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const root = realpathSync('.');
const base = '.tmp/review/wave48-frozen-enriched-v4';
const manifest = JSON.parse(read(base+'.json'));
const raw = read(base+'.ndjson');
if (sha(raw) !== manifest.payloadSha256) throw Error('CORPUS_DRIFT');
const rows = raw.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const family = ref => ref.split('/').slice(0,ref.startsWith('sveltekit-frontend/')?4:2).join('/');
const familySplit = new Map();
for (const r of rows.filter(r=>r.coordinateSpace==='SOURCE_UTF8_BYTES')) {
  const k=family(r.sourceRef);
  if (familySplit.has(k) && familySplit.get(k).split!==r.split) throw Error('FAMILY_LEAKAGE');
  familySplit.set(k,{split:r.split,groupId:r.splitGroup});
}
function splitFor(ref) {
  const k=family(ref), existing=familySplit.get(k);
  if (existing) return existing;
  const n=parseInt(sha('domain-family:'+k).slice(0,8),16)%100;
  const value={split:n<70?'train':n<85?'validation':'holdout',groupId:'family:'+k};
  familySplit.set(k,value); return value;
}
const domainRaw = read('.tmp/review/wave35-domain-review-v1.ndjson');
const domainCandidates = domainRaw.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const domain = [], rejected = [];
for (const d of domainCandidates) {
  try {
    const file=realpathSync(path.resolve(root,d.sourceRef));
    if (!file.startsWith(root+path.sep)) throw Error('SCOPE');
    const bytes=read(file), span=bytes.subarray(d.byteStart,d.byteEnd);
    if (`sha256:${sha(bytes)}` !== d.sourceRevision || d.byteStart < 0 || d.byteEnd > bytes.length ||
        d.byteEnd <= d.byteStart || sha(span) !== d.contentSha256) throw Error('DRIFT');
    domain.push({...d, ...splitFor(d.sourceRef), text:new TextDecoder('utf-8',{fatal:true}).decode(span),reviewedDomain:null,
      reviewer:null,trainingEligible:false});
  } catch (e) { rejected.push({candidateId:d.candidateId,reason:e.message}); }
}
// Fill missing review slots with source-bound declarations, without assigning a domain.
for (const r of rows.filter(r=>r.coordinateSpace==='SOURCE_UTF8_BYTES')) {
  if (domain.length >= 500) break;
  if (domain.some(d=>d.sourceRef===r.sourceRef && d.byteStart===r.startByte)) continue;
  domain.push({candidateId:r.candidateId,sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,
    byteStart:r.startByte,byteEnd:r.endByte,contentSha256:r.contentSha256,text:r.text,
    split:r.split,groupId:r.splitGroup,proposedDomain:null,reviewedDomain:null,reviewer:null,trainingEligible:false});
}
// Generate source-bound test prompts with provisional expected IDs. These are
// synthetic retrieval checks and require independent relevance review.
const usable=rows.filter(r=>r.coordinateSpace==='SOURCE_UTF8_BYTES' && r.symbolName && r.signature);
const kinds=['EXACT_SYMBOL','SEMANTIC','DOMAIN','MULTI_HOP','STALE_SOURCE','MISSING_IMPLEMENTATION','NO_ANSWER'];
const queries=usable.slice(0,500).map((r,i)=>{
  const kind=kinds[i%kinds.length];
  const prompts={EXACT_SYMBOL:`Find the declaration of ${r.symbolName}`,
    SEMANTIC:`Find the implementation described by ${r.signature}`,
    DOMAIN:`Find the ${r.sourceRef.split('/').slice(0,3).join('/')} implementation of ${r.symbolName}`,
    MULTI_HOP:`Find ${r.symbolName} and its direct dependencies in ${r.sourceRef}`,
    STALE_SOURCE:`Find ${r.symbolName} at a revision other than ${r.sourceRevision}`,
    MISSING_IMPLEMENTATION:`Find an implementation of ${r.symbolName} in an unverified workspace`,
    NO_ANSWER:`Find a source-qualified implementation of absent-test-symbol-${r.candidateId}`};
  const negative=['STALE_SOURCE','MISSING_IMPLEMENTATION','NO_ANSWER'].includes(kind);
  return {ordinal:i,query:prompts[kind],queryKind:kind,expectedCandidateIds:negative?[]:[r.candidateId],
    anchorCandidateId:r.candidateId,sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,
    splitGroup:r.splitGroup,split:r.split,reviewedBy:null,labelStatus:'PROVISIONAL_SOURCE_MATCH',trainingEligible:false};
});
const tasksRaw=read('.tmp/review/wave48-disjoint-review-v1.jsonl');
const taskRows=tasksRaw.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const byKey=new Map(usable.map(r=>[JSON.stringify([r.sourceRef,r.sourceRevision,r.startByte,r.endByte,r.contentSha256]),r]));
const repairs=[], seen=new Set();
for (const t of taskRows) {
  const d=t.declaration;
  const candidate=byKey.get(JSON.stringify([t.sourceRef,t.sourceRevision,d.byteStart,d.byteEnd,d.declarationSha256]));
  if (!candidate || seen.has(t.taskKey)) continue;
  try {
    const file=realpathSync(path.resolve(root,t.taskRef));
    if (!file.startsWith(root+path.sep)) continue;
    const taskBytes=read(file);
    if (!taskBytes.includes(Buffer.from(t.taskKey)) && !/^[a-f0-9]{64}$/.test(t.taskKey)) continue;
    seen.add(t.taskKey);
    repairs.push({taskKey:t.taskKey,taskRef:t.taskRef,taskSourceSha256:sha(taskBytes),candidateId:candidate.candidateId,
      sourceRef:t.sourceRef,sourceRevision:t.sourceRevision,splitGroup:candidate.splitGroup,split:candidate.split,
      diagnostic:null,executionGrant:null,reviewedBy:null,status:'REPAIR_CANDIDATE_ONLY',trainingEligible:false});
    if (repairs.length===40) break;
  } catch { /* Missing task source remains ineligible. */ }
}
const output='.tmp/review/wave48-evaluation-cohorts-v4';
const artifacts={domain,queries,repairs};
const hashes={};
for (const [name,items] of Object.entries(artifacts)) {
  const body=items.map(r=>JSON.stringify(r)).join('\n')+'\n';
  hashes[name]=sha(body); writeFileSync(`${output}-${name}.ndjson`,body,{flag:'wx'});
}
const report={schema:'atlas.evaluation-cohorts-proposal.v1',corpusSha256:manifest.payloadSha256,
  ordinalEpoch:manifest.ordinalEpoch,domainInputSha256:sha(domainRaw),taskInputSha256:sha(tasksRaw),
  counts:{domain:domain.length,queries:queries.length,repairs:repairs.length},targets:{domain:500,queries:500,repairs:40},
  queryKinds:Object.fromEntries(kinds.map(k=>[k,queries.filter(q=>q.queryKind===k).length])),
  rejectedDomain:rejected.length,reviewedDomain:0,reviewedRelevance:0,authorizedRepairs:0,hashes,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync(output+'.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report));
