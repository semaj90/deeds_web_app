import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const root = '.tmp/review/';
const bytes = name => readFileSync(root + name);
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = bytes('wave35-external-doc-source-v1.json');
const source = JSON.parse(raw), report = JSON.parse(bytes('wave35-doc-structural-symbols-v2.json'));
assert.equal(sha(raw), report.sourceSha256);
assert.equal(report.rows.length, source.rows.length);
let symbols = 0;
for (const [i, r] of report.rows.entries()) {
  const s = source.rows[i], content = Buffer.from(s.text);
  assert.equal(r.chunkId, s.chunk_id);
  assert.equal(sha(content), s.chunk_checksum.replace(/^sha256:/, ''));
  assert.equal(r.pageRevision, s.page_revision);
  assert.equal(r.evidenceRevision, s.evidence_revision);
  for (const symbol of r.symbols) {
    assert.ok(symbol.startByte >= 0 && symbol.endByte > symbol.startByte && symbol.endByte <= content.length);
    const span = content.subarray(symbol.startByte, symbol.endByte);
    assert.equal(span.toString('utf8'), symbol.name);
    assert.equal(sha(span), symbol.spanSha256);
    assert.equal(symbol.status, 'PROPOSED');
    symbols++;
  }
}
assert.equal(report.canonicalAuthority, false);
console.log(JSON.stringify({status:'PASS', rows: report.rows.length, symbols, canonicalAdmission:false}));
