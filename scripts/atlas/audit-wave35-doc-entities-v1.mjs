// Bounded read-only proposals from the frozen external-document corpus.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = readFileSync('.tmp/review/wave35-external-doc-source-v1.json');
const source = JSON.parse(raw);
const seenProducts = new Set();
const selected = [];
for (const row of source.rows) {
  if (!row.product || seenProducts.has(row.product)) continue;
  seenProducts.add(row.product);
  selected.push(row);
  if (selected.length === 16) break;
}
const results = [];
for (const row of selected) {
  const base = { chunkId: row.chunk_id, sourceRef: row.url, pageRevision: row.page_revision,
    evidenceRevision: row.evidence_revision, chunkSha256: row.chunk_checksum };
  try {
    if (sha(Buffer.from(row.text)) !== row.chunk_checksum) throw Error('CHUNK_DIGEST_MISMATCH');
    const res = await fetch('http://127.0.0.1:8095/extract', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ text: row.text, source_type: 'plain_text', extraction_mode: 'entities',
        sourceRef: row.url, sourceRevision: row.page_revision, grounded_extraction_required: false })
    });
    if (!res.ok) throw Error('HTTP_' + res.status);
    const data = await res.json(), points = Array.from(row.text), entities = [];
    for (const e of (data.entities ?? []).slice(0, 100)) {
      if (!Number.isSafeInteger(e.start) || !Number.isSafeInteger(e.end) ||
          e.start < 0 || e.end <= e.start || e.end > points.length) continue;
      const mention = points.slice(e.start, e.end).join('');
      if (mention !== e.text) continue;
      const startByte = Buffer.byteLength(points.slice(0, e.start).join(''));
      const endByte = startByte + Buffer.byteLength(mention);
      const bytes = Buffer.from(row.text).subarray(startByte, endByte);
      if (!bytes.equals(Buffer.from(mention))) throw Error('ENTITY_SPAN_MISMATCH');
      entities.push({ text: mention, label: e.label, extractor: e.source, startByte, endByte,
        spanSha256: sha(bytes), canonicalEntityId: null });
    }
    results.push({ ...base, status: 'PROPOSED', entities });
  } catch (error) {
    results.push({ ...base, status: 'REFUSED', reason: error.message });
  }
}
const report = { schema: 'atlas.wave35.doc-entities.v1', sourceSha256: sha(raw), results,
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-doc-entities-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ rows: results.length, mentions: results.reduce((n,r) => n + (r.entities?.length ?? 0), 0),
  refused: results.filter(r => r.status === 'REFUSED').length }));
