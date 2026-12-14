import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateFrozenSymbolLexicalStructuralV1 } from './frozen-symbol-lexical-structural-eval-v1.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsonl = (rows) => Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);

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
    const queryBytes = jsonl([query, reorderedQuery]);
    const candidateDigest = sha(candidateBytes);
    const queryDigest = sha(queryBytes);
    const manifest = {
      schema: 'atlas.frozen-evaluation-corpus-release.v1',
      releaseId: 'fixture-release',
      workspaceRevision,
      counts: { candidates: 1, queryCases: 2 },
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
    assert.equal(result.queries[0].structural.firstPositiveRank, 1);
    assert.equal(result.queries[0].structural.hits[0].sourceRef, candidate.sourceRef);
    assert.equal(result.queries[1].lexical.firstPositiveRank, 1);
    assert.equal(result.queries[1].structural.hits.length, 0, 'reordered identifier tokens must not count as an exact symbol hit');
    assert.equal(result.authority.trainingEligible, false);
    assert.equal(result.authority.writesPerformed, false);
    assert.equal(result.chunkingAblations.variants.length, 13);
    const astVariant = result.chunkingAblations.variants[0];
    assert.equal(astVariant.chunkCount, 1);
    assert.equal(astVariant.metrics.qrelsStatus, 'MANUAL_FIXTURE_EXPECTATIONS_NOT_REVIEWED_HUMAN_RELEVANCE');
    assert.equal(astVariant.chunkIdentityMap[0].parentCandidateId, candidate.candidateId);
    assert.deepEqual(astVariant.chunkIdentityMap[0].symbolVersionIds, ['fixture:symbol-version:resolve-task']);
    assert.equal(astVariant.chunkIdentityMap[0].byteStart, 7);
    assert.equal(astVariant.chunkIdentityMap[0].byteEnd, Buffer.byteLength(candidateText, 'utf8'));
    assert.equal(result.chunkingAblations.variants[1].windowSize, 128);
    assert.equal(result.chunkingAblations.variants[1].overlap, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
