import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateFrozenSymbolLexicalStructuralV1, rankedBinaryMetricsV1, pairedRankingIntervalV1, pairedSourceIntervalV1 } from './frozen-symbol-lexical-structural-eval-v1.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsonl = (rows) => Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);

test('source bootstrap groups shared and transitively linked positive files', () => {
  const rows = [
    { caseId: 'a', sourceRefs: ['a'], baseline: 0, challenger: 1 },
    { caseId: 'b', sourceRefs: ['a', 'b'], baseline: 0, challenger: 1 },
    { caseId: 'c', sourceRefs: ['b'], baseline: 1, challenger: 0 },
    { caseId: 'd', sourceRefs: ['d'], baseline: 1, challenger: 0 },
  ];
  const result = pairedSourceIntervalV1(rows);
  assert.equal(result.sourceGroupCount, 2);
  assert.equal(result.meanDelta, 0);
  assert.deepEqual(result, pairedSourceIntervalV1(rows));
  assert.equal(pairedSourceIntervalV1(rows.slice(0, 3)).interval95, null);
  assert.throws(() => pairedSourceIntervalV1([{ ...rows[0], sourceRefs: [] }]), /PAIR_INVALID/);
  assert.throws(() => pairedSourceIntervalV1([rows[0], rows[0]]), /PAIR_INVALID/);
});

test('paired bootstrap is deterministic and rejects invalid or duplicate queries', () => {
  const pairs = [{ caseId: 'a', baseline: 0, challenger: 1 }, { caseId: 'b', baseline: 0.5, challenger: 1 }];
  const result = pairedRankingIntervalV1(pairs);
  assert.deepEqual(result, pairedRankingIntervalV1(pairs));
  assert.equal(result.meanDelta, 0.75);
  assert.ok(result.lower <= result.meanDelta && result.upper >= result.meanDelta);
  assert.equal(pairedRankingIntervalV1([]), null);
  assert.throws(() => pairedRankingIntervalV1([pairs[0], pairs[0]]), /PAIR_INVALID/);
  assert.throws(() => pairedRankingIntervalV1([{ ...pairs[0], challenger: NaN }]), /PAIR_INVALID/);
});

test('binary ranking metrics account for missing positives and no-answer cases', () => {
  const rows = ['x', 'a', 'b'].map(candidateId => ({ candidateId }));
  const m = rankedBinaryMetricsV1(rows, new Set(['a', 'b', 'c']), 2);
  assert.equal(m.precision, 0.5);
  assert.equal(m.recall, 1 / 3);
  assert.equal(m.reciprocalRank, 0.5);
  assert.equal(m.averagePrecision, 0.25);
  assert.ok(m.ndcg > 0 && m.ndcg < 1);
  assert.equal(rankedBinaryMetricsV1(rows, new Set(), 2), null);
  assert.throws(() => rankedBinaryMetricsV1([rows[0], rows[0]], new Set(['x']), 2));
});

