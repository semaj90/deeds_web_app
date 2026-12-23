import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const hash = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave48-grouped-review-v1.jsonl');
const rows = raw.toString().trim().split(/\r?\n/).map(JSON.parse);
// Group source paths, complete source content and declaration content before splitting.
const parent = rows.map((_,i) => i);
function root(i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; }
const first = new Map();
const keys = rows.map((r,i) => {
  const k = ['path:' + r.sourceRef.replaceAll('\\','/'), 'source:' + r.sourceRevision,
    'declaration:' + r.declarationSha256];
  for (const key of k) {
    if (first.has(key)) parent[root(i)] = root(first.get(key)); else first.set(key,i);
  }
  return k;
});
const groups = new Map();
rows.forEach((_,i) => { const k = root(i); if (!groups.has(k)) groups.set(k,[]); groups.get(k).push(i); });
function split(key) {
  const b = parseInt(hash(key).slice(0,8),16) % 10;
  return b < 2 ? 'HOLDOUT_REVIEW' : b < 4 ? 'VALIDATION_REVIEW' : 'TRAIN_REVIEW';
}
const sourceGroups = new Map();
for (const indices of groups.values()) {
  const id = hash(indices.flatMap(i => keys[i]).filter((x,i,a) => a.indexOf(x) === i).sort().join('\n'));
  for (const i of indices) sourceGroups.set(i,id);
}
const proposals = rows.map((r,i) => {
  const sourceGroup = sourceGroups.get(i);
  const sourceSplit = split('source:' + sourceGroup), taskSplit = split('task:' + r.taskKey);
  return { ...r, split:sourceSplit === taskSplit ? sourceSplit : 'EXCLUDED_CROSS_SPLIT',
    sourceGroup, sourceSplit, taskSplit };
});
const membership = new Map();
for (const r of proposals.filter(r => r.split !== 'EXCLUDED_CROSS_SPLIT')) {
  for (const key of ['sourceGroup:' + r.sourceGroup,'task:' + r.taskKey]) {
    if (membership.has(key) && membership.get(key) !== r.split) throw Error('SPLIT_LEAKAGE');
    membership.set(key,r.split);
  }
}
const body = proposals.map(r => JSON.stringify(r)).join('\n') + '\n';
writeFileSync('.tmp/review/wave48-disjoint-review-v1.jsonl',body,{flag:'wx'});
const counts = Object.fromEntries(['TRAIN_REVIEW','VALIDATION_REVIEW','HOLDOUT_REVIEW','EXCLUDED_CROSS_SPLIT']
  .map(s => [s,proposals.filter(r => r.split === s).length]));
const receipt = {schema:'atlas.wave48.disjoint-review.v1',inputSha256:hash(raw),sha256:hash(body),
  rows:rows.length,sourceGroups:groups.size,counts,checkedIdentities:membership.size,
  reviewed:0,trainingEligible:false,productionAdmission:false};
writeFileSync('.tmp/review/wave48-disjoint-review-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
