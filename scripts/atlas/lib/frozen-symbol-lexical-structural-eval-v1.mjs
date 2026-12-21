import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { coverage, uncoveredNonWhitespaceRanges } from './structural-chunk-units-v1.mjs';
import { buildBm25CorpusReferenceV1, mapBm25CorpusShardV1, reduceBm25CorpusShardsV1, scoreBm25QueryV1, tokenizeCodeAwareBm25V1 } from '../sparse/lib/bm25-corpus-reference-v1.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const canonical = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.entries(value).filter(([, child]) => child !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
};

export function tokenizeFrozenCodeV1(text) {
  return tokenizeCodeAwareBm25V1(String(text));
}

const ranked = (scores) => [...scores].sort((a, b) => b.score - a.score || a.ordinal - b.ordinal);
const reciprocalRank = (rows, positives) => {
  const rank = rows.findIndex((row) => positives.has(row.candidateId));
  return rank < 0 ? 0 : 1 / (rank + 1);
};
const tokenSurfacePattern = /[\p{L}\p{N}_$]+(?:[.-][\p{L}\p{N}_$]+)*/gu;
const hasContiguousTokenSequence = (tokens, sequence) => sequence.length > 0
  && tokens.some((_, start) => sequence.every((token, offset) => tokens[start + offset] === token));

// Binary fixture relevance; an unanswerable query has no ranking denominator.
export function rankedBinaryMetricsV1(rows, positives, k) {
  if (!Number.isSafeInteger(k) || k < 1 || new Set(rows.map(r => r.candidateId)).size !== rows.length)
    throw Error('RANK_METRIC_INPUT_INVALID');
  if (!positives.size) return null;
  const hits = rows.slice(0, k).map(r => Number(positives.has(r.candidateId)));
  let count = 0, ap = 0, dcg = 0;
  for (let i = 0; i < hits.length; i++) {
    if (hits[i]) { count++; ap += count / (i + 1); dcg += 1 / Math.log2(i + 2); }
  }
  const ideal = Array.from({ length: Math.min(k, positives.size) }, (_, i) => 1 / Math.log2(i + 2)).reduce((a, b) => a + b, 0);
  const first = hits.indexOf(1);
  return { precision: count / k, recall: count / positives.size, averagePrecision: ap / Math.min(k, positives.size),
    ndcg: dcg / ideal, reciprocalRank: first < 0 ? 0 : 1 / (first + 1) };
}

