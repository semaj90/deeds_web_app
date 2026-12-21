// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createLineageReviewGraphV1, LineageReviewCommandV1, type LineageReviewEvidenceV1 } from './lineage-review-graph-v1.js';

const evidence: LineageReviewEvidenceV1 = {
  chunkId: 'chunk', packetKey: 'packet', sourceRef: 'src/example.ts',
  sourceRevision: 'sha256:' + 'a'.repeat(64), workspaceRevision: 'sha256:' + 'b'.repeat(64),
  representationRevision: '1', bindingChecksum: 'sha256:' + 'c'.repeat(64),
  sourceBytesVerified: true, exactSpanVerified: true, workspaceBindingVerified: true, packetMembershipVerified: true
};

describe('lineage review graph', () => {
  it('pauses and resumes with the exact proposal digest', async () => {
    const graph = createLineageReviewGraphV1();
    const config = { configurable: { thread_id: 'review-1' } };
    const result = await graph.invoke({ evidence }, config);
    expect(result.review).toBe('PENDING');
    expect((await graph.getState(config)).next).toContain('await_review');
    const resumed = await graph.invoke(new LineageReviewCommandV1({ resume: { approved: true, proposalDigest: result.proposalDigest } }), config);
    expect(resumed.review).toBe('APPROVED_FOR_REVIEW');
  });
  it('rejects a mismatched review digest', async () => {
    const graph = createLineageReviewGraphV1();
    const config = { configurable: { thread_id: 'review-2' } };
    await graph.invoke({ evidence }, config);
    const result = await graph.invoke(new LineageReviewCommandV1({ resume: { approved: true, proposalDigest: 'wrong' } }), config);
    expect(result.review).toBe('REJECTED');
  });
  it.each(['sourceBytesVerified', 'exactSpanVerified', 'workspaceBindingVerified', 'packetMembershipVerified'] as const)
    ('refuses missing %s', async (field) => {
      const graph = createLineageReviewGraphV1();
      const result = await graph.invoke({ evidence: { ...evidence, [field]: false } }, { configurable: { thread_id: field } });
      expect(result.classification).toBe('REVIEW_REQUIRED');
    });
});
