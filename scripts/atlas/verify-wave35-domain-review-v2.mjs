import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const folder = '.tmp/review/', root = realpathSync('.');
const raw = readFileSync(folder + 'wave35-domain-review-queue-v2.json'), queue = JSON.parse(raw);
const source = readFileSync(folder + 'wave35-frozen-structural-features-v2.ndjson');
const features = source.toString().trimEnd().split(/\r?\n/).map(JSON.parse);
const byId = new Map(features.map(r => [r.candidateId, r]));
if (queue.rows.length !== 500 || queue.sourceReceiptSha256 !== sha(source) || queue.rowsSha256 !== sha(JSON.stringify(queue.rows)) ||
    new Set(queue.rows.map(r => r.candidateId)).size !== 500) throw Error('QUEUE_BINDING');
for (const [i, r] of queue.rows.entries()) {
  const f = byId.get(r.candidateId), path = realpathSync(resolve(root, r.sourceRef)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(path), span = bytes.subarray(r.byteStart, r.byteEnd);
  if (!f || r.ordinal !== i || f.sourceRef !== r.sourceRef || f.sourceRevision !== r.sourceRevision ||
      'sha256:' + sha(bytes) !== r.sourceRevision || sha(span) !== r.contentSha256 ||
      r.proposedDomain !== (f.domain ?? 'UNCLASSIFIED') ||
      r.excerpt !== new TextDecoder('utf-8', {fatal:true}).decode(span).slice(0,1200) ||
      r.reviewerLabel !== null || r.reviewStatus !== 'PENDING_INDEPENDENT_REVIEW') throw Error('REVIEW_ROW');
}
const report = {schema:'atlas.wave35.domain-review-readback.v2', queueSha256:sha(raw), rows:500,
  distinctSources:new Set(queue.rows.map(r => r.sourceRevision)).size,
  proposedClasses:[...new Set(queue.rows.map(r => r.proposedDomain))].sort(), reviewed:0,
  trainingEligible:false, productionAdmission:false};
writeFileSync(folder + 'wave35-domain-review-readback-v2.json', JSON.stringify(report,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify(report));
