import { describe, expect, it } from 'vitest';
import { evaluateMemoryConflictProposalV1, type MemoryConflictEvidenceV1 } from './memory-gain-validator.js';

const evidence: MemoryConflictEvidenceV1 = {
  scopeId: 'workspace:one', topicId: 'topic:retrieval', sourceRef: 'src/search.ts',
  sourceRevision: 'revision:1', contentSha256: `sha256:${'a'.repeat(64)}`,
};
const input = {
  existing: evidence, candidate: { ...evidence, sourceRevision: 'revision:2', contentSha256: `sha256:${'b'.repeat(64)}` },
  currentScopeAuthorized: true, sourceEvidenceVerified: true, judgment: 'CONFLICT' as const,
};

describe('memory conflict proposal admission', () => {
  it('requires review for conflicts and never writes', () => {
    expect(evaluateMemoryConflictProposalV1(input)).toEqual({ status: 'REVIEW_REQUIRED', writesPerformed: false });
  });
  it('blocks cross-scope, unverified and revoked evidence', () => {
    for (const change of [{ candidate: { ...input.candidate, scopeId: 'workspace:other' } },
      { sourceEvidenceVerified: false }, { currentScopeAuthorized: false },
      { candidate: { ...input.candidate, contentSha256: 'invalid' } }]) {
      expect(evaluateMemoryConflictProposalV1({ ...input, ...change }).status).toBe('BLOCKED');
    }
  });
  it('keeps duplicate hints and distinct proposals separate', () => {
    expect(evaluateMemoryConflictProposalV1({ ...input, candidate: evidence }).status).toBe('DUPLICATE_HINT');
    expect(evaluateMemoryConflictProposalV1({ ...input, judgment: 'DISTINCT' }).status).toBe('DISTINCT_PROPOSAL');
    expect(evaluateMemoryConflictProposalV1({ ...input, judgment: 'EQUIVALENT' }).status).toBe('REVIEW_REQUIRED');
  });
});
