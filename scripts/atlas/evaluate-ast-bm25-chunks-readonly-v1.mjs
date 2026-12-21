import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { adaptTreeSitterEvidence } from './lib/treesitter-structural-observation-v1.mjs';
import { buildTree, collapse, candidates, selectUnits, classifyUnit, coverage, planStructuralResidualsV1, structuralHierarchyV1,
  uncoveredNonWhitespaceRanges } from './lib/structural-chunk-units-v1.mjs';
import { formatEg2DocumentInputV1, planTokenWindowsV1 } from './lib/eg2-rechunk-plan-v1.mjs';
import { tokenizeInBoundedBatchesV1 } from './lib/eg2-reembed-batch-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1, mapBm25CorpusShardV1, reduceBm25CorpusShardsV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
import { measureDeclarationChunkRecallV1 } from './lib/declaration-chunk-recall-v1.mjs';
import { readCurrentByteMatchedChunkBaselineV1 } from './lib/current-byte-matched-chunk-baseline-v1.mjs';

// Bounded diagnostic on current local bytes. No canonical admission or embedding.
const refs = ['scripts/atlas/lib/treesitter-structural-observation-v1.mjs', 'python/atlas_graph_runtime/packed_feature_block_v1.py'];
const sha = x => createHash('sha256').update(x).digest('hex');
const sourceFiles = refs.map(ref => ({ ref, bytes: readFileSync(ref) }));
// This is a diagnostic snapshot digest, never an admitted workspace revision.
const corpusRevision = `sha256:${sha(JSON.stringify(sourceFiles.map(f => [f.ref, `sha256:${sha(f.bytes)}`])))}`;
const health = await fetch('http://127.0.0.1:8094/health', { signal: AbortSignal.timeout(5000) }).then(r => r.json());
if (health.status !== 'ok' || !/^[a-f0-9]{64}$/.test(health.artifacts?.tokenizer_sha256 ?? '')) throw Error('TOKENIZER_IDENTITY_REQUIRED');
const count = async texts => (await tokenizeInBoundedBatchesV1({ texts, maxBatch: Math.min(4, health.max_batch),
  maxTokens: health.max_tokens, expectedModelId: health.model_id, requestSlice: async slice => {
    const r = await fetch('http://127.0.0.1:8094/tokenize', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts: slice }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw Error('TOKENIZER_UNAVAILABLE');
    const data = await r.json();
    // /tokenize returns the full count even when an oversized probe would
    // truncate during embedding. Only accepted windows may fit the budget.
    if (data.tokenizer_sha256 !== health.artifacts.tokenizer_sha256) throw Error('TOKENIZER_LINEAGE_MISMATCH');
    return data;
  } })).tokenCounts;
