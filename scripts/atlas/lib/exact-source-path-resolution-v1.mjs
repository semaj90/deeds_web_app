import { createHash } from 'node:crypto';

const digestHex = (bytes) => createHash('sha256').update(bytes).digest('hex');
const normalizeDigest = (value) => typeof value === 'string'
  ? value.replace(/^sha256:/i, '').toLowerCase()
  : '';

/**
 * Resolves duplicate local path candidates only when exactly one file matches
 * both canonical source and workspace-binding digests. A path or filename
 * match alone never establishes source identity.
 */
export function resolveUniqueExactSourcePathV1(candidates, sourceRevision, contentDigest) {
  if (!Array.isArray(candidates)) throw new TypeError('SOURCE_CANDIDATES_ARRAY_REQUIRED');
  const expectedSource = normalizeDigest(sourceRevision);
  const expectedBinding = normalizeDigest(contentDigest);
  if (!/^[a-f0-9]{64}$/.test(expectedSource) || !/^[a-f0-9]{64}$/.test(expectedBinding)) {
    return { status: 'EXPECTED_DIGEST_INVALID', candidate: null, exactMatches: 0 };
  }
  const exact = candidates.filter((candidate) => candidate?.bytes &&
    digestHex(candidate.bytes) === expectedSource && digestHex(candidate.bytes) === expectedBinding);
  if (exact.length === 1) return { status: 'UNIQUE_EXACT_SOURCE', candidate: exact[0], exactMatches: 1 };
  if (exact.length > 1) return { status: 'MULTIPLE_EXACT_SOURCES', candidate: null, exactMatches: exact.length };
  return { status: 'NO_EXACT_SOURCE', candidate: null, exactMatches: 0 };
}
