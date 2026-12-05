import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  exactTaxonomyMatchesV1,
  exactTopicMatchesV1,
  readCodeRecommendationV1,
  taskTerms,
} from './task-okf-recommendations-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('OKF topic matching is exact phrase matching and stays advisory', () => {
  const entries = [
    { id: 'deep-agents', terms: ['Deep Agents', 'deepagents'], evidence_status: 'vendor_docs_only', source_refs: ['src/agents.ts'] },
    { id: 'graph', terms: ['graph retrieval'], source_refs: [] },
  ];
  const matches = exactTopicMatchesV1('Use deepagents for bounded retrieval.', entries);
  assert.deepEqual(matches.map((row) => row.topicId), ['deep-agents']);
  assert.equal(matches[0].evidenceStatus, 'vendor_docs_only');
});

test('taxonomy matching accepts only a literal canonical group ID', () => {
  const groups = [
    { group_id: 'retrieval', label: 'Information Retrieval', parent_group_id: null, taxonomy_level: 0 },
    { group_id: 'database.postgresql', label: 'PostgreSQL', parent_group_id: 'database', taxonomy_level: 1 },
  ];
  assert.deepEqual(exactTaxonomyMatchesV1('domain retrieval and PostgreSQL', groups).map((row) => row.groupId), ['retrieval']);
  assert.deepEqual(exactTaxonomyMatchesV1('database.postgresql', groups).map((row) => row.groupId), ['database.postgresql']);
});

test('module search terms exclude connective and generic words', () => {
  assert.deepEqual(taskTerms('and the task must run without source files'), []);
  assert.deepEqual(taskTerms('KMeans vector revision'), ['kmeans', 'vector', 'revision']);
});

test('module recommendations carry byte-verified source and line spans', async () => {
  const file = 'scripts/atlas/task-okf-recommendations-v1.mjs';
  const result = await readCodeRecommendationV1(ROOT, file, ['exactTopicMatchesV1'], ['deep-agents']);
  assert.ok(result);
  const hit = result.hits.find((row) => row.symbolRef?.name === 'exactTopicMatchesV1');
  assert.ok(hit);
  assert.equal(hit.localByteReadback, 'CURRENT_FILE_BYTES_HASHED_NOT_ADMITTED_SOURCE_REVISION');
  assert.match(hit.fileSha256, /^sha256:[a-f0-9]{64}$/);
  assert.match(hit.lineSha256, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(hit.relatedOkfTopicIds, ['deep-agents']);
  assert.equal(hit.symbolRef.symbol_id, null, 'local parser symbols are not canonical registry identities');
  assert.equal(hit.symbolRef.symbol_name, 'exactTopicMatchesV1');
  assert.equal(hit.symbolRef.node_kind, 'FunctionDeclaration');
  assert.equal(hit.symbolRef.is_exported, true);
  const bytes = await import('node:fs/promises').then(({ readFile }) => readFile(path.join(ROOT, file)));
  const declaration = bytes.subarray(hit.symbolRef.byte_start, hit.symbolRef.byte_end).toString('utf8');
  assert.match(declaration, /function exactTopicMatchesV1/);
  assert.equal(hit.canonicalSymbolVersionId, null);
});

test('module recommendations reject paths outside the repository', async () => {
  assert.equal(await readCodeRecommendationV1(ROOT, '../outside.ts', ['test'], []), null);
});

test('module recommendations resolve enclosing TS/JS declaration symbols and keep top-level comments null', async () => {
  const file = 'scripts/atlas/task-okf-recommendations-v1.mjs';
  const bodyResult = await readCodeRecommendationV1(ROOT, file, ['buildJsTsDeclarationResolverV1'], []);
  assert.ok(bodyResult);
  const bodyHit = bodyResult.hits.find((row) => row.lineNumber > 100);
  assert.ok(bodyHit);
  assert.equal(bodyHit.symbolRef?.name, 'buildJsTsDeclarationResolverV1');
  assert.equal(bodyHit.resolutionProvenance, 'parser_ast');
  assert.equal(bodyHit.canonicalSymbolVersionId, null, 'parser-local fingerprints must not masquerade as registered symbol versions');
  assert.equal(bodyHit.symbolRef.symbol_id, null);
  assert.ok(bodyHit.symbolRef.byte_end > bodyHit.symbolRef.byte_start);
  assert.equal(bodyHit.recommendationKind, 'DECLARATION_CANDIDATE');

  const topCommentFile = 'scripts/atlas/agentic-recommendation-workflow.mjs';
  const commentResult = await readCodeRecommendationV1(ROOT, topCommentFile, ['source-ref'], []);
  assert.ok(commentResult);
  const commentHit = commentResult.hits.find((row) => row.lineNumber === 23);
  assert.ok(commentHit);
  assert.equal(commentHit.symbolRef, null);
  assert.equal(commentHit.resolutionProvenance, 'unresolved');
  assert.equal(commentHit.canonicalSymbolVersionId, null);
  assert.equal(commentHit.matchKind, 'documentation');
  assert.equal(commentHit.recommendationKind, 'MODULE_CANDIDATE');
});

test('module recommendations resolve enclosing Python class/method symbols', async () => {
  const file = 'python/atlas_graph_runtime/real_graph_sage_fusion_v3.py';
  const result = await readCodeRecommendationV1(ROOT, file, ['forward'], []);
  assert.ok(result);
  const declHit = result.hits.find((row) => row.symbolRef && row.symbolRef.name.includes('.'));
  assert.ok(declHit);
  assert.equal(declHit.resolutionProvenance, 'heuristic_scope');
  assert.equal(declHit.canonicalSymbolVersionId, null);
  assert.equal(declHit.recommendationKind, 'DECLARATION_CANDIDATE');
});
