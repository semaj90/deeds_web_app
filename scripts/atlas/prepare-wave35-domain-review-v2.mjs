import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = '.tmp/review/', base = realpathSync('.');
const source = readFileSync(root + 'wave35-frozen-structural-features-v2.ndjson');
const receipt = JSON.parse(readFileSync(root + 'wave35-frozen-structural-features-v2-receipt.json'));
const corpus = JSON.parse(readFileSync(root + 'wave35-structural-corpus-v1.json'));
const split = JSON.parse(readFileSync(root + 'wave35-split-proposal-v2.json'));
if (sha(source) !== receipt.ndjsonSha256) throw Error('FEATURE_RECEIPT_CHANGED');
const features = source.toString().trimEnd().split(/\r?\n/).map(JSON.parse);
const splits = new Map(split.assignments.map(r => [r.canonicalId, r]));
const buckets = new Map();
for (const [i, f] of features.entries()) {
  const c = corpus.rows[i], s = splits.get(c.canonicalId);
  if (!s || f.candidateId !== c.rowId || f.sourceRevision !== c.sourceRevision ||
      f.contentSha256 !== c.contentSha256 || s.sourceRevision !== c.sourceRevision) throw Error('ROW_BINDING');
  const label = f.domain ?? 'UNCLASSIFIED';
  const entry = { c, f, s, label, order: sha(c.rowId) };
  const bucket = buckets.get(label) ?? []; bucket.push(entry); buckets.set(label, bucket);
}
for (const bucket of buckets.values()) bucket.sort((a,b) => a.order.localeCompare(b.order));
const selected = [], usedFamilies = new Set();
// Round-robin across proposed classes, preferring distinct source families.
for (const unique of [true, false]) {
  const queues = [...buckets.values()].map(b => [...b]);
  while (selected.length < 500 && queues.some(q => q.length)) {
    for (const q of queues) {
      while (q.length) {
        const item = q.shift();
        if (item.selected || (unique && usedFamilies.has(item.c.sourceSha256))) continue;
        item.selected = true; selected.push(item); usedFamilies.add(item.c.sourceSha256); break;
      }
      if (selected.length === 500) break;
    }
  }
}
if (selected.length !== 500) throw Error('INSUFFICIENT_REVIEW_POOL');
const rows = selected.map(({c,f,s,label}, ordinal) => {
  const path = realpathSync(resolve(base, c.sourceRef)), rel = relative(base, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(path), span = bytes.subarray(c.byteStart, c.byteEnd);
  if ('sha256:' + sha(bytes) !== c.sourceRevision || sha(span) !== c.contentSha256) throw Error('SOURCE_DRIFT');
  const excerpt = new TextDecoder('utf-8', {fatal:true}).decode(span).slice(0, 1200);
  return { ordinal, candidateId:c.rowId, canonicalId:c.canonicalId, sourceRef:c.sourceRef,
    sourceRevision:c.sourceRevision, workspaceRevision:c.workspaceRevision, contentSha256:c.contentSha256,
    byteStart:c.byteStart, byteEnd:c.byteEnd, split:s.split, groupId:s.groupId,
    proposedDomain:label, classifierRevision:f.classification?.revision ?? null,
    mappingRevision:f.classification?.mappingRevision ?? null, excerpt,
    reviewerLabel:null, reviewerId:null, reviewReceipt:null, reviewStatus:'PENDING_INDEPENDENT_REVIEW' };
});
const report = { schema:'atlas.wave35.domain-review-queue.v2', status:'REVIEW_QUEUE_ONLY',
  sourceReceiptSha256:sha(source), rowsSha256:sha(JSON.stringify(rows)), rows,
  reviewed:0, trainingEligible:false, productionAdmission:false, writesPerformed:false };
writeFileSync(root + 'wave35-domain-review-queue-v2.json', JSON.stringify(report,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify({rows:rows.length, sourceFamilies:usedFamilies.size, proposedClasses:buckets.size, reviewed:0}));
