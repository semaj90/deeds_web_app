import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const base = '.tmp/review/';
const raw = readFileSync(base + 'wave48-live-fts-pgsearch-benchmark-v1.json');
const input = JSON.parse(raw);
if (input.databaseWrites !== false || input.databaseContext.transaction_read_only !== 'on' ||
    input.databaseContext.transaction_isolation !== 'repeatable read' || input.fatalError ||
    input.perQueryResults.length !== 8) throw Error('READONLY_BENCHMARK_REQUIRED');
function nodes(plan) {
  const found = [];
  function walk(value) {
    if (!value || typeof value !== 'object') return;
    if (value['Node Type']) found.push({ type: value['Node Type'], provider: value['Custom Plan Provider'] ?? null,
      index: value['Index Name'] ?? null });
    for (const child of Object.values(value)) walk(child);
  }
  walk(plan);
  return found;
}
const queries = input.perQueryResults.map(q => {
  const fts = nodes(q.postgresFts.plan), bm25 = nodes(q.pgSearchBm25.plan);
  const native = bm25.some(n => n.type === 'Custom Scan' && n.provider === 'ParadeDB Base Scan');
  if (!native || !fts.length) throw Error('NATIVE_BM25_PLAN_UNPROVEN');
  return { query: q.query, nativeParadeDbScan: native, ftsNodes: fts, bm25Nodes: bm25,
    ftsMs: q.postgresFts.latencyMs, bm25Ms: q.pgSearchBm25.latencyMs, top10Overlap: q.top10OverlapCount };
});
const report = { schema: 'atlas.wave48.pgsearch-plan-readback.v1',
  inputSha256: createHash('sha256').update(raw).digest('hex'), queries,
  nativeScanVerified: true, relevanceQuality: 'UNREVIEWED', productionAdmission: false };
writeFileSync(base + 'wave48-pgsearch-plan-readback-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ queries: queries.length, nativeScanVerified: true }));
