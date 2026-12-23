import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const sourceBytes = readFileSync('.tmp/review/wave35-external-doc-source-v1.json');
const reportBytes = readFileSync('.tmp/review/wave35-doc-entities-v1.json');
const source = JSON.parse(sourceBytes), report = JSON.parse(reportBytes);
if (sha(sourceBytes) !== report.sourceSha256 || report.canonicalAuthority !== false ||
    report.productionAdmission !== false || report.writesPerformed !== false) throw Error('REPORT_BINDING');
const byId = new Map(source.rows.map(r => [r.chunk_id, r]));
if (byId.size !== source.rows.length) throw Error('DUPLICATE_CHUNK');
let mentions = 0;
const seen = new Set();
for (const row of report.results) {
  const original = byId.get(row.chunkId);
  if (!original || seen.has(row.chunkId) || row.sourceRef !== original.url ||
      row.pageRevision !== original.page_revision || row.evidenceRevision !== original.evidence_revision ||
      row.chunkSha256 !== original.chunk_checksum || sha(Buffer.from(original.text)) !== row.chunkSha256)
    throw Error('SOURCE_BINDING');
  seen.add(row.chunkId);
  for (const e of row.entities ?? []) {
    const bytes = Buffer.from(original.text);
    if (!Number.isSafeInteger(e.startByte) || !Number.isSafeInteger(e.endByte) || e.startByte < 0 ||
        e.endByte <= e.startByte || e.endByte > bytes.length ||
        !bytes.subarray(e.startByte,e.endByte).equals(Buffer.from(e.text)) ||
        sha(bytes.subarray(e.startByte,e.endByte)) !== e.spanSha256 || e.canonicalEntityId !== null)
      throw Error('SPAN_BINDING');
    mentions++;
  }
}
const receipt = { schema: 'atlas.wave35.doc-entities-readback.v1', reportSha256: sha(reportBytes),
  sourceSha256: sha(sourceBytes), rows: seen.size, mentions, refused: report.results.filter(r => r.status === 'REFUSED').length,
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-doc-entities-readback-v1.json', JSON.stringify(receipt,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify(receipt));
