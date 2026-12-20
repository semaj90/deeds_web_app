import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateFrozenEg2WindowVariantV1 } from './frozen-eg2-window-validation-v1.mjs';

const sha = s => createHash('sha256').update(s).digest('hex');
const parent = { candidateId: 'p', candidateOrdinal: 0, sourceRef: 'a.ts', sourceRevision: 'r',
  workspaceRevision: 'w', contentUtf8: 'aé🙂' };
function chunk(id, start, end) {
  const text = Buffer.from(parent.contentUtf8).subarray(start, end).toString();
  return { candidateId: id, parentCandidateId: 'p', parentOrdinal: 0, sourceRef: 'a.ts', sourceRevision: 'r',
    workspaceRevision: 'w', byteStart: start, byteEnd: end, text, contentSha256: sha(text),
    windowSize: 128, overlap: 32, inputTokens: 10, inputSha256: sha(`title: a.ts | text: ${text}`) };
}
const variant = () => ({ variant: 'test', windowTokenBasis: 'EG2_RECIPE_TOKENS_INCLUDING_SPECIAL',
  chunks: [chunk('a', 0, 3), chunk('b', 3, 7)] });
test('accepts complete UTF-8 coverage and bound recipe', () => {
  assert.equal(validateFrozenEg2WindowVariantV1(variant(), [parent]).length, 2);
});
test('rejects missing coverage, stale identity, altered recipe and invalid byte boundaries', () => {
  for (const mutate of [v => v.chunks.pop(), v => v.chunks[0].sourceRevision = 'old',
    v => v.chunks[0].inputSha256 = 'bad', v => v.chunks[0].inputTokens = 129,
    v => v.chunks[0].byteEnd = 2, v => v.chunks[1].candidateId = 'a']) {
    const v = variant(); mutate(v);
    assert.throws(() => validateFrozenEg2WindowVariantV1(v, [parent]));
  }
});
