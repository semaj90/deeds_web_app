import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1, tokenizeCodeAwareBm25V1 } from '../sparse/lib/bm25-corpus-reference-v1.mjs';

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

function evaluateChunkingVariant(variant, chunks, queries, candidates, metadata = {}) {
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
    })));
    const positives = new Set(query.positiveCandidateIds);
    return {
      caseId: query.caseId,
      expectedOutcome: query.expectedOutcome,
      reciprocalRankAt5: reciprocalRank(rankedRows.slice(0, 5), positives),
      topCandidateIds: rankedRows.slice(0, 5).map((row) => row.candidateId),
      noAnswerTopScore: query.expectedOutcome === 'NO_ANSWER' ? rankedRows[0]?.score ?? 0 : null,
    };
  });
  const answerQueries = queryResults.filter((row) => row.expectedOutcome === 'ANSWER_FOUND');
  const noAnswerQueries = queryResults.filter((row) => row.expectedOutcome === 'NO_ANSWER');
  return {
    variant,
    status: 'FIXTURE_DIAGNOSTIC',
    chunkCount: chunks.length,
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
    truncationCount: 0,
    metrics: {
      meanReciprocalRankAt5: answerQueries.length
        ? answerQueries.reduce((sum, row) => sum + row.reciprocalRankAt5, 0) / answerQueries.length
        : null,
      answerQueryCount: answerQueries.length,
      noAnswerQueryCount: noAnswerQueries.length,
      noAnswerTopHitCount: noAnswerQueries.filter((row) => row.noAnswerTopScore > 0).length,
      qrelsStatus: 'MANUAL_FIXTURE_EXPECTATIONS_NOT_REVIEWED_HUMAN_RELEVANCE',
    },
    queries: queryResults,
    ...metadata,
  };
}

function evaluateChunkingAblations(candidates, queries) {
  const ast = deriveAstBoundaryChunks(candidates);
  const variants = [evaluateChunkingVariant('tree_sitter_smallest_symbol_containing_node', ast.chunks, queries, candidates, {
    parserExcludedCandidates: ast.excluded,
  })];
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

  const bm25Corpus = buildBm25CorpusReferenceV1(candidates.map((candidate) => {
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
  }));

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
    const lexical = ranked(scoreBm25QueryV1(bm25Corpus, query.query).scores.map((row) => ({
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
    const union = new Set([...lexicalTop, ...structuralTop].map((row) => row.candidateId));
    const intersection = new Set(lexicalTop.map((row) => row.candidateId).filter((id) => structuralTop.some((row) => row.candidateId === id)));
    return {
      caseId: query.caseId,
      expectedOutcome: query.expectedOutcome,
      labelStatus: query.relevanceLabelStatus,
      labelBasis: query.labelBasis,
      positiveCount: positives.size,
      lexical: {
        algorithm: 'BM25_OKAPI_REFERENCE_K1_1.2_B_0.75_FIXTURE_ONLY',
        topCandidateIds: lexicalTop.map((row) => row.candidateId),
        firstPositiveRank: lexical.findIndex((row) => positives.has(row.candidateId)) < 0 ? null : lexical.findIndex((row) => positives.has(row.candidateId)) + 1,
        reciprocalRank: reciprocalRank(lexical, positives),
      },
      structural: {
        algorithm: 'EXACT_SYMBOL_NAME_TOKEN_MATCH_FIXTURE_ONLY',
        topCandidateIds: structuralTop.map((row) => row.candidateId),
        firstPositiveRank: structural.findIndex((row) => positives.has(row.candidateId)) < 0 ? null : structural.findIndex((row) => positives.has(row.candidateId)) + 1,
        reciprocalRank: reciprocalRank(structural, positives),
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
      k1: bm25Corpus.k1,
      b: bm25Corpus.b,
      averageDocumentLength: bm25Corpus.averageDocumentLength,
    },
    chunkingAblations,
    lexicalOwnerBoundary: 'THIS_FROZEN_OKAPI_REFERENCE_IS_NOT_POSTGRES_FTS_PARADEDB_OR_PRODUCTION_GO_RETRIEVAL',
    metrics: {
      answerQueryCount: answerCases.length,
      exactSymbolStratumCount: exactSymbolCases.length,
      meanReciprocalRankAt5: {
        allAnswerQueries: { lexical: average(answerCases, (item) => item.lexical.reciprocalRank), structural: average(answerCases, (item) => item.structural.reciprocalRank) },
        exactSymbolQueries: { lexical: average(exactSymbolCases, (item) => item.lexical.reciprocalRank), structural: average(exactSymbolCases, (item) => item.structural.reciprocalRank) },
      },
      meanTop5OverlapJaccard: average(answerCases, (item) => item.overlapAt5.jaccard),
      noAnswerQueryCount: noAnswerCases.length,
      noAnswerStructuralHitCount: noAnswerCases.filter((item) => item.structural.topCandidateIds.length > 0).length,
      qrelsStatus: 'MANUAL_FIXTURE_EXPECTATIONS_NOT_REVIEWED_HUMAN_RELEVANCE',
    },
    queries: caseResults,
    authority: { canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false },
  };
}
