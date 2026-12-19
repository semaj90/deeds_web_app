import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const [reportPath, expectedSha, cohortPath, output] = process.argv.slice(2);
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw new Error('INVALID_OUTPUT');
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync(reportPath), cohortBytes = readFileSync(cohortPath);
if (sha(raw) !== expectedSha) throw new Error('REPORT_DIGEST_MISMATCH');
const report = JSON.parse(raw), cohort = JSON.parse(cohortBytes);
if (report.cohortSha256 !== sha(cohortBytes) || report.workspaceRevision !== cohort.workspaceRevision)
  throw new Error('COHORT_MISMATCH');
const sources = new Map();
for (const entry of cohort.files.slice(0, report.files)) {
  const bytes = readFileSync(entry.sourceRef);
  if ('sha256:' + sha(bytes) !== entry.sourceRevision) throw new Error('SOURCE_REVISION_MISMATCH');
  sources.set(entry.sourceRef, { ...entry, bytes });
}
const queries = [...sources.values()].map(s => ({ sourceRef: s.sourceRef,
  query: basename(s.sourceRef, '.svelte') }));
const variants = [];
for (const window of [128, 256, 384, 512]) for (const overlap of [0, 32, 64]) {
  variants.push({ name: `token-${window}-overlap-${overlap}`, groups: report.results
    .filter(r => r.window === window && r.overlap === overlap)
    .map(r => ({ sourceRef: r.sourceRef, spans: r.spans })) });
}
for (const provider of ['treesitter', 'svelte_compiler']) variants.push({
  name: provider + '-parent-child',
  groups: report.structuralResults.filter(r => r.provider === provider)
    .map(r => ({ sourceRef: r.sourceRef, spans: r.parents.flatMap(p => p.children) })),
});
for (const provider of ['treesitter', 'svelte_compiler']) variants.push({
  name: provider + '-parent-child-with-residual',
  groups: report.structuralResults.filter(r => r.provider === provider)
    .map(r => ({ sourceRef: r.sourceRef, spans: [...r.parents.flatMap(p => p.children), ...r.residualSpans] })),
});
const results = [];
for (const variant of variants) {
  const documents = [], seen = new Set();
  for (const group of variant.groups) {
    const source = sources.get(group.sourceRef);
    if (!source) throw new Error('UNKNOWN_SOURCE');
    for (const span of group.spans) {
      const { startByte: a, endByte: b } = span;
      const id = JSON.stringify([group.sourceRef, a, b]);
      if (seen.has(id)) continue;
      seen.add(id);
      const bytes = source.bytes.subarray(a, b);
      if (a < 0 || b <= a || b > source.bytes.length || sha(bytes) !== span.contentSha256)
        throw new Error('SPAN_DIGEST_MISMATCH');
      documents.push({ candidateId: sha(id), ordinal: documents.length, sourceRef: group.sourceRef,
        sourceRevision: source.sourceRevision, workspaceRevision: cohort.workspaceRevision,
        byteStart: a, byteEnd: b, contentSha256: sha(bytes), text: bytes.toString('utf8'), sourceBytes: source.bytes });
    }
  }
  if (!documents.length) { results.push({ variant: variant.name, chunks: 0, queries: [] }); continue; }
  const corpus = buildBm25CorpusReferenceV1(documents);
  const cases = queries.map(q => {
    const scores = scoreBm25QueryV1(corpus, q.query).scores;
    const byId = new Map(documents.map(d => [d.candidateId, d.sourceRef]));
    const rankedSources = [...new Set(scores.filter(s => s.score > 0).map(s => byId.get(s.candidateId)))];
    const rank = rankedSources.indexOf(q.sourceRef);
    return { query: q.query, sourceRef: q.sourceRef, sourceRank: rank < 0 ? null : rank + 1 };
  });
  results.push({ variant: variant.name, chunks: documents.length, corpusSha256: corpus.receiptSha256,
    sourceHitAt1: cases.filter(c => c.sourceRank === 1).length / cases.length,
    sourceHitAt5: cases.filter(c => c.sourceRank !== null && c.sourceRank <= 5).length / cases.length,
    sourceMrr: cases.reduce((n, c) => n + (c.sourceRank ? 1 / c.sourceRank : 0), 0) / cases.length,
    queries: cases });
}
const bytes = JSON.stringify({ schema: 'atlas.svelte-window-bm25-diagnostic.v1', inputSha256: expectedSha,
  cohortSha256: sha(cohortBytes), workspaceRevision: cohort.workspaceRevision, results,
  writesPerformed: false, productionAdmission: false,
  limitations: ['Filename-derived source lookup queries are biased diagnostics, not reviewed relevance.',
    'Structural spans may overlap and omit source regions; source rank collapses chunk hits by source.'] }, null, 2);
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: sha(bytes), variants: results.length }));
