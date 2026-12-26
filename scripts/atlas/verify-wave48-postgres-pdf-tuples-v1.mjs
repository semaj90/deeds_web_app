import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const base = '.tmp/review/wave48-postgresql-local-index-v1';
const output = process.argv[2] ?? base + '/ontology-readback-v1.json';
if (!/^\.tmp\/review\/wave48-postgresql-local-index-v1\/ontology-readback-v\d+\.json$/.test(output)) {
  throw new Error('SCRATCH_OUTPUT_REQUIRED');
}
const sha = value => createHash('sha256').update(value).digest('hex');
const read = path => readFileSync(path);
const receipt = JSON.parse(read(base + '/receipt.json'));
const pageBytes = read(base + '/pages.ndjson');
const chunkBytes = read(base + '/chunks.ndjson');
assert.equal(sha(pageBytes), receipt.pagePayloadSha256);
assert.equal(sha(chunkBytes), receipt.chunkPayloadSha256);
const parseLines = bytes => bytes.toString('utf8').trimEnd().split('\n').map(JSON.parse);
const pages = new Map(parseLines(pageBytes).map(p => [p.page, p]));
const chunks = new Map(parseLines(chunkBytes).map(c => ['sha256:' + c.contentSha256, c]));
const obo = read('.okf/ontologies/atlas-domain-and-language-terms-v1.obo');
assert.match(obo.toString('utf8'), /id: ATLASDOM:database\.postgresql\s+name: PostgreSQL/);
const proposalBytes = read(base + '/ontology-proposals-v2.json');
const proposal = JSON.parse(proposalBytes);
assert.equal(proposal.sourceSha256, receipt.sourceSha256);
assert.equal(proposal.ontologyRevision, 'sha256:' + sha(obo));
const ids = new Set();
for (const t of proposal.tuples) {
  assert(!ids.has(t.tupleId), 'DUPLICATE_TUPLE');
  ids.add(t.tupleId);
  const span = t.evidenceSpan;
  assert.equal(t.sourceRef, span.sourceRef);
  const prefix = 'pdf:' + receipt.sourceSha256 + ':page:';
  assert(t.sourceRef.startsWith(prefix));
  const page = pages.get(Number(t.sourceRef.slice(prefix.length)));
  assert(page);
  const bytes = Buffer.from(page.text);
  assert.equal(sha(bytes), page.sha256);
  assert(Number.isInteger(span.start) && Number.isInteger(span.end) && span.start >= 0 && span.end <= bytes.length && span.end > span.start);
  const surface = bytes.subarray(span.start, span.end);
  assert.equal(surface.toString('utf8'), t.surfaceText);
  assert.equal('sha256:' + sha(surface), t.provenance.evidenceSpanChecksum);
  assert.equal(t.provenance.sourceRevision, 'sha256:' + receipt.sourceSha256);
  assert.equal(t.provenance.ontologyRevision, proposal.ontologyRevision);
  assert.equal(t.evidenceState, 'GATED');
  assert.deepEqual(t.conceptIds, ['ATLASDOM:database.postgresql']);
  assert(t.evidenceRefs.some(ref => {
    const c = chunks.get(ref);
    return c && c.page === page.page && c.startByte <= span.start && c.endByte >= span.end &&
      sha(Buffer.from(c.text)) === c.contentSha256 &&
      bytes.subarray(c.startByte, c.endByte).equals(Buffer.from(c.text));
  }), 'CHUNK_BINDING');
}
const result = {schema:'atlas.wave48.pdf-ontology-readback.v1', verified:ids.size,
  proposalSha256:sha(proposalBytes), sourceSha256:receipt.sourceSha256,
  ontologyRevision:proposal.ontologyRevision, state:'GATED', canonicalAuthority:false,
  productionAdmission:false, databaseWrites:false};
writeFileSync(output, JSON.stringify(result,null,2) + '\n', {flag:'wx'});
console.log(JSON.stringify(result));
