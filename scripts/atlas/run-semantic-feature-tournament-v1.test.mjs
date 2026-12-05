import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBm25IndexV1, scoreFeatureLanesV1 } from './run-semantic-feature-tournament-v1.mts';
import { extractMarkdownStructureV1 } from './run-markdown-knowledge-fabric-v1.mts';

test('scoreFeatureLanesV1 infers multi-label retrieval/symbol/database candidates while keeping featureLabelProposal null', () => {
  const md = [
    '# TurboVec RF6 Ordinal & HNSW Spec',
    'Implement revision-bound candidate ordinals, reject stale HNSW representations, and validate PostgreSQL pgvector indexing.',
    '```ts',
    'export function validateRevisionFenceV1(): boolean { return true; }',
    '```',
  ].join('\n');
  const parsed = extractMarkdownStructureV1('openspec/changes/demo/design.md', Buffer.from(md, 'utf8'), []);
  const sharedRegistry = [
    { key: 'retrieval', aliases: ['hnsw', 'turbovec', 'retrieval', 'search'], description: 'Search and ranking' },
    { key: 'database', aliases: ['postgres', 'pgvector', 'sql'], description: 'Database' },
    { key: 'symbol', aliases: ['symbol', 'function', 'ast'], description: 'Symbols' },
  ];
  const defs = [{ name: 'turbovec-hnsw', description: 'TurboVec HNSW retrieval and ordinal map' }];
  const bm25 = buildBm25IndexV1(defs.map((d) => ({ id: d.name, text: `${d.name} ${d.description}` })));
  const res = scoreFeatureLanesV1({
    relPath: 'openspec/changes/demo/design.md',
    text: md,
    parsed,
    sharedRegistry,
    keywordEntries: [],
    bm25Search: bm25,
    featureDefsByName: new Map(defs.map((d) => [d.name, d])),
  });
  assert.equal(res.f0Status, 'UNRESOLVED');
  assert.equal(res.featureLabelProposal, null);
  const keys = res.candidates.map((c) => c.key);
  assert.ok(keys.includes('retrieval'));
  assert.ok(keys.includes('database'));
  assert.ok(keys.includes('symbol'));
});