const files = [];
for (const { ref, bytes } of sourceFiles) {
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const revision = `sha256:${sha(bytes)}`;
  const r = await fetch('http://127.0.0.1:8095/ast/chunk', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source, language: ref.endsWith('.py') ? 'python' : 'javascript', filePath: ref,
      sourceRef: ref, sourceRevision: revision, workspaceRevision: corpusRevision }), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error('AST_UNAVAILABLE');
  const raw = await r.json();
  if (raw.source_revision !== revision || raw.source_ref !== ref || raw.workspace_revision !== corpusRevision) throw Error('AST_ECHO_MISMATCH');
  const ast = adaptTreeSitterEvidence({ sourceRef: ref, sourceRevision: revision, response: raw });
  const valid = ast.chunks.filter(c => c.startByte >= 0 && c.endByte > c.startByte && c.endByte <= bytes.length &&
    Buffer.from(bytes.subarray(c.startByte, c.endByte).toString('utf8')).equals(bytes.subarray(c.startByte, c.endByte)));
  const tree = buildTree(valid.map(c => ({ ...c, node_type: c.nodeType, start_byte: c.startByte, end_byte: c.endByte })));
  files.push({ ref, bytes, source, revision, tree, ast, engine: raw.engine, rootHasError: raw.root_has_error });
}
const reports = [];
const structuralDocs = []; const structuralCoverage = []; const residualDocs = []; const residualCoverage = []; const targets = [];
const hierarchyUnits = [];
let structuralOversize = 0, structuralBytes = 0;
for (const file of files) {
  const roots = file.tree.roots.map(collapse);
  const nodes = candidates(file.bytes, roots);
  const counts = await count(nodes.map(n => formatEg2DocumentInputV1(file.ref, file.bytes.subarray(...n.span).toString('utf8'))));
  const tokenCounts = new Map(nodes.map((n, i) => [n, counts[i]]));
  for (const unit of structuralHierarchyV1({ bytes: file.bytes, roots, tokensOf: n => tokenCounts.get(n) })) {
    hierarchyUnits.push({ ...unit, sourceRef: file.ref, sourceRevision: file.revision });
  }
  const units = selectUnits(roots, n => tokenCounts.get(n), 512);
  const spans = []; const categories = {};
  let lastEnd = 0;
  for (const unit of units) {
    const n = unit.node; const [start, end] = n.span;
    if (unit.oversize) { structuralOversize++; continue; }
    if (!n.name || start < lastEnd) continue;
    const text = file.bytes.subarray(start, end).toString('utf8');
    if (!text.trim()) continue;
    const category = classifyUnit(unit, { engine: file.engine, rootHasError: file.rootHasError,
      syntaxStatus: file.ast.syntaxStatus }).category;
    categories[category] = (categories[category] ?? 0) + 1;
    if (category === 'COMPLETE_DECLARATION' && typeof n.name === 'string' && n.name.trim() && targets.length < 24)
      targets.push({ query: n.name, sourceRef: file.ref, start, end });
    structuralDocs.push({ candidateId: `${file.ref}:${start}:${end}`, ordinal: structuralDocs.length, sourceRef: file.ref,
      sourceRevision: file.revision, workspaceRevision: corpusRevision, byteStart: start, byteEnd: end,
      text, sourceBytes: file.bytes, contentSha256: sha(text) });
    spans.push([start, end]); structuralBytes += end - start; lastEnd = end;
  }
  structuralCoverage.push({ sourceRef: file.ref, ...coverage(file.bytes, spans), categories,
    uncoveredNonWhitespaceRanges: uncoveredNonWhitespaceRanges(file.bytes, [0, file.bytes.length], spans),
    partialOverlaps: file.tree.partialOverlaps });
  const residual = await planStructuralResidualsV1({ bytes: file.bytes, sourceRef: file.ref, spans,
    countTokens: count, maxTokens: 512 });
  for (const chunk of residual.chunks) {
    const { byteStart, byteEnd, content, contentSha256 } = chunk;
    residualDocs.push({ candidateId: `${file.ref}:${byteStart}:${byteEnd}`, ordinal: 0,
      sourceRef: file.ref, sourceRevision: file.revision, workspaceRevision: corpusRevision,
      byteStart, byteEnd, text: content, sourceBytes: file.bytes, contentSha256 });
  }
  residualCoverage.push({ sourceRef: file.ref, residualCount: residual.chunks.length,
    ...coverage(file.bytes, [...spans, ...residual.chunks.map(c => [c.byteStart, c.byteEnd])]),
    remainingNonWhitespace: residual.remainingNonWhitespace });
}
const queries = ['source revision checksum', 'packed feature block', 'structural observation'];
const structuralCorpus = buildBm25CorpusReferenceV1(structuralDocs);
const rank = (corpus, query) => scoreBm25QueryV1(corpus, query).scores.filter(x => x.score > 0).slice(0, 5)
  .map(x => ({ sourceRef: x.sourceRef, start: x.byteStart, end: x.byteEnd, score: x.score }));
const structuralRankings = queries.map(query => ({ query, top: rank(structuralCorpus, query) }));
const completeDocs = [...structuralDocs, ...residualDocs].map((doc, ordinal) => ({ ...doc, ordinal }));
const completeCorpus = buildBm25CorpusReferenceV1(completeDocs);
// Exercise the existing map/reduce owner on the same qualified source spans.
const shardSize = Math.max(1, Math.ceil(completeDocs.length / 2));
const shards = [];
for (let start = 0; start < completeDocs.length; start += shardSize) {
  shards.push(mapBm25CorpusShardV1(completeDocs.slice(start, start + shardSize), { shardId: `canary-${start}` }));
}
const reducedCorpus = reduceBm25CorpusShardsV1(shards);
if (reducedCorpus.vocabularyRevision !== completeCorpus.vocabularyRevision
  || reducedCorpus.orderedRowChecksum !== completeCorpus.orderedRowChecksum
  || JSON.stringify(reducedCorpus.sparseMatrix) !== JSON.stringify(completeCorpus.sparseMatrix)) {
  throw Error('BM25_SHARDED_PARITY_FAILED');
}
const completeRankings = queries.map(query => ({ query, top: rank(completeCorpus, query) }));
if (!targets.length) throw Error('DECLARATION_TARGETS_UNAVAILABLE');
const evaluateTargets = corpus => measureDeclarationChunkRecallV1(targets, targets.map(t => ({ query: t.query, top: rank(corpus, t.query) })));
const structuralDeclarationRecall = evaluateTargets(structuralCorpus);
const completeDeclarationRecall = evaluateTargets(completeCorpus);
// Compare the union of parent/child declaration spans against the same queries.
// Each span is indexed once; links are structural observations only.
const hierarchyDocs = hierarchyUnits.map((u, ordinal) => {
  const file = sourceFiles.find(f => f.ref === u.sourceRef);
  const text = file.bytes.subarray(u.start, u.end).toString('utf8');
  return { candidateId: `${u.sourceRef}:${u.start}:${u.end}`, ordinal, sourceRef: u.sourceRef,
    sourceRevision: u.sourceRevision, workspaceRevision: corpusRevision, byteStart: u.start, byteEnd: u.end,
    text, sourceBytes: file.bytes, contentSha256: sha(text) };
});
const hierarchyCorpus = buildBm25CorpusReferenceV1(hierarchyDocs);
const hierarchy = { documents: hierarchyDocs.length, parentLinks: hierarchyUnits.filter(u => u.parentSpan).length,
  orderedRowChecksum: hierarchyCorpus.orderedRowChecksum, declarationRecall: evaluateTargets(hierarchyCorpus),
  rankings: queries.map(query => ({ query, top: rank(hierarchyCorpus, query) })),
  units: hierarchyUnits, authority: 'PARSER_CONTAINMENT_OBSERVATION_ONLY' };
