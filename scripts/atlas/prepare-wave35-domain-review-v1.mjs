import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = value => createHash('sha256').update(value).digest('hex');
const base = '.tmp/review/wave35-linked-feature-candidates-v1';
const raw = readFileSync(`${base}.ndjson`);
const receipt = JSON.parse(readFileSync(`${base}-receipt.json`, 'utf8'));
if (sha(raw) !== receipt.sha256) throw Error('INPUT_CHECKSUM_MISMATCH');
const rows = raw.toString('utf8').trimEnd().split('\n').map(JSON.parse);
const byDomain = new Map();
for (const row of rows) {
  if (!row.domain || !row.sourceRevision || !row.contentSha256) continue;
  if (!byDomain.has(row.domain)) byDomain.set(row.domain, []);
  byDomain.get(row.domain).push(row);
}
for (const group of byDomain.values()) group.sort((a,b) => sha(a.candidateId).localeCompare(sha(b.candidateId)));
const selected = [], seen = new Set();
const groups = [...byDomain.entries()].sort(([a],[b]) => a.localeCompare(b));
while (selected.length < 500) {
  let added = false;
  for (const [, group] of groups) {
    let row;
    while (group.length && !row) {
      const candidate = group.shift();
      if (!seen.has(candidate.sourceRevision)) row = candidate;
    }
    if (!row) continue;
    seen.add(row.sourceRevision); added = true;
    selected.push({ candidateId: row.candidateId, sourceRef: row.sourceRef,
      sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
      byteStart: row.byteStart, byteEnd: row.byteEnd, contentSha256: row.contentSha256,
      split: row.split, proposedDomain: row.domain, reviewedDomain: null,
      reviewer: null, secondReviewer: null, reviewStatus: 'PENDING' });
    if (selected.length === 500) break;
  }
  if (!added) break;
}
const encoded = selected.map(row => JSON.stringify(row)).join('\n') + '\n';
writeFileSync('.tmp/review/wave35-domain-review-v1.ndjson', encoded);
const counts = Object.fromEntries(groups.map(([domain]) => [domain, selected.filter(r => r.proposedDomain === domain).length]));
writeFileSync('.tmp/review/wave35-domain-review-v1.json', JSON.stringify({
  schema: 'atlas.wave35.domain-review.v1', inputSha256: receipt.sha256,
  sha256: sha(encoded), selected: selected.length, counts, independentlyReviewed: 0,
  trainingEligible: false, canonicalAuthority: false
}, null, 2) + '\n');
