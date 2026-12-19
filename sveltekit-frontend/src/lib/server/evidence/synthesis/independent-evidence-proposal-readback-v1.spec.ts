import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { groundEvidenceClaimV1 } from './evidence-claim-v1.js';
import { verifyEvidenceProposalReadbackV1 } from './independent-evidence-proposal-readback-v1.js';
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function fixture() {
  const sourceBytes = Buffer.from('évidence 🚀 verified');
  const digest = hash(sourceBytes);
  const expected = { sourceId: 'source:1', sourceRevision: `sha256:${digest}`, workspaceRevision: 'workspace:1', caseId: null, contentSha256: digest, spanContentSha256: digest };
  const proposal = { claimId: '123e4567-e89b-42d3-a456-426614174000', sourceId: expected.sourceId, sourceRevision: expected.sourceRevision,
    workspaceRevision: expected.workspaceRevision, caseId: null, sourceSha256: digest, who: '', relationPredicate: 'states', what: 'verified', why: '', how: '',
    assertion: 'verified', domainId: null, taxonomyId: null, observedAt: null, validAt: null,
    extraction: { provider: 'fixture', producerRevision: 'fixture:1', modelId: null, outputSha256: digest, method: 'fixture', confidence: 0.8, productVersion: '1' },
    supportingClaimIds: [], contradictingClaimIds: [], verificationStatus: 'PROPOSED',
    span: { startChar: 11, endChar: 19, exactText: 'verified', textSourceSha256: digest } };
  const claim = groundEvidenceClaimV1(proposal, sourceBytes, expected);
  return { claims: [claim], expected, sourceBytes, spanSourceBytes: sourceBytes };
}
describe('independent source readback', () => {
  it('checks UTF-8 byte offsets and leaves semantic truth unverified', () => {
    const input = fixture();
    expect(verifyEvidenceProposalReadbackV1(input)).toMatchObject({ status: 'SOURCE_READBACK_VERIFIED', semanticTruthVerified: false, writesPerformed: false });
  });
  it('rejects altered source, duplicate claims and substituted byte offsets', () => {
    const input = fixture();
    expect(verifyEvidenceProposalReadbackV1({ ...input, sourceBytes: Buffer.from('other') }).status).toBe('BLOCKED');
    expect(verifyEvidenceProposalReadbackV1({ ...input, claims: [...input.claims, ...input.claims] }).status).toBe('BLOCKED');
    const claim = input.claims[0];
    expect(verifyEvidenceProposalReadbackV1({ ...input, claims: [{ ...claim, span: { ...claim.span, startByte: 0 } }] })).toMatchObject({ status: 'BLOCKED', reason: 'SPAN_BYTE_OFFSET_MISMATCH' });
  });
});
