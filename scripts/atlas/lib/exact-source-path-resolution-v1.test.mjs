import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHash } from 'node:crypto';
import { resolveUniqueExactSourcePathV1 } from './exact-source-path-resolution-v1.mjs';

const digest = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

describe('resolveUniqueExactSourcePathV1', () => {
  it('selects the one duplicate path whose bytes match both authoritative digests', () => {
    const expected = Buffer.from('bound source bytes');
    const other = Buffer.from('different file with same basename');
    const candidates = [{ path: 'root/file.ts', bytes: other }, { path: 'frontend/file.ts', bytes: expected }];
    const result = resolveUniqueExactSourcePathV1(candidates, digest(expected), digest(expected));
    assert.equal(result.status, 'UNIQUE_EXACT_SOURCE');
    assert.equal(result.candidate.path, 'frontend/file.ts');
  });

  it('keeps duplicate candidates ambiguous when neither has exact source bytes', () => {
    const candidates = [{ bytes: Buffer.from('a') }, { bytes: Buffer.from('b') }];
    const result = resolveUniqueExactSourcePathV1(candidates, digest(Buffer.from('expected')), digest(Buffer.from('expected')));
    assert.deepEqual(result, { status: 'NO_EXACT_SOURCE', candidate: null, exactMatches: 0 });
  });

  it('keeps duplicate exact copies ambiguous instead of guessing a path', () => {
    const expected = Buffer.from('same bytes in two locations');
    const result = resolveUniqueExactSourcePathV1(
      [{ path: 'a/file.ts', bytes: expected }, { path: 'b/file.ts', bytes: expected }],
      digest(expected), digest(expected),
    );
    assert.deepEqual(result, { status: 'MULTIPLE_EXACT_SOURCES', candidate: null, exactMatches: 2 });
  });

  it('does not resolve when only one digest matches or an expected digest is invalid', () => {
    const expected = Buffer.from('source bytes');
    const result = resolveUniqueExactSourcePathV1(
      [{ path: 'file.ts', bytes: expected }], digest(expected), digest(Buffer.from('different binding')),
    );
    assert.equal(result.status, 'NO_EXACT_SOURCE');
    assert.equal(resolveUniqueExactSourcePathV1([{ bytes: expected }], 'bad', digest(expected)).status,
      'EXPECTED_DIGEST_INVALID');
  });
});
