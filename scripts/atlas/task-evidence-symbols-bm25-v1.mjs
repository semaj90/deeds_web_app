// Read-only: verify file revision, attach symbols + byte spans to task-evidence chunks,
// and score them with BM25. IDF comes from these chunks only, so scores are not corpus BM25.
// Usage (repo root): node scripts/atlas/task-evidence-symbols-bm25-v1.mjs CHAIN.json OUT.json
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { extractSymbolsViaAstGrep } from './lib/ast-grep-symbol-extraction.mjs';

const [chainPath, outPath] = process.argv.slice(2);
if (!chainPath || !outPath) throw new Error('usage: CHAIN.json OUT.json');
const chain = JSON.parse(readFileSync(chainPath, 'utf8'));
const sha = (buf) => `sha256:${createHash('sha256').update(buf).digest('hex')}`;
const tokenize = (s) =>
  s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);
const LANG = { ts: 'typescript', mts: 'typescript', js: 'javascript', mjs: 'javascript', svelte: 'svelte' };

const files = new Map();
function load(ref) {
  if (files.has(ref)) return files.get(ref);
  const bytes = readFileSync(ref);
  const lineStarts = [0];
  bytes.forEach((b, i) => { if (b === 10) lineStarts.push(i + 1); });
  const language = LANG[ref.split('.').pop()] ?? null;
  const parsed = language ? extractSymbolsViaAstGrep(bytes.toString('utf8'), language) : null;
  const file = { bytes, lineStarts, revision: sha(bytes), language, parsed };
  files.set(ref, file);
  return file;
}

const rows = [];
const stale = [];
for (const [nodeId, node] of Object.entries(chain.nodes)) {
  const file = load(node.sourceRef);
  if (file.revision !== node.sourceRevision) {
    stale.push({ nodeId, sourceRef: node.sourceRef, expected: node.sourceRevision, actual: file.revision });
    continue;
  }
  const [first, last] = node.lines;
  const startByte = file.lineStarts[first - 1];
  const endByte = file.lineStarts[last] ?? file.bytes.length;
  const symbols = (file.parsed?.observations ?? [])
    .filter((o) => o.kind !== 'IMPORT' && o.spanVerified && o.startByte < endByte && o.endByte > startByte)
    .map((o) => ({ name: o.name ?? o.symbol, kind: o.kind, startByte: o.startByte, endByte: o.endByte,
      startsInChunk: o.startByte >= startByte, endsInChunk: o.endByte <= endByte }));
  rows.push({ nodeId, chunkRowId: node.chunkRowId, sourceRef: node.sourceRef, sourceRevision: node.sourceRevision,
    lines: node.lines, startByte, endByte, parser: file.parsed ? 'ast-grep' : 'UNSUPPORTED_LANGUAGE', symbols,
    semanticRank: node.semanticRank, pgBm25Rank: node.bm25Rank,
    text: file.bytes.subarray(startByte, endByte).toString('utf8') });
}

const docs = rows.map((r) => tokenize(`${r.sourceRef} ${r.symbols.map((s) => s.name).join(' ')} ${r.text}`));
const avgdl = docs.reduce((a, d) => a + d.length, 0) / docs.length;
const df = new Map();
for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
const terms = [...new Set(tokenize(chain.query))];
const k1 = 1.2;
const b = 0.75;
rows.forEach((row, i) => {
  const tf = new Map();
  for (const t of docs[i]) tf.set(t, (tf.get(t) ?? 0) + 1);
  row.bm25 = terms.reduce((sum, t) => {
    const f = tf.get(t);
    if (!f) return sum;
    const idf = Math.log(1 + (docs.length - df.get(t) + 0.5) / (df.get(t) + 0.5));
    return sum + (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * docs[i].length) / avgdl));
  }, 0);
  delete row.text;
});
[...rows].sort((x, y) => y.bm25 - x.bm25).forEach((r, i) => { r.bm25Rank = i + 1; });

const out = {
  schema: 'atlas.task-evidence-symbols-bm25.v1', status: 'DIAGNOSTIC_ONLY', writesPerformed: false,
  canonicalAuthority: false, taskId: chain.taskId, chain: chainPath,
  bm25: { scope: 'CANDIDATE_SET_ONLY', documents: rows.length, k1, b, queryTerms: terms.length },
  counts: {
    nodes: Object.keys(chain.nodes).length, revisionMatched: rows.length, stale: stale.length,
    withSymbol: rows.filter((r) => r.symbols.length).length,
    unsupportedLanguage: rows.filter((r) => r.parser !== 'ast-grep').length,
    withBm25: rows.filter((r) => r.bm25 > 0).length,
  },
  stale, rows,
};
writeFileSync(outPath, JSON.stringify(out, null, 1), { flag: 'wx' });
console.log(JSON.stringify(out.counts));
const show = (r) => `${r.bm25Rank}\tsem=${r.semanticRank ?? '-'}\tpg=${r.pgBm25Rank ?? '-'}\t${r.bm25.toFixed(2)}\t${r.sourceRef}:${r.lines.join('-')}\t${r.symbols.map((s) => s.name).slice(0, 3).join(',')}`;
for (const r of [...rows].sort((x, y) => x.bm25Rank - y.bm25Rank).slice(0, 10)) console.log(show(r));
