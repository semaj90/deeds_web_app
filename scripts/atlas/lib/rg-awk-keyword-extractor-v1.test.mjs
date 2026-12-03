import assert from 'node:assert/strict';
import test from 'node:test';
import { extractAwkStyleKeywordsFromRgLinesV1 } from './rg-awk-keyword-extractor-v1.mjs';

test('extracts ranked keywords, V1 symbols, OBO IDs, and normalized file hits from rg lines', () => {
  const lines = [
    'sveltekit-frontend\\src\\lib\\server\\atlas\\retrieval\\agentic-patch-recommendation-pipeline-v1.ts:42:export async function runAgenticPatchRecommendationPipelineV1() { // ATLAS:0001 kmeans retrieval }',
    'sveltekit-frontend/src/lib/server/atlas/agentic/kmeans-batch-cohort-planner-v1.ts:15:planKmeansConflictFreeCohortsV1 uses ATLAS:0007 kmeans',
    '.okf/dspy-workboard-subprompt.okf.json:8:"keywords": ["kmeans", "retrieval", "workspaceRevision"]',
    'not-a-valid-rg-line',
  ];

  const out = extractAwkStyleKeywordsFromRgLinesV1(lines);
  assert.equal(out.schema, 'atlas.rg-awk-keywords.v1');
  assert.equal(out.canonicalAuthority, false);
  assert.equal(out.writesPerformed, false);
  assert.equal(out.filesMatched.length, 3);
  assert.ok(out.symbols.includes('runAgenticPatchRecommendationPipelineV1'));
  assert.ok(out.symbols.includes('planKmeansConflictFreeCohortsV1'));
  assert.deepEqual(out.oboConceptIds, ['ATLAS:0001', 'ATLAS:0007']);
  assert.equal(out.keywords[0], 'kmeans');
  assert.ok(!out.keywords.includes('export'));
});

test('handles empty rg output cleanly', () => {
  const out = extractAwkStyleKeywordsFromRgLinesV1([]);
  assert.deepEqual(out.filesMatched, []);
  assert.deepEqual(out.keywords, []);
  assert.deepEqual(out.symbols, []);
  assert.deepEqual(out.oboConceptIds, []);
});
