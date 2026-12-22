import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const sha = b => createHash('sha256').update(b).digest('hex');
const root = '.tmp/review/';
const raw = readFileSync(root+'wave35-structural-corpus-v1.json'), corpus = JSON.parse(raw);
const audit = JSON.parse(readFileSync(root+'wave35-corpus-split-groups-v1.json'));
const shinglesRaw = readFileSync(root+'wave35-cross-split-shingles-v2.json');
const shingles = JSON.parse(shinglesRaw);
assert.equal(shingles.corpusSha256,sha(raw));
assert.equal(audit.corpusSha256,sha(raw));
const rows = corpus.rows, parent = rows.map((_,i)=>i);
function find(i) { while(parent[i]!==i) { parent[i]=parent[parent[i]]; i=parent[i]; } return i; }
function union(a,b) { a=find(a); b=find(b); if(a!==b) parent[Math.max(a,b)]=Math.min(a,b); }
const seen = new Map();
for (const [i,r] of rows.entries()) {
  const pathKey = r.sourceRef.replaceAll('\\','/').toLowerCase();
  for (const key of ['path:'+pathKey,'source:'+r.sourceSha256,'content:'+r.contentSha256]) {
    if (seen.has(key)) union(i,seen.get(key)); else seen.set(key,i);
  }
}
// Normalized content groups were independently computed from exact source bytes.
for (const collision of audit.normalizedDuplicateGroups) {
  const indexes = new Map(rows.map((r,i)=>[r.canonicalId,i]));
  const members = collision.members.map(m=>indexes.get(m.id));
  if (members.some(i=>i===undefined)) throw Error('UNKNOWN_MEMBER');
  for (const i of members.slice(1)) union(members[0],i);
}
const indexById = new Map(rows.map((r,i)=>[r.canonicalId,i]));
for (const pair of shingles.matches) {
  const a=indexById.get(pair.a), b=indexById.get(pair.b);
  if (a===undefined || b===undefined) throw Error('UNKNOWN_SHINGLE_MEMBER');
  union(a,b);
}
const components = new Map();
for (const [i,r] of rows.entries()) { const key=find(i), group=components.get(key)??[]; group.push(r); components.set(key,group); }
const assignments = [];
for (const members of components.values()) {
  const groupId = sha(JSON.stringify(members.map(r=>r.canonicalId).sort()));
  const bucket = parseInt(groupId.slice(0,8),16)%100;
  const split = bucket<70?'TRAIN':bucket<85?'VALIDATION':'HELD_OUT';
  for (const r of members) assignments.push({canonicalId:r.canonicalId,sourceRevision:r.sourceRevision,
    contentSha256:r.contentSha256,groupId,previousSplit:r.split,split});
}
assignments.sort((a,b)=>a.canonicalId.localeCompare(b.canonicalId));
const byId = new Map(assignments.map(a=>[a.canonicalId,a]));
assert.equal(byId.size,rows.length);
for (const c of audit.collisions) assert.equal(new Set(c.members.map(m=>byId.get(m.id).split)).size,1);
const splits = assignments.reduce((a,r)=>(a[r.split]=(a[r.split]??0)+1,a),{});
const report = {schema:'atlas.wave35.split-proposal.v1',inputSha256:sha(raw),auditSha256:sha(readFileSync(root+'wave35-corpus-split-groups-v1.json')),
  shingleAuditSha256:sha(shinglesRaw), groupedShinglePairs:shingles.matches.length,
  assignments,assignmentSha256:sha(JSON.stringify(assignments)),components:components.size,splits,
  changed:assignments.filter(a=>a.previousSplit!==a.split).length,priorCrossSplitGroups:audit.crossSplitGroups,
  status:'PROPOSAL_ONLY',nearDuplicateSemanticReview:'NOT_PERFORMED',trainingEligible:false,productionAdmission:false};
writeFileSync(root+'wave35-split-proposal-v2.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({components:report.components,splits,changed:report.changed,assignmentSha256:report.assignmentSha256}));
