import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const root = '.tmp/review/', sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync(root+'wave35-structural-corpus-v1.json'), corpus = JSON.parse(raw);
const proposed = JSON.parse(readFileSync(root+'wave35-split-proposal-v2.json'));
const shingleRaw = readFileSync(root+'wave35-cross-split-shingles-v2.json');
const shingles = JSON.parse(shingleRaw);
assert.equal(proposed.shingleAuditSha256,sha(shingleRaw));
assert.equal(proposed.inputSha256,sha(raw));
assert.equal(proposed.assignmentSha256,sha(JSON.stringify(proposed.assignments)));
const assignments = new Map(proposed.assignments.map(a=>[a.canonicalId,a]));
assert.equal(assignments.size,corpus.rows.length);
const groups = new Map(), base = realpathSync('.');
for (const row of corpus.rows) {
  const a = assignments.get(row.canonicalId), path = realpathSync(resolve(base,row.sourceRef)), rel = relative(base,path);
  if (!a || rel.startsWith('..') || isAbsolute(rel)) throw Error('IDENTITY_SCOPE');
  const bytes = readFileSync(path), span = bytes.subarray(row.byteStart,row.byteEnd);
  assert.equal('sha256:'+sha(bytes),row.sourceRevision);
  assert.equal(sha(span),row.contentSha256);
  assert.equal(a.sourceRevision,row.sourceRevision);
  assert.equal(a.contentSha256,row.contentSha256);
  assert.ok(['TRAIN','VALIDATION','HELD_OUT'].includes(a.split));
  const normalized = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(span).normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
  for (const key of ['path:'+rel.toLowerCase(), 'source:'+sha(bytes), 'content:'+sha(span), ...(normalized?['normalized:'+sha(normalized)]:[])]) {
    if (groups.has(key)) assert.equal(groups.get(key),a.split,'CROSS_SPLIT:'+key);
    else groups.set(key,a.split);
  }
}
const receipt = {schema:'atlas.wave35.split-readback.v1',rows:corpus.rows.length,assignmentSha256:proposed.assignmentSha256,
  groupsChecked:groups.size,exactAndNormalizedLeakage:0,shinglePairsChecked:shingles.matches.length,semanticNearDuplicatesReviewed:false,trainingEligible:false};
for (const p of shingles.matches) assert.equal(assignments.get(p.a)?.split,assignments.get(p.b)?.split);
writeFileSync(root+'wave35-split-readback-v2.json',JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