let databaseBaseline = { status: 'NOT_REQUESTED' };
if (process.argv.includes('--compare-db-baseline')) {
  const baseline = await readCurrentByteMatchedChunkBaselineV1(sourceFiles, corpusRevision);
  if (!baseline.documents.length) throw Error('DATABASE_BASELINE_EMPTY');
  const corpus = buildBm25CorpusReferenceV1(baseline.documents);
  databaseBaseline = { ...baseline.receipt, orderedRowChecksum: corpus.orderedRowChecksum,
    vocabularyRevision: corpus.vocabularyRevision, rankings: queries.map(query => ({ query, top: rank(corpus, query) })),
    declarationRecall: evaluateTargets(corpus) };
}
for (const limit of [128, 256, 384, 512]) {
  for (const overlap of [0, 32, 64]) {
    const documents = []; let oversize = 0, truncation = 0;
    for (const file of files) {
      const windows = await planTokenWindowsV1({ sourceBytes: file.bytes, sourceRef: file.ref,
        countTokens: count, maxTokens: limit, overlapTokens: overlap });
      for (const { byteStart, byteEnd, text } of windows) {
        if (text.trim()) documents.push({ candidateId: `${file.ref}:${byteStart}:${byteEnd}`, ordinal: documents.length,
          sourceRef: file.ref, sourceRevision: file.revision, workspaceRevision: corpusRevision,
          byteStart, byteEnd, text, sourceBytes: file.bytes, contentSha256: sha(text) });
      }
    }
    const corpus = buildBm25CorpusReferenceV1(documents);
    const rankings = queries.map(query => {
      const result = scoreBm25QueryV1(corpus, query);
      return { query, top: result.scores.filter(x => x.score > 0).slice(0, 5).map(x => ({ sourceRef: x.sourceRef, start: x.byteStart, end: x.byteEnd, score: x.score })) };
    });
    reports.push({ limit, overlap, documents: documents.length, vocabulary: corpus.vocabulary.length,
      orderedRowChecksum: corpus.orderedRowChecksum, rankings, declarationRecall: evaluateTargets(corpus) });
  }
}
const astSummary = files.map(f => ({ sourceRef: f.ref, sourceRevision: f.revision, nodes: f.ast.chunks.length,
  rootCount: f.tree.roots.length, partialOverlaps: f.tree.partialOverlaps, syntaxStatus: f.ast.syntaxStatus }));
const report = { schema: 'atlas.ast-bm25-chunk-canary.v2', tokenizerSha256: health.artifacts.tokenizer_sha256,
  astSummary, structural: { documents: structuralDocs.length, oversizeExcluded: structuralOversize, coverage: structuralCoverage,
    coveredBytes: structuralBytes, orderedRowChecksum: structuralCorpus.orderedRowChecksum, rankings: structuralRankings },
  mapReduce: { shardCount: shards.length, vocabularyRevision: reducedCorpus.vocabularyRevision,
    orderedRowChecksum: reducedCorpus.orderedRowChecksum, shardReceipts: reducedCorpus.mapShardReceipts,
    singlePassParity: true },
  structuralWithResidual: { documents: completeDocs.length, coverage: residualCoverage,
    orderedRowChecksum: completeCorpus.orderedRowChecksum, rankings: completeRankings,
    residualAuthority: 'SOURCE_TEXT_ONLY_NO_SYMBOL_ASSERTION' },
  declarationKnownItem: { structural: structuralDeclarationRecall, structuralWithResidual: completeDeclarationRecall,
    selection: 'FIRST_24_COMPLETE_PARSER_DECLARATIONS', humanRelevance: false },
  databaseBaseline, reports, structuralHierarchy: hierarchy, canonicalAuthority: false, writesPerformed: false,
  limitations: ['Window token budgets include the EG2 prefix.', 'Structural selection excludes oversized leaves and unnamed spans; uncovered bytes are reported.', 'No relevance judgments or embeddings.'] };
const output = process.argv.find(a => a.startsWith('--output='))?.slice(9) ?? '.tmp/review/goal-ast-bm25-chunk-canary-v2.json';
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output)) throw Error('SCRATCH_OUTPUT_REQUIRED');
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ files: files.length, configurations: reports.length, astSummary: astSummary.map(x => ({ nodes: x.nodes, roots: x.rootCount })),
  output }));
