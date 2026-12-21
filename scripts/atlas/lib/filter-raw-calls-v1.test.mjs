import assert from 'node:assert/strict';
import test from 'node:test';
import { filterAstGraphCallsV1, isRawCallNoiseV1 } from './filter-raw-calls-v1.mjs';

test('filters builtins, stdlib chains, and Svelte runes while keeping domain calls', () => {
  for (const noise of ['String', 'Number', 'fetch', 'console.log', 'arr.map', '$state', 'a', 'errorBuffer.shift', 'JSON.parse']) {
    assert.equal(isRawCallNoiseV1(noise), true, `expected noise: ${noise}`);
  }
  for (const keep of ['executeSearchRuntimeTopKV1', 'verify_utf8_span', 'client.query', 'resolveVerifiedEg2QueryV1']) {
    assert.equal(isRawCallNoiseV1(keep), false, `expected kept: ${keep}`);
  }
});

test('filterAstGraphCallsV1 keeps only non-noise CALLS edges and marks PROPOSAL_ONLY', () => {
  const result = filterAstGraphCallsV1({
    edges: [
      { type: 'CALLS', targetNode: 'String' },
      { type: 'CALLS', targetNode: 'fetch' },
      { type: 'CALLS', targetNode: 'resolveVerifiedEg2QueryV1' },
      { type: 'IMPORTS', targetNode: 'zod' },
    ],
  });
  assert.equal(result.schema, 'atlas.filtered-ast-calls-proposal.v1');
  assert.equal(result.rawCallsCount, 3);
  assert.equal(result.filteredNoiseCount, 2);
  assert.equal(result.keptCallsCount, 1);
  assert.equal(result.canonicalAuthority, false);
  assert.equal(result.writesPerformed, false);
});
