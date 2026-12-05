import test from 'node:test';
import assert from 'node:assert/strict';
import { rankFeatureLabelCandidatesV1, readFeatureLabelRegistryV1 } from './pass2-feature-label-candidates-v1.mjs';

test('feature label suggestions require exact alias tokens and remain deterministic', () => {
  const entries = [
    { key: 'retrieval', aliases: ['search', 'semantic'] },
    { key: 'agent', aliases: ['workflow', 'orchestration'] },
  ];
  const result = rankFeatureLabelCandidatesV1({
    entries,
    symbolName: 'runRecommendationWorkflow',
    relatedOkfTopicIds: ['agentic-query-to-prefill-workflow'],
  });
  assert.deepEqual(result.map((row) => row.featureLabelKey), ['agent']);
  assert.equal(result[0].scoreSemantics, 'EXACT_ALIAS_TOKEN_MATCH_COUNT_NOT_CONFIDENCE');
  assert.equal(result[0].matchedAliases[0].sourceField, 'symbol_name');
});

test('unknown terms do not manufacture a feature label candidate', () => {
  const result = rankFeatureLabelCandidatesV1({
    entries: [{ key: 'graph', aliases: ['topology'] }],
    symbolName: 'unrelatedUtility',
    relatedOkfTopicIds: ['unmapped-topic'],
  });
  assert.deepEqual(result, []);
});

test('existing shared feature label registry is validated and nonempty', () => {
  const registry = readFeatureLabelRegistryV1('sveltekit-frontend/src/lib/server/labels/feature-label-registry.shared.json');
  assert.equal(registry.entries.length, 12);
  assert.ok(registry.entries.some((entry) => entry.key === 'retrieval'));
});
