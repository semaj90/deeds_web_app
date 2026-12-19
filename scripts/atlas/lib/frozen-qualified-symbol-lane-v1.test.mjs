import test from 'node:test';
import assert from 'node:assert/strict';
import { matchFrozenQualifiedSymbolV1 } from './frozen-qualified-symbol-lane-v1.mjs';

test('qualified symbol matching preserves repository, path and symbol identity', () => {
  const candidates = ['repo-a', 'repo-b'].map(repo => ({ candidateId: repo,
    repositoryId: `fixture-repository:${repo}`, relativePath: 'src/retry.ts',
    structuralCrosswalk: { matches: [{ qualifiedName: 'resolveTask', symbolVersionId: `symbol:${repo}` }] } }));
  assert.deepEqual(matchFrozenQualifiedSymbolV1('repo-b src/retry.ts resolveTask', candidates),
    [{ candidateId: 'repo-b', score: 1, symbolVersionIds: ['symbol:repo-b'] }]);
  assert.deepEqual(matchFrozenQualifiedSymbolV1('src/retry.ts resolveTask', candidates), []);
  assert.deepEqual(matchFrozenQualifiedSymbolV1('repo-b src/other.ts resolveTask', candidates), []);
  assert.deepEqual(matchFrozenQualifiedSymbolV1('repo-b src/retry.ts other', candidates), []);
});
