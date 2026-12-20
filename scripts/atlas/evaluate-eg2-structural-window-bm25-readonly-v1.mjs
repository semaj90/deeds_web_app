import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute, basename } from 'node:path';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
import { validateSourceJudgmentsV1, scoreSourceRankingV1 } from './lib/source-ranked-judgments-v1.mjs';

const [input, expected, output, judgmentPath, judgmentSha256, ...extra] = process.argv.slice(2);
if (extra.length || Boolean(judgmentPath) !== Boolean(judgmentSha256)) throw new Error('JUDGMENT_ARGUMENTS_INVALID');
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw new Error('OUTPUT_INVALID');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = readFileSync(input);
if (sha(raw) !== expected) throw new Error('INPUT_DIGEST_MISMATCH');
const report = JSON.parse(raw);
if (report.schema !== 'atlas.eg2-structural-window-evaluation.v1' ||
    report.writesPerformed !== false || report.productionAdmission !== false ||
    !Array.isArray(report.files) || !report.files.length || report.files.length > 240) throw new Error('REPORT_INVALID');
const root = realpathSync('.');
const sources = new Map();
for (const file of report.files) {
  const target = realpathSync(resolve(root, file.path));
  const local = relative(root, target);
  if (local.startsWith('..') || isAbsolute(local) || sources.has(file.path)) throw new Error('SOURCE_SCOPE_INVALID');
  const bytes = readFileSync(target);
  if (bytes.length !== file.sourceBytes || 'sha256:' + sha(bytes) !== file.sourceRevision)
    throw new Error('SOURCE_REVISION_MISMATCH');
  sources.set(file.path, { file, bytes });
}
const queries = [...sources.keys()].map(path => ({ path, query: basename(path).replace(/\.[^.]+$/, '') }));
const reviewed = judgmentPath ? validateSourceJudgmentsV1(readFileSync(judgmentPath), judgmentSha256, sources) : null;
const variants = new Map();
function add(name, path, start, end) {
  const { bytes, file } = sources.get(path);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > bytes.length)
    throw new Error('SOURCE_SPAN_INVALID');
  const content = bytes.subarray(start, end);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content);
  if (!text.trim()) return;
  const rows = variants.get(name) ?? [];
  rows.push({ candidateId: sha(JSON.stringify([path, start, end])), ordinal: rows.length, sourceRef: path,
    // Diagnostic snapshot identity derived from the immutable input report.
    sourceRevision: file.sourceRevision, workspaceRevision: 'sha256:' + expected,
    byteStart: start, byteEnd: end, contentSha256: sha(content), text, sourceBytes: bytes });
  variants.set(name, rows);
}
for (const [path, { file, bytes }] of sources) {
  add('whole-source-diagnostic', path, 0, bytes.length);
  for (const window of file.windows) {
    for (const [a, b] of window.spans) add('window-' + window.limit + '-overlap-' + window.overlap, path, a, b);
  }
  for (const selection of file.structuralSelections) {
    for (const [a, b] of selection.spans) add('ast-only-' + selection.limit, path, a, b);
    for (const [a, b] of selection.withResidual.spans) add('ast-residual-' + selection.limit, path, a, b);
    if (selection.parentChild) {
      for (const [a, b] of selection.parentChild.leafSpans) add('ast-child-' + selection.limit, path, a, b);
      for (const [a, b] of selection.parentChild.withResidualSpans) add('ast-child-residual-' + selection.limit, path, a, b);
    }
  }
}
const results = [];
for (const [variant, documents] of variants) {
  const corpus = buildBm25CorpusReferenceV1(documents);
  const byId = new Map(documents.map(d => [d.candidateId, d.sourceRef]));
  const cases = queries.map(q => {
    const ranked = [...new Set(scoreBm25QueryV1(corpus, q.query).scores
      .filter(s => s.score > 0).map(s => byId.get(s.candidateId)))];
    const i = ranked.indexOf(q.path);
    return { ...q, sourceRank: i < 0 ? null : i + 1 };
  });
  const judgmentCases = reviewed?.map(q => {
    const ranked = scoreBm25QueryV1(corpus, q.query).scores.filter(s => s.score > 0).map(s => byId.get(s.candidateId));
    return { id: q.id, ...scoreSourceRankingV1(ranked, q.judgments) };
  });
  const aggregate = judgmentCases && Object.fromEntries(['recallAtK', 'reciprocalRank', 'ndcgAtK', 'unjudgedAtK']
    .map(key => [key, judgmentCases.reduce((sum, row) => sum + row[key], 0) / judgmentCases.length]));
  results.push({ variant, chunks: documents.length, corpusSha256: corpus.receiptSha256,
    sourceHitAt1: cases.filter(c => c.sourceRank === 1).length / cases.length,
    sourceHitAt5: cases.filter(c => c.sourceRank !== null && c.sourceRank <= 5).length / cases.length,
    sourceMrr: cases.reduce((sum, c) => sum + (c.sourceRank ? 1 / c.sourceRank : 0), 0) / cases.length,
    queries: cases, ...(judgmentCases ? { judgedSourceRanking: { k: 10, judgmentSha256, aggregate, queries: judgmentCases } } : {}) });
}
const bytes = Buffer.from(JSON.stringify({ schema: 'atlas.eg2-structural-bm25-diagnostic.v1',
  inputSha256: expected, tokenizerSha256: report.tokenizerSha256, auditSha256: report.auditSha256,
  authority: 'DIAGNOSTIC_ONLY', limitations: ['Filename queries are unreviewed and biased toward source names.',
    'Whole-source baseline is diagnostic and does not represent canonical chunks.'],
  writesPerformed: false, productionAdmission: false, results }, null, 2));
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: sha(bytes), variants: results.length, files: sources.size }));
