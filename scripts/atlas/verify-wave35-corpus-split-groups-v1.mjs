import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-structural-corpus-v1.json'), corpus = JSON.parse(raw);
assert.equal(corpus.rows.length,2048);
assert.equal(sha(JSON.stringify(corpus.rows)),corpus.rowsSha256);
const groups = {path:new Map(),source:new Map(),content:new Map(),normalized:new Map()};
const root = realpathSync('.'), splits = {}, collisions = [];
for (const row of corpus.rows) {
  const path = realpathSync(resolve(root,row.sourceRef)), rel = relative(root,path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(path), span = bytes.subarray(row.byteStart,row.byteEnd);
  assert.equal('sha256:' + sha(bytes),row.sourceRevision);
  assert.equal(sha(span),row.contentSha256);
  const text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(span);
  const normalized = text.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
  splits[row.split] = (splits[row.split] ?? 0) + 1;
  for (const [kind,key] of Object.entries({path:rel.replaceAll('\\','/'),source:sha(bytes),content:sha(span),
      normalized:normalized ? sha(normalized) : null})) {
    if (!key) continue;
    const members = groups[kind].get(key) ?? [];
    members.push({id:row.canonicalId,split:row.split}); groups[kind].set(key,members);
  }
}
for (const [kind,map] of Object.entries(groups)) for (const [key,members] of map) {
  if (new Set(members.map(m=>m.split)).size > 1) collisions.push({kind,key,members});
}
const report = {schema:'atlas.wave35.split-groups.v1',corpusSha256:sha(raw),rows:corpus.rows.length,splits,
  groupCounts:Object.fromEntries(Object.entries(groups).map(([kind,map])=>[kind,map.size])),
  normalizedDuplicateGroups:[...groups.normalized].filter(([,members])=>members.length>1).map(([key,members])=>({key,members})),
  crossSplitGroups:collisions.length,collisions,nearDuplicateSemanticReview:'NOT_PERFORMED',
  sourceRevisionGroups:'SINGLE_FROZEN_WORKSPACE',trainingEligible:false,productionAdmission:false};
writeFileSync('.tmp/review/wave35-corpus-split-groups-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,collisions:undefined,normalizedDuplicateGroups:report.normalizedDuplicateGroups.length}));