// Paired query-level resampling preserves the same query cohort for both lanes.
export function pairedRankingIntervalV1(pairs, { samples = 2000, seed = 42 } = {}) {
  if (!Array.isArray(pairs) || !Number.isSafeInteger(samples) || samples < 100 || samples > 100000
    || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('PAIRED_METRIC_INPUT_INVALID');
  if (!pairs.length) return null;
  const seen = new Set();
  const deltas = pairs.map(({ caseId, baseline, challenger }) => {
    if (!caseId || seen.has(caseId) || !Number.isFinite(baseline) || !Number.isFinite(challenger)
      || baseline < 0 || baseline > 1 || challenger < 0 || challenger > 1) throw Error('PAIRED_METRIC_PAIR_INVALID');
    seen.add(caseId);
    return challenger - baseline;
  });
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
  const mean = values => values.reduce((sum, x) => sum + x, 0) / values.length;
  const resampled = Array.from({ length: samples }, () => {
    let total = 0;
    for (let i = 0; i < deltas.length; i++) total += deltas[Math.floor(random() * deltas.length)];
    return total / deltas.length;
  }).sort((a, b) => a - b);
  const quantile = p => {
    const index = (resampled.length - 1) * p, lo = Math.floor(index), hi = Math.ceil(index);
    return resampled[lo] + (resampled[hi] - resampled[lo]) * (index - lo);
  };
  return { queryCount: deltas.length, meanDelta: mean(deltas), confidence: 0.95,
    lower: quantile(0.025), upper: quantile(0.975), samples, seed,
    method: 'PAIRED_QUERY_PERCENTILE_BOOTSTRAP' };
}

// Queries sharing a positive source belong to the same resampling unit.
// Connected components handle queries with positives in multiple files.
export function pairedSourceIntervalV1(pairs, { samples = 2000, seed = 42 } = {}) {
  if (!Array.isArray(pairs) || !Number.isSafeInteger(samples) || samples < 100 || samples > 100000
    || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('SOURCE_INTERVAL_CONFIG_INVALID');
  if (!pairs.length) return null;
  const parent = pairs.map((_, i) => i), owners = new Map(), ids = new Set();
  const root = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  pairs.forEach(({ caseId, sourceRefs, baseline, challenger }, i) => {
    if (typeof caseId !== 'string' || !caseId || ids.has(caseId) || !Array.isArray(sourceRefs) || !sourceRefs.length
      || sourceRefs.some(s => typeof s !== 'string' || !s.trim()) || !Number.isFinite(baseline)
      || !Number.isFinite(challenger) || baseline < 0 || baseline > 1 || challenger < 0 || challenger > 1) {
      throw Error('SOURCE_INTERVAL_PAIR_INVALID');
    }
    ids.add(caseId);
    for (const source of sourceRefs) {
      if (owners.has(source)) parent[root(i)] = root(owners.get(source));
      else owners.set(source, i);
    }
  });
  const groups = new Map();
  pairs.forEach((p, i) => {
    const key = root(i), g = groups.get(key) ?? { sum: 0, count: 0 };
    g.sum += p.challenger - p.baseline; g.count++; groups.set(key, g);
  });
  const values = [...groups.values()];
  let state = seed >>> 0;
  const draws = [];
  // A single connected component cannot estimate between-source uncertainty.
  if (values.length > 1) for (let n = 0; n < samples; n++) {
    let sum = 0, count = 0;
    for (let j = 0; j < values.length; j++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const g = values[Math.floor(state / 4294967296 * values.length)];
      sum += g.sum; count += g.count;
    }
    draws.push(sum / count);
  }
  draws.sort((a, b) => a - b);
  const quantile = p => {
    const x = (draws.length - 1) * p, lo = Math.floor(x), hi = Math.ceil(x);
    return draws[lo] + (draws[hi] - draws[lo]) * (x - lo);
  };
  return { queryCount: pairs.length, sourceGroupCount: values.length,
    meanDelta: values.reduce((n, g) => n + g.sum, 0) / pairs.length,
    interval95: draws.length ? [quantile(.025), quantile(.975)] : null,
    samples: draws.length, seed, method: 'CONNECTED_SOURCE_GROUP_PERCENTILE_BOOTSTRAP' };
}

function makeChunkRow(candidate, variant, byteStart, byteEnd, text) {
  const content = Buffer.from(text, 'utf8');
  const sourceBytes = Buffer.from(candidate.contentUtf8, 'utf8');
  if (content.length !== byteEnd - byteStart) throw new Error('FROZEN_CHUNK_BYTE_RANGE_MISMATCH');
  if (byteEnd > sourceBytes.length || !sourceBytes.subarray(byteStart, byteEnd).equals(content)) {
    throw new Error('FROZEN_CHUNK_SOURCE_BYTE_MISMATCH');
  }
  return {
    candidateId: `${candidate.candidateId}:${variant}:${byteStart}-${byteEnd}`,
    sourceRef: candidate.sourceRef,
    sourceRevision: candidate.sourceRevision,
    workspaceRevision: candidate.workspaceRevision,
    byteStart,
    byteEnd,
    contentSha256: sha256(content),
    sourceBytes,
    text,
    parentCandidateId: candidate.candidateId,
    parentOrdinal: candidate.candidateOrdinal,
  };
}

function deriveAstBoundaryChunks(candidates) {
  const chunks = [];
  const excluded = [];
  for (const candidate of candidates) {
    const parser = candidate.structuralCrosswalk?.parser;
    const content = Buffer.from(candidate.contentUtf8, 'utf8');
    if (parser?.parserObservation?.source_sha256 !== sha256(content)
      || candidate.structuralCrosswalk?.scanCompleteness !== 'COMPLETE'
      || candidate.structuralCrosswalk?.syntaxStatus !== 'CLEAN') {
      excluded.push({ candidateId: candidate.candidateId, reason: 'PARSER_RECEIPT_OR_SOURCE_MISMATCH' });
      continue;
    }
    const uniqueNodes = new Map();
    for (const match of candidate.structuralCrosswalk.matches ?? []) {
      if (typeof match.symbolVersionId !== 'string' || !match.symbolVersionId
        || typeof match.qualifiedName !== 'string' || !match.qualifiedName) continue;
      const symbolStart = Number(match.evidenceSpan?.start);
      const symbolEnd = Number(match.evidenceSpan?.end);
      const containing = (match.containingNodes ?? []).filter((node) => {
        const start = Number(node.startByte);
        const end = Number(node.endByte);
        return Number.isSafeInteger(start) && Number.isSafeInteger(end)
          && start <= symbolStart && end >= symbolEnd && start >= 0 && end <= content.length && end > start
          && Number(node.byteLength) === end - start;
      }).sort((left, right) => (left.endByte - left.startByte) - (right.endByte - right.startByte));
      const node = containing[0];
      if (node) {
        const key = `${node.startByte}:${node.endByte}`;
        const record = uniqueNodes.get(key) ?? { node, symbolVersionIds: new Set(), qualifiedNames: new Set() };
        record.symbolVersionIds.add(match.symbolVersionId);
        record.qualifiedNames.add(match.qualifiedName);
        uniqueNodes.set(key, record);
      }
    }
    for (const record of [...uniqueNodes.values()].sort((a, b) => a.node.startByte - b.node.startByte || a.node.endByte - b.node.endByte)) {
      const node = record.node;
      const byteStart = Number(node.startByte);
      const byteEnd = Number(node.endByte);
      const text = content.subarray(byteStart, byteEnd).toString('utf8');
      chunks.push({
        ...makeChunkRow(candidate, 'ast', byteStart, byteEnd, text),
        astNodeType: node.nodeType,
        astKind: node.kind,
        symbolVersionIds: [...record.symbolVersionIds].sort(),
        qualifiedNames: [...record.qualifiedNames].sort(),
      });
    }
    if (!uniqueNodes.size) excluded.push({ candidateId: candidate.candidateId, reason: 'NO_EXACT_SYMBOL_CONTAINING_NODE' });
  }
  return { chunks, excluded };
}

// Retain the qualified enclosing syntax span as a separate retrieval unit.
// Parent and child units may overlap and collapse to the same candidate at scoring time.
export function deriveEnclosingSymbolChunksV1(candidates) {
  const chunks = [], excluded = [];
  for (const candidate of candidates) {
    const bytes = Buffer.from(candidate.contentUtf8, 'utf8');
    const crosswalk = candidate.structuralCrosswalk;
    if (crosswalk?.parser?.parserObservation?.source_sha256 !== sha256(bytes)
      || crosswalk.scanCompleteness !== 'COMPLETE' || crosswalk.syntaxStatus !== 'CLEAN') {
      excluded.push(candidate.candidateId);
      continue;
    }
    const seen = new Set();
    for (const match of crosswalk.matches ?? []) {
      if (!match.symbolVersionId || !match.evidenceSpan) continue;
      const nodes = (match.containingNodes ?? []).filter(n =>
        Number.isSafeInteger(n.startByte) && Number.isSafeInteger(n.endByte)
        && n.startByte >= 0 && n.endByte <= bytes.length && n.endByte > n.startByte
        && n.byteLength === n.endByte - n.startByte
        && n.startByte <= match.evidenceSpan.start && n.endByte >= match.evidenceSpan.end);
      nodes.sort((a, b) => b.byteLength - a.byteLength || a.startByte - b.startByte);
      const node = nodes[0];
      if (!node) continue;
      const key = node.startByte + ':' + node.endByte;
      if (seen.has(key)) continue;
      seen.add(key);
      const text = bytes.subarray(node.startByte, node.endByte).toString('utf8');
      chunks.push({ ...makeChunkRow(candidate, 'ast-enclosing', node.startByte, node.endByte, text),
        astNodeType: node.nodeType, astKind: node.kind, symbolVersionIds: [match.symbolVersionId],
        qualifiedNames: [match.qualifiedName] });
    }
  }
  return { chunks, excluded };
}

function deriveTokenWindowChunks(candidates, windowSize, overlap) {
  const chunks = [];
  for (const candidate of candidates) {
    const text = candidate.contentUtf8;
    const surfaces = [...text.matchAll(tokenSurfacePattern)];
    if (!surfaces.length) continue;
    const step = windowSize - overlap;
    if (step <= 0) throw new Error('FROZEN_TOKEN_WINDOW_OVERLAP_INVALID');
    const bytes = Buffer.from(text, 'utf8');
    for (let tokenStart = 0; tokenStart < surfaces.length; tokenStart += step) {
      const tokenEnd = Math.min(surfaces.length, tokenStart + windowSize);
      const startUtf16 = surfaces[tokenStart].index;
      const last = surfaces[tokenEnd - 1];
      const endUtf16 = last.index + last[0].length;
      const byteStart = Buffer.byteLength(text.slice(0, startUtf16), 'utf8');
      const byteEnd = Buffer.byteLength(text.slice(0, endUtf16), 'utf8');
      const chunkText = bytes.subarray(byteStart, byteEnd).toString('utf8');
      chunks.push({
        ...makeChunkRow(candidate, `window-${windowSize}-${overlap}`, byteStart, byteEnd, chunkText),
        surfaceTokenStart: tokenStart,
        surfaceTokenEnd: tokenEnd,
        windowSize,
        overlap,
      });
      if (tokenEnd === surfaces.length) break;
    }
  }
  return chunks;
}

export function evaluateChunkingVariant(variant, chunks, queries, candidates, metadata = {}) {
  if (!chunks.length) return { variant, status: 'NO_QUALIFIED_CHUNKS', chunkCount: 0, ...metadata };
  const indexedChunks = chunks.map((chunk, ordinal) => ({ ...chunk, ordinal }));
  const receipt = buildBm25CorpusReferenceV1(indexedChunks);
  const ordinalById = new Map(candidates.map((candidate) => [candidate.candidateId, candidate.candidateOrdinal]));
  const parentByChunkId = new Map(indexedChunks.map((chunk) => [chunk.candidateId, chunk.parentCandidateId]));
  const queryResults = queries.map((query) => {
    const maxScoreByCandidate = new Map();
    for (const scored of scoreBm25QueryV1(receipt, query.query).scores) {
      const parentId = parentByChunkId.get(scored.candidateId);
      maxScoreByCandidate.set(parentId, Math.max(maxScoreByCandidate.get(parentId) ?? 0, scored.score));
    }
    const rankedRows = ranked(candidates.map((candidate) => ({
      candidateId: candidate.candidateId,
      ordinal: ordinalById.get(candidate.candidateId),
      score: maxScoreByCandidate.get(candidate.candidateId) ?? 0,
    })).filter(row => row.score > 0));
    const positives = new Set(query.positiveCandidateIds);
    return {
      caseId: query.caseId,
      expectedOutcome: query.expectedOutcome,
      binaryMetricsAtK: rankedBinaryMetricsV1(rankedRows, positives, Math.min(10, candidates.length)),
      reciprocalRankAt5: reciprocalRank(rankedRows.slice(0, 5), positives),
      topScore: rankedRows[0]?.score ?? null,
      topIsPositive: rankedRows.length > 0 && positives.has(rankedRows[0].candidateId),
      topCandidateIds: rankedRows.slice(0, 5).map((row) => row.candidateId),
      noAnswerTopScore: query.expectedOutcome === 'NO_ANSWER' ? rankedRows[0]?.score ?? 0 : null,
    };
  });
  const answerQueries = queryResults.filter((row) => row.expectedOutcome === 'ANSWER_FOUND');
  const noAnswerQueries = queryResults.filter((row) => row.expectedOutcome === 'NO_ANSWER');
  // Diagnostic operating points only. Choosing a threshold requires separate reviewed validation data.
  const thresholds = [0, ...new Set(queryResults.map((row) => row.topScore).filter((score) => score !== null && score > 0))]
    .sort((a, b) => a - b);
  const abstentionCurve = thresholds.map((threshold) => {
    const accepted = (row) => row.topScore !== null && row.topScore > threshold;
    return { thresholdExclusive: threshold,
      answeredPositive: answerQueries.filter(accepted).length,
      correctTopPositive: answerQueries.filter((row) => accepted(row) && row.topIsPositive).length,
      falseAnswer: noAnswerQueries.filter(accepted).length,
      abstainedNoAnswer: noAnswerQueries.filter((row) => !accepted(row)).length };
  });
  const spansByParent = new Map(candidates.map((candidate) => [candidate.candidateId, []]));
  for (const chunk of chunks) spansByParent.get(chunk.parentCandidateId).push([chunk.byteStart, chunk.byteEnd]);
  const sourceCoverage = candidates.map((candidate) => {
    const bytes = Buffer.from(candidate.contentUtf8, 'utf8');
    const spans = spansByParent.get(candidate.candidateId);
    const { covered, total } = coverage(bytes, spans);
    return { candidateId: candidate.candidateId, coveredNonWhitespaceBytes: covered, totalNonWhitespaceBytes: total,
      uncoveredRanges: uncoveredNonWhitespaceRanges(bytes, [0, bytes.length], spans) };
  });
  return {
    variant,
    status: 'FIXTURE_DIAGNOSTIC',
    chunkCount: chunks.length,
    sourceCoverage,
    sourceSpanChecksum: receipt.orderedRowChecksum,
    chunkIdentityMap: chunks.map((chunk) => ({
      candidateId: chunk.candidateId,
      parentCandidateId: chunk.parentCandidateId,
      parentOrdinal: chunk.parentOrdinal,
      sourceRef: chunk.sourceRef,
      sourceRevision: chunk.sourceRevision,
      workspaceRevision: chunk.workspaceRevision,
      byteStart: chunk.byteStart,
      byteEnd: chunk.byteEnd,
      contentSha256: chunk.contentSha256,
      ...(chunk.astNodeType ? {
        astNodeType: chunk.astNodeType,
        astKind: chunk.astKind,
        symbolVersionIds: chunk.symbolVersionIds,
        qualifiedNames: chunk.qualifiedNames,
      } : {}),
      ...(chunk.windowSize ? {
        windowSize: chunk.windowSize,
        overlap: chunk.overlap,
        surfaceTokenStart: chunk.surfaceTokenStart,
        surfaceTokenEnd: chunk.surfaceTokenEnd,
      } : {}),
    })),
    vocabularyRevision: receipt.vocabularyRevision,
    weightingRevision: receipt.weightingRevision,
    // Surface-token windows and syntax spans have no model-tokenizer receipt.
    // Their lengths cannot establish whether an EG2 input would be truncated.
    truncationCount: null,
    modelTokenBudgetStatus: 'UNMEASURED_REQUIRES_PINNED_TOKENIZER',
    metrics: {
      meanReciprocalRankAt5: answerQueries.length
        ? answerQueries.reduce((sum, row) => sum + row.reciprocalRankAt5, 0) / answerQueries.length
        : null,
      answerQueryCount: answerQueries.length,
      noAnswerQueryCount: noAnswerQueries.length,
      noAnswerTopHitCount: noAnswerQueries.filter((row) => row.noAnswerTopScore > 0).length,
      binaryMetricsAt10: Object.fromEntries(['precision', 'recall', 'averagePrecision', 'ndcg', 'reciprocalRank']
        .map(metric => [metric, answerQueries.length ? answerQueries.reduce((sum, row) => sum + row.binaryMetricsAtK[metric], 0) / answerQueries.length : null])),
      abstentionCurve,
      abstentionThresholdSelected: false,
      qrelsStatus: 'MANUAL_FIXTURE_EXPECTATIONS_NOT_REVIEWED_HUMAN_RELEVANCE',
    },
    queries: queryResults,
    ...metadata,
  };
}

function evaluateChunkingAblations(candidates, queries) {
  const ast = deriveAstBoundaryChunks(candidates);
  const enclosing = deriveEnclosingSymbolChunksV1(candidates);
  const residualChunks = [];
  for (const candidate of candidates) {
    const bytes = Buffer.from(candidate.contentUtf8, 'utf8');
    const spans = ast.chunks.filter((chunk) => chunk.parentCandidateId === candidate.candidateId)
      .map((chunk) => [chunk.byteStart, chunk.byteEnd]);
    for (const [start, end] of uncoveredNonWhitespaceRanges(bytes, [0, bytes.length], spans)) {
      residualChunks.push(makeChunkRow(candidate, 'ast-residual', start, end, bytes.subarray(start, end).toString('utf8')));
    }
  }
  const variants = [evaluateChunkingVariant('tree_sitter_smallest_symbol_containing_node', ast.chunks, queries, candidates, {
    parserExcludedCandidates: ast.excluded,
  })];
  variants.push(evaluateChunkingVariant('tree_sitter_symbols_plus_residual', [...ast.chunks, ...residualChunks], queries, candidates, {
    parserExcludedCandidates: ast.excluded,
    residualChunkCount: residualChunks.length,
    residualAuthority: 'SOURCE_TEXT_ONLY_NO_SYMBOL_ASSERTION',
  }));
  variants.push(evaluateChunkingVariant('tree_sitter_enclosing_symbol_node', enclosing.chunks, queries, candidates, {
    parserExcludedCandidates: enclosing.excluded,
  }));
  for (const windowSize of [128, 256, 384, 512]) {
    for (const overlap of [0, 32, 64]) {
      const variant = `surface-token-window-${windowSize}-overlap-${overlap}`;
      variants.push(evaluateChunkingVariant(
        variant,
        deriveTokenWindowChunks(candidates, windowSize, overlap),
        queries,
        candidates,
        { windowSize, overlap, windowTokenBasis: 'unicode_surface_tokens_before_identifier_expansion' },
      ));
    }
  }
  return {
    schema: 'atlas.frozen-ast-bm25-chunk-ablation.v1',
    authority: { canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false },
    variants,
  };
}

export async function evaluateFrozenSymbolLexicalStructuralV1(releaseRootInput) {
  const releaseRoot = path.resolve(releaseRootInput);
  const manifestBytes = await readFile(path.join(releaseRoot, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const detachedDigest = (await readFile(path.join(releaseRoot, 'manifest.sha256'), 'utf8')).trim().split(/\s+/, 1)[0];
  if (sha256(manifestBytes) !== detachedDigest || manifest.schema !== 'atlas.frozen-evaluation-corpus-release.v1'
    || manifest.authority?.canonicalAuthority !== false || manifest.authority?.productionAdmission !== false
    || manifest.authority?.qloraExportEligible !== false || !manifest.structuralCrosswalk?.reportSha256) {
    throw new Error('FROZEN_LEXICAL_EVAL_RELEASE_MANIFEST_INVALID');
  }
  const artifactBytes = {};
  for (const name of ['candidates.jsonl', 'queries.jsonl']) {
    const bytes = await readFile(path.join(releaseRoot, name));
    if (manifest.artifacts?.[name]?.sha256 !== sha256(bytes)
      || manifest.artifacts?.[name]?.bytes !== bytes.length) throw new Error(`FROZEN_LEXICAL_EVAL_ARTIFACT_MISMATCH:${name}`);
    artifactBytes[name] = bytes;
  }
  const parseJsonl = (bytes) => bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  const candidates = parseJsonl(artifactBytes['candidates.jsonl']);
  const queries = parseJsonl(artifactBytes['queries.jsonl']);
  if (candidates.length !== manifest.counts?.candidates || queries.length !== manifest.counts?.queryCases
    || candidates.some((row, ordinal) => row.candidateOrdinal !== ordinal || row.trainingEligible !== false
      || row.workspaceRevision !== manifest.workspaceRevision || !row.structuralCrosswalk?.parser?.engine)
    || new Set(candidates.map((row) => row.candidateId)).size !== candidates.length) {
    throw new Error('FROZEN_LEXICAL_EVAL_CANDIDATE_MAP_INVALID');
  }

  const bm25Documents = candidates.map((candidate) => {
    const textBytes = Buffer.from(candidate.contentUtf8, 'utf8');
    if (candidate.contentBytes !== undefined && candidate.contentBytes !== textBytes.length) {
      throw new Error(`FROZEN_LEXICAL_EVAL_CONTENT_BYTE_LENGTH_MISMATCH:${candidate.candidateId}`);
    }
    const contentSha256 = sha256(textBytes);
    if (candidate.contentSha256 !== undefined && candidate.contentSha256 !== contentSha256) {
      throw new Error(`FROZEN_LEXICAL_EVAL_CONTENT_HASH_MISMATCH:${candidate.candidateId}`);
    }
    return {
      candidateId: candidate.candidateId,
      sourceRef: candidate.sourceRef,
      sourceRevision: candidate.sourceRevision,
      workspaceRevision: candidate.workspaceRevision,
      ordinal: candidate.candidateOrdinal,
      byteStart: 0,
      byteEnd: textBytes.length,
      contentSha256,
      sourceBytes: textBytes,
      text: candidate.contentUtf8,
    };
  });
  const bm25Corpus = buildBm25CorpusReferenceV1(bm25Documents);
  const shards = [];
  const shardSize = Math.max(1, Math.ceil(bm25Documents.length / 4));
  for (let start = 0; start < bm25Documents.length; start += shardSize) {
    shards.push(mapBm25CorpusShardV1(bm25Documents.slice(start, start + shardSize), { shardId: `frozen-${start}` }));
  }
  const reduced = reduceBm25CorpusShardsV1([...shards].reverse());
  if (reduced.vocabularyRevision !== bm25Corpus.vocabularyRevision ||
      reduced.weightingRevision !== bm25Corpus.weightingRevision ||
      reduced.candidateOrdinalMapChecksum !== bm25Corpus.candidateOrdinalMapChecksum ||
      reduced.sparseMatrix.matrixSha256 !== bm25Corpus.sparseMatrix.matrixSha256) {
    throw new Error('FROZEN_BM25_SHARD_PARITY_MISMATCH');
  }
  for (const query of queries) {
    const scores = (corpus) => scoreBm25QueryV1(corpus, query.query).scores.map(({ candidateId, score }) => [candidateId, score]);
    if (JSON.stringify(scores(reduced)) !== JSON.stringify(scores(bm25Corpus))) {
      throw new Error('FROZEN_BM25_SHARD_QUERY_PARITY_MISMATCH');
    }
  }

  const docs = candidates.map((candidate) => tokenizeFrozenCodeV1(candidate.contentUtf8));
  const vocabulary = [...new Set(docs.flat())].sort();
  const vocabularyIndex = new Map(vocabulary.map((term, i) => [term, i]));
  const documentFrequency = new Map(vocabulary.map((term) => [term, docs.reduce((n, doc) => n + (doc.includes(term) ? 1 : 0), 0)]));
  const averageLength = docs.reduce((n, doc) => n + doc.length, 0) / Math.max(1, docs.length);
  const csrRows = docs.map((doc, ordinal) => {
    const counts = new Map();
    for (const term of doc) counts.set(term, (counts.get(term) ?? 0) + 1);
    const entries = [...counts].sort(([a], [b]) => vocabularyIndex.get(a) - vocabularyIndex.get(b));
    return {
      ordinal,
      candidateId: candidates[ordinal].candidateId,
      sourceRef: candidates[ordinal].sourceRef,
      sourceRevision: candidates[ordinal].sourceRevision,
      workspaceRevision: candidates[ordinal].workspaceRevision,
      indices: entries.map(([term]) => vocabularyIndex.get(term)),
      values: entries.map(([, tf]) => tf),
    };
  });
  const ordinalRows = candidates.map((candidate) => ({
    ordinal: candidate.candidateOrdinal,
    candidateId: candidate.candidateId,
    sourceRef: candidate.sourceRef,
    sourceRevision: candidate.sourceRevision,
    workspaceRevision: candidate.workspaceRevision,
  }));
  const ordinalMapChecksum = sha256(Buffer.from(canonical(ordinalRows)));
  if (bm25Corpus.candidateOrdinalMapChecksum !== ordinalMapChecksum) {
    throw new Error('FROZEN_LEXICAL_EVAL_BM25_ORDINAL_MAP_MISMATCH');
  }
  const vocabularyRevision = sha256(Buffer.from(canonical(vocabulary)));
  const csrChecksum = sha256(Buffer.from(canonical({ ordinalMapChecksum, vocabularyRevision, rows: csrRows })));

  const caseResults = queries.map((query) => {
    if (query.workspaceRevision && query.workspaceRevision !== manifest.workspaceRevision) throw new Error(`FROZEN_LEXICAL_EVAL_QUERY_REVISION_MISMATCH:${query.caseId}`);
    const terms = tokenizeFrozenCodeV1(query.query);
    const ordinalByCandidateId = new Map(candidates.map((candidate) => [candidate.candidateId, candidate.candidateOrdinal]));
    const lexical = ranked(scoreBm25QueryV1(bm25Corpus, query.query).scores.filter(row => row.score > 0).map((row) => ({
      ...row,
      ordinal: ordinalByCandidateId.get(row.candidateId),
    })));
    const queryTerms = terms;
    const structural = candidates.map((candidate, ordinal) => {
      const matches = (candidate.structuralCrosswalk.matches ?? []).filter((symbol) => {
        const name = symbol.qualifiedName.split(/::|\.|#/).at(-1);
        const symbolTerms = tokenizeFrozenCodeV1(name);
        return hasContiguousTokenSequence(queryTerms, symbolTerms);
      });
      return { ordinal, candidateId: candidate.candidateId, sourceRef: candidate.sourceRef, sourceRevision: candidate.sourceRevision,
        score: matches.length > 0 ? 1 : 0, symbolVersionIds: matches.map((match) => match.symbolVersionId) };
    }).filter((row) => row.score > 0).sort((a, b) => a.ordinal - b.ordinal);
    const positives = new Set(query.positiveCandidateIds);
    const topK = Math.min(5, candidates.length);
    const lexicalTop = lexical.slice(0, topK);
    const structuralTop = structural.slice(0, topK);
    const negativeIds = query.hardNegativeCandidateIds ?? [];
    if (!Array.isArray(negativeIds)) throw new Error(`FROZEN_LEXICAL_EVAL_HARD_NEGATIVE_INVALID:${query.caseId}`);
    const negatives = new Set(negativeIds);
    if (negatives.size !== negativeIds.length
      || [...negatives].some((id) => !ordinalByCandidateId.has(id) || positives.has(id))) {
      throw new Error(`FROZEN_LEXICAL_EVAL_HARD_NEGATIVE_INVALID:${query.caseId}`);
    }
    const union = new Set([...lexicalTop, ...structuralTop].map((row) => row.candidateId));
    const intersection = new Set(lexicalTop.map((row) => row.candidateId).filter((id) => structuralTop.some((row) => row.candidateId === id)));
    return {
      caseId: query.caseId,
      expectedOutcome: query.expectedOutcome,
      labelStatus: query.relevanceLabelStatus,
      labelBasis: query.labelBasis,
      positiveSourceRefs: [...new Set([...positives].map(id => candidates[ordinalByCandidateId.get(id)]?.sourceRef)
        .filter(Boolean))].sort(),
      positiveCount: positives.size,
      hardNegativeCount: negatives.size,
      hardNegativeHitsAtK: {
        lexical: lexicalTop.filter((row) => negatives.has(row.candidateId)).map((row) => row.candidateId),
        structural: structuralTop.filter((row) => negatives.has(row.candidateId)).map((row) => row.candidateId),
      },
      hardNegativeScoredHitsAtK: {
        lexical: lexicalTop.filter((row) => row.score > 0 && negatives.has(row.candidateId)).map((row) => row.candidateId),
        structural: structuralTop.filter((row) => row.score > 0 && negatives.has(row.candidateId)).map((row) => row.candidateId),
      },
      lexical: {
        algorithm: 'BM25_OKAPI_REFERENCE_K1_1.2_B_0.75_FIXTURE_ONLY',
        rankedCandidateIdsAt10: lexical.slice(0, 10).map(row => row.candidateId),
        nominationCount: lexical.length,
        topCandidateIds: lexicalTop.map((row) => row.candidateId),
        scoredTopCandidateIds: lexicalTop.filter((row) => row.score > 0).map((row) => row.candidateId),
        scoredTop: lexicalTop.filter((row) => row.score > 0).map(({ candidateId, score }) => ({ candidateId, score })),
        firstPositiveRank: lexical.findIndex((row) => positives.has(row.candidateId)) < 0 ? null : lexical.findIndex((row) => positives.has(row.candidateId)) + 1,
        reciprocalRank: reciprocalRank(lexical, positives),
        binaryMetricsAtK: rankedBinaryMetricsV1(lexical, positives, topK),
        binaryMetricsAt10: rankedBinaryMetricsV1(lexical, positives, 10),
      },
      structural: {
        algorithm: 'EXACT_SYMBOL_NAME_TOKEN_MATCH_FIXTURE_ONLY',
        rankedCandidateIdsAt10: structural.slice(0, 10).map(row => row.candidateId),
        nominationCount: structural.length,
        topCandidateIds: structuralTop.map((row) => row.candidateId),
        firstPositiveRank: structural.findIndex((row) => positives.has(row.candidateId)) < 0 ? null : structural.findIndex((row) => positives.has(row.candidateId)) + 1,
        reciprocalRank: reciprocalRank(structural, positives),
        binaryMetricsAtK: rankedBinaryMetricsV1(structural, positives, topK),
        binaryMetricsAt10: rankedBinaryMetricsV1(structural, positives, 10),
        hits: structuralTop,
      },
      overlapAt5: { intersectionCount: intersection.size, unionCount: union.size, jaccard: union.size ? intersection.size / union.size : 1 },
      candidateCount: candidates.length,
      topK,
      truncatedCandidateCount: Math.max(0, candidates.length - topK),
      featureMasks: { fixtureOkapiBm25Available: 1, exactSymbolAvailable: 1, eg2SemanticAvailable: 0, graphAvailable: 0 },
      fixtureMetricsOnly: true,
    };
  });
  const chunkingAblations = evaluateChunkingAblations(candidates, queries);
  const answerCases = caseResults.filter((item) => item.expectedOutcome === 'ANSWER_FOUND' && item.positiveCount > 0);
  const exactSymbolCases = answerCases.filter((item) => item.structural.topCandidateIds.length > 0);
  const noAnswerCases = caseResults.filter((item) => item.expectedOutcome === 'NO_ANSWER');
  const average = (items, selector) => items.length
    ? items.reduce((sum, item) => sum + selector(item), 0) / items.length
    : null;
  const pairedIntervals = Object.fromEntries([['allAnswerQueries', answerCases], ['exactSymbolQueries', exactSymbolCases]]
    .map(([stratum, cases]) => [stratum, Object.fromEntries(['precision', 'recall', 'averagePrecision', 'ndcg', 'reciprocalRank']
      .map(metric => [metric, pairedRankingIntervalV1(cases.map(item => ({ caseId: item.caseId,
        baseline: item.lexical.binaryMetricsAtK[metric], challenger: item.structural.binaryMetricsAtK[metric] })))]))]));
  const pairedIntervalsAt10 = Object.fromEntries([['allAnswerQueries', answerCases], ['exactSymbolQueries', exactSymbolCases]]
    .map(([stratum, cases]) => [stratum, Object.fromEntries(['precision', 'recall', 'averagePrecision', 'ndcg', 'reciprocalRank']
      .map(metric => [metric, pairedRankingIntervalV1(cases.map(item => ({ caseId: item.caseId,
        baseline: item.lexical.binaryMetricsAt10[metric], challenger: item.structural.binaryMetricsAt10[metric] })))]))]));
  const pairedSourceIntervalsAt10 = Object.fromEntries([['allAnswerQueries', answerCases], ['exactSymbolQueries', exactSymbolCases]]
    .map(([stratum, cases]) => [stratum, Object.fromEntries(['precision', 'recall', 'averagePrecision', 'ndcg', 'reciprocalRank']
      .map(metric => [metric, pairedSourceIntervalV1(cases.map(item => ({ caseId: item.caseId, sourceRefs: item.positiveSourceRefs,
        baseline: item.lexical.binaryMetricsAt10[metric], challenger: item.structural.binaryMetricsAt10[metric] })))]))]));
  return {
    schema: 'atlas.frozen-symbol-lexical-structural-eval.v1',
    releaseId: manifest.releaseId,
    releaseManifestSha256: detachedDigest,
    workspaceRevision: manifest.workspaceRevision,
    structuralCrosswalkSha256: manifest.structuralCrosswalk.reportSha256,
    candidateOrdinalCount: candidates.length,
    ordinalMapChecksum,
    csr: {
      shape: [candidates.length, vocabulary.length],
      nnz: csrRows.reduce((n, row) => n + row.indices.length, 0),
      vocabulary,
      vocabularyRevision,
      checksum: csrChecksum,
      rows: csrRows,
    },
    bm25Reference: {
      tokenizerRevision: bm25Corpus.tokenizerRevision,
      vocabularyRevision: bm25Corpus.vocabularyRevision,
      weightingRevision: bm25Corpus.weightingRevision,
      orderedRowChecksum: bm25Corpus.orderedRowChecksum,
      candidateOrdinalMapChecksum: bm25Corpus.candidateOrdinalMapChecksum,
      receiptSha256: bm25Corpus.receiptSha256,
      mapReduceParity: { verified: true, shardCount: shards.length, queryCount: queries.length,
        matrixSha256: reduced.sparseMatrix.matrixSha256, mapShardReceipts: reduced.mapShardReceipts },
      k1: bm25Corpus.k1,
      b: bm25Corpus.b,
      averageDocumentLength: bm25Corpus.averageDocumentLength,
    },
    chunkingAblations,
    lexicalOwnerBoundary: 'THIS_FROZEN_OKAPI_REFERENCE_IS_NOT_POSTGRES_FTS_PARADEDB_OR_PRODUCTION_GO_RETRIEVAL',
    metrics: {
      pairedIntervals, pairedIntervalsAt10, pairedSourceIntervalsAt10,
      intervalScope: 'FIXTURE_QUERY_RESAMPLING_NOT_REVIEWED_RELEVANCE',
      answerQueryCount: answerCases.length,
      exactSymbolStratumCount: exactSymbolCases.length,
      meanReciprocalRankAt5: {
        allAnswerQueries: { lexical: average(answerCases, (item) => item.lexical.reciprocalRank), structural: average(answerCases, (item) => item.structural.reciprocalRank) },
        exactSymbolQueries: { lexical: average(exactSymbolCases, (item) => item.lexical.reciprocalRank), structural: average(exactSymbolCases, (item) => item.structural.reciprocalRank) },
      },
      meanTop5OverlapJaccard: average(answerCases, (item) => item.overlapAt5.jaccard),
      binaryMetricsAtK: Object.fromEntries(['lexical', 'structural'].map(lane => [lane,
        Object.fromEntries(['precision', 'recall', 'averagePrecision', 'ndcg', 'reciprocalRank']
          .map(metric => [metric, average(answerCases, item => item[lane].binaryMetricsAtK?.[metric] ?? 0)]))])),
      noAnswerQueryCount: noAnswerCases.length,
      noAnswerStructuralHitCount: noAnswerCases.filter((item) => item.structural.topCandidateIds.length > 0).length,
      qrelsStatus: 'MANUAL_FIXTURE_EXPECTATIONS_NOT_REVIEWED_HUMAN_RELEVANCE',
    },
    queries: caseResults,
    authority: { canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false },
  };
}
