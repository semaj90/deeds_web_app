import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const hash = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave48-task-function-integrity-v4.json');
const audit = JSON.parse(raw);
const root = realpathSync('.');
const rows = audit.results.filter(r => r.classification === 'SOURCE_BOUND_PROPOSAL');
const parents = rows.map((_,i) => i);
function find(i) { while (parents[i] !== i) { parents[i] = parents[parents[i]]; i = parents[i]; } return i; }
function union(a,b) { parents[find(a)] = find(b); }
const owners = new Map();
const evidence = rows.map((r,i) => {
  const full = realpathSync(path.resolve(root,r.sourceRef)), rel = path.relative(root,full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const source = readFileSync(full), d = r.declaration;
  const span = hash(source.subarray(d.byteStart,d.byteEnd));
  if ('sha256:' + hash(source) !== r.sourceRevision || span !== (d.declarationSha256 ?? d.sha256))
    throw Error('SOURCE_DRIFT');
  // Keep shared tasks, files, identical source bodies and identical declarations together.
  const keys = ['task:' + r.taskKey, 'path:' + r.sourceRef.replaceAll('\\','/'),
    'source:' + r.sourceRevision, 'declaration:' + span];
  for (const key of keys) {
    if (owners.has(key)) union(i,owners.get(key)); else owners.set(key,i);
  }
  return { keys, span };
});
const groups = new Map();
rows.forEach((_,i) => { const k = find(i); if (!groups.has(k)) groups.set(k,[]); groups.get(k).push(i); });
const assignments = new Map();
for (const indices of groups.values()) {
  const groupId = hash(indices.map(i => JSON.stringify(evidence[i].keys)).sort().join('\n'));
  const bucket = parseInt(groupId.slice(0,8),16) % 10;
  const split = bucket < 2 ? 'HOLDOUT_REVIEW' : bucket < 4 ? 'VALIDATION_REVIEW' : 'TRAIN_REVIEW';
  for (const i of indices) assignments.set(i,{groupId,split});
}
const proposals = rows.map((r,i) => ({ taskKey:r.taskKey, taskRef:r.taskRef, sourceRef:r.sourceRef,
  sourceRevision:r.sourceRevision, symbolName:r.symbolName, declaration:r.declaration,
  declarationSha256:evidence[i].span, evidence:r.evidence, ...assignments.get(i),
  relevanceLabel:null, reviewedBy:null, trainingEligible:false, status:'PROPOSAL_ONLY' }));
const check = new Map();
evidence.forEach((e,i) => e.keys.forEach(k => {
  const split = proposals[i].split;
  if (check.has(k) && check.get(k) !== split) throw Error('SPLIT_LEAKAGE');
  check.set(k,split);
}));
const body = proposals.map(r => JSON.stringify(r)).join('\n') + '\n';
writeFileSync('.tmp/review/wave48-grouped-review-v1.jsonl',body,{flag:'wx'});
const counts = Object.fromEntries(['TRAIN_REVIEW','VALIDATION_REVIEW','HOLDOUT_REVIEW']
  .map(s => [s,proposals.filter(r => r.split === s).length]));
const receipt = { schema:'atlas.wave48.grouped-review.v1', inputSha256:hash(raw), sha256:hash(body),
  rows:rows.length, groups:groups.size, largestGroup:Math.max(0,...[...groups.values()].map(g => g.length)),
  counts, exactLeakageChecks:check.size, reviewed:0, trainingEligible:false, productionAdmission:false };
writeFileSync('.tmp/review/wave48-grouped-review-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
