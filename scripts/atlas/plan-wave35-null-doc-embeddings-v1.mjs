// Prepare a source-bound plan only. No embedding calls or database writes.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-external-doc-source-v1.json');
const { rows } = JSON.parse(raw);
const ids = new Set(), candidates = [];
for (const row of rows) {
  if (ids.has(row.chunk_id)) throw Error('DUPLICATE_CHUNK');
  ids.add(row.chunk_id);
  if (sha(Buffer.from(row.text)) !== row.chunk_checksum?.replace(/^sha256:/, ''))
    throw Error('SOURCE_DIGEST_MISMATCH');
  if (row.embedding_present) continue;
  const bound = !!(row.url && row.page_revision && row.evidence_revision && row.text.trim());
  candidates.push({ chunkId: row.chunk_id, sourceRef: row.url, pageRevision: row.page_revision,
    evidenceRevision: row.evidence_revision, chunkSha256: sha(Buffer.from(row.text)),
    product: row.product, productVersion: row.product_version, expectedEmbedding: null,
    status: bound ? 'SOURCE_BOUND_RECIPE_PENDING' : 'SOURCE_BINDING_BLOCKED' });
}
const report = { schema: 'atlas.wave35.null-doc-embedding-plan.v1', sourceSha256: sha(raw),
  candidates, requiredBeforeWrite: ['verified EG2 document recipe and model artifact',
    'input and vector checksum receipt', 'representation admission and scoped CAS authorization'],
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-null-doc-embedding-plan-v1.json', JSON.stringify(report,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify({candidates:candidates.length, sourceBound:candidates.filter(c=>c.status==='SOURCE_BOUND_RECIPE_PENDING').length}));