test('frozen lexical/structural evaluation binds sparse rows to a checksummed ordinal map', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-frozen-lexical-'));
  try {
    const workspaceRevision = `sha256:${'a'.repeat(64)}`;
    const candidateText = 'export function resolveTask() { return retryTask(); }';
    const sourceHash = sha(Buffer.from(candidateText, 'utf8'));
    const candidate = {
      schema: 'atlas.frozen-symbol-domain-candidate.v1',
      candidateId: 'fixture:candidate:000000',
      candidateOrdinal: 0,
      sourceRef: 'fixture://repo/src/retry.ts',
      sourceRevision: `sha256:${sourceHash}`,
      workspaceRevision,
      contentUtf8: candidateText,
      trainingEligible: false,
      structuralCrosswalk: {
        scanCompleteness: 'COMPLETE',
        syntaxStatus: 'CLEAN',
        parser: {
          engine: 'tree-sitter',
          engineVersion: 'fixture',
          parserObservation: { source_sha256: sourceHash },
        },
        matches: [{
          symbolVersionId: 'fixture:symbol-version:resolve-task',
          qualifiedName: 'repo::resolveTask',
          evidenceSpan: { start: 16, end: 27 },
          containingNodes: [{
            startByte: 7,
            endByte: Buffer.byteLength(candidateText, 'utf8'),
            byteLength: Buffer.byteLength(candidateText, 'utf8') - 7,
            kind: 'function',
            nodeType: 'function_declaration',
          }],
        }],
      },
    };
    const query = {
      caseId: 'fixture:query:resolve-task',
      query: 'resolveTask',
      positiveCandidateIds: [candidate.candidateId],
      hardNegativeCandidateIds: [],
      expectedOutcome: 'ANSWER_FOUND',
      relevanceLabelStatus: 'NOT_A_REVIEWED_GOLDEN_LABEL',
      labelBasis: 'MANUAL_FIXTURE_EXPECTATION',
    };
    const reorderedQuery = {
      ...query,
      caseId: 'fixture:query:resolve-task-reordered',
      query: 'task resolve',
    };
    const candidateBytes = jsonl([candidate]);
    const negativeQuery = {
      ...query, caseId: 'fixture:query:abstain', expectedOutcome: 'NO_ANSWER',
      positiveCandidateIds: [], hardNegativeCandidateIds: [candidate.candidateId],
    };
    const queryBytes = jsonl([query, reorderedQuery, negativeQuery]);
    const candidateDigest = sha(candidateBytes);
    const queryDigest = sha(queryBytes);
    const manifest = {
      schema: 'atlas.frozen-evaluation-corpus-release.v1',
      releaseId: 'fixture-release',
      workspaceRevision,
      counts: { candidates: 1, queryCases: 3 },
      authority: { canonicalAuthority: false, productionAdmission: false, qloraExportEligible: false },
      structuralCrosswalk: { reportSha256: 'c'.repeat(64) },
      artifacts: {
        'candidates.jsonl': { sha256: candidateDigest, bytes: candidateBytes.length },
        'queries.jsonl': { sha256: queryDigest, bytes: queryBytes.length },
      },
    };
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
    await writeFile(path.join(root, 'candidates.jsonl'), candidateBytes);
    await writeFile(path.join(root, 'queries.jsonl'), queryBytes);
    await writeFile(path.join(root, 'manifest.json'), manifestBytes);
    await writeFile(path.join(root, 'manifest.sha256'), `${sha(manifestBytes)}  manifest.json\n`);

    const result = await evaluateFrozenSymbolLexicalStructuralV1(root);
    assert.equal(result.candidateOrdinalCount, 1);
    assert.deepEqual(result.csr.shape, [1, 8]);
    assert.equal(result.queries[0].lexical.firstPositiveRank, 1);
    assert.equal(result.queries[0].lexical.scoredTop[0].candidateId, candidate.candidateId);
    assert.ok(result.queries[0].lexical.scoredTop[0].score > 0);
    assert.equal(result.queries[0].structural.firstPositiveRank, 1);
    for (const lane of ['lexical', 'structural']) {
      assert.deepEqual(result.queries[0][lane].rankedCandidateIdsAt10, [candidate.candidateId]);
      assert.equal(result.queries[0][lane].nominationCount, 1);
    }
    assert.deepEqual(result.queries[1].structural.rankedCandidateIdsAt10, []);
    assert.equal(result.queries[0].hardNegativeCount, 0);
    assert.equal(result.queries[0].structural.hits[0].sourceRef, candidate.sourceRef);
    assert.equal(result.queries[1].lexical.firstPositiveRank, 1);
    assert.equal(result.queries[1].structural.hits.length, 0, 'reordered identifier tokens must not count as an exact symbol hit');
    assert.deepEqual(result.queries[2].hardNegativeScoredHitsAtK.lexical, [candidate.candidateId]);
    assert.deepEqual(result.queries[2].hardNegativeScoredHitsAtK.structural, [candidate.candidateId]);
    assert.equal(result.authority.trainingEligible, false);
    assert.equal(result.authority.writesPerformed, false);
    assert.equal(result.chunkingAblations.variants.length, 15);
    const astVariant = result.chunkingAblations.variants[0];
    assert.equal(astVariant.chunkCount, 1);
    assert.equal(astVariant.metrics.qrelsStatus, 'MANUAL_FIXTURE_EXPECTATIONS_NOT_REVIEWED_HUMAN_RELEVANCE');
    assert.equal(astVariant.chunkIdentityMap[0].parentCandidateId, candidate.candidateId);
    assert.deepEqual(astVariant.chunkIdentityMap[0].symbolVersionIds, ['fixture:symbol-version:resolve-task']);
    assert.equal(astVariant.chunkIdentityMap[0].byteStart, 7);
    assert.equal(astVariant.chunkIdentityMap[0].byteEnd, Buffer.byteLength(candidateText, 'utf8'));
    assert.equal(astVariant.sourceCoverage.length, 1);
    assert.ok(astVariant.sourceCoverage[0].coveredNonWhitespaceBytes > 0);
    assert.ok(astVariant.sourceCoverage[0].coveredNonWhitespaceBytes < astVariant.sourceCoverage[0].totalNonWhitespaceBytes);
    assert.ok(astVariant.sourceCoverage[0].uncoveredRanges.length > 0);
    const residual = result.chunkingAblations.variants[1];
    assert.ok(residual.residualChunkCount > 0);
    assert.equal(residual.sourceCoverage[0].coveredNonWhitespaceBytes, residual.sourceCoverage[0].totalNonWhitespaceBytes);
    assert.equal(residual.residualAuthority, 'SOURCE_TEXT_ONLY_NO_SYMBOL_ASSERTION');
    assert.equal(residual.metrics.abstentionThresholdSelected, false);
    assert.ok(residual.metrics.abstentionCurve.length > 0);
    assert.ok(residual.metrics.abstentionCurve.every((point) => point.falseAnswer + point.abstainedNoAnswer === residual.metrics.noAnswerQueryCount));
    assert.equal(result.chunkingAblations.variants[2].variant, 'tree_sitter_enclosing_symbol_node');
    const window = result.chunkingAblations.variants[3];
    assert.equal(window.windowSize, 128);
    assert.equal(window.overlap, 0);
    assert.equal(window.truncationCount, null);
    assert.equal(window.modelTokenBudgetStatus, 'UNMEASURED_REQUIRES_PINNED_TOKENIZER');
    const invalidQueryBytes = jsonl([{ ...query, hardNegativeCandidateIds: [candidate.candidateId] }, reorderedQuery]);
    const invalidManifest = { ...manifest, counts: { ...manifest.counts, queryCases: 2 }, artifacts: { ...manifest.artifacts,
      'queries.jsonl': { sha256: sha(invalidQueryBytes), bytes: invalidQueryBytes.length } } };
    const invalidManifestBytes = Buffer.from(`${JSON.stringify(invalidManifest)}\n`);
    await writeFile(path.join(root, 'queries.jsonl'), invalidQueryBytes);
    await writeFile(path.join(root, 'manifest.json'), invalidManifestBytes);
    await writeFile(path.join(root, 'manifest.sha256'), `${sha(invalidManifestBytes)}  manifest.json\n`);
    await assert.rejects(evaluateFrozenSymbolLexicalStructuralV1(root), /HARD_NEGATIVE_INVALID/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
