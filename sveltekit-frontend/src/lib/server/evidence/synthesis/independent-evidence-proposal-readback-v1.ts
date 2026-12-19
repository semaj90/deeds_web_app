import { createHash } from 'node:crypto';
import { EvidenceClaimV1Schema, groundEvidenceClaimV1, type EvidenceClaimSourceBindingV1 } from './evidence-claim-v1.js';
const isBytes = (value: unknown): value is Uint8Array => ArrayBuffer.isView(value) &&
  Object.prototype.toString.call(value) === '[object Uint8Array]';

/** Independently recheck source grounding. This does not verify the truth of a semantic assertion. */
export function verifyEvidenceProposalReadbackV1(input: {
  claims: readonly unknown[]; expected: EvidenceClaimSourceBindingV1;
  sourceBytes: Uint8Array; spanSourceBytes: Uint8Array;
}) {
  const blocked = (reason: string) => ({ status: 'BLOCKED' as const, reason, canonicalAuthority: false as const, writesPerformed: false as const });
  if (!Array.isArray(input.claims) || input.claims.length < 1 || input.claims.length > 16 ||
      !isBytes(input.sourceBytes) || !isBytes(input.spanSourceBytes) ||
      input.sourceBytes.byteLength > 8 * 1024 * 1024 || input.spanSourceBytes.byteLength > 2 * 1024 * 1024) return blocked('READBACK_INPUT_INVALID');
  try {
    const seen = new Set<string>();
    const verified = [];
    for (const raw of input.claims) {
      const claim = EvidenceClaimV1Schema.parse(raw);
      if (seen.has(claim.claimId)) return blocked('DUPLICATE_CLAIM');
      seen.add(claim.claimId);
      const { startByte, endByte, ...span } = claim.span;
      const grounded = groundEvidenceClaimV1({ ...claim, span, verificationStatus: 'PROPOSED' },
        input.sourceBytes, input.expected, input.spanSourceBytes);
      if (grounded.span.startByte !== startByte || grounded.span.endByte !== endByte) return blocked('SPAN_BYTE_OFFSET_MISMATCH');
      verified.push(grounded);
    }
    const checksum = createHash('sha256').update(JSON.stringify({ schema: 'atlas.evidence-source-readback.v1',
      binding: input.expected, claims: verified })).digest('hex');
    return { status: 'SOURCE_READBACK_VERIFIED' as const, checksum, claimIds: verified.map(c => c.claimId),
      semanticTruthVerified: false as const, canonicalAuthority: false as const, writesPerformed: false as const };
  } catch { return blocked('SOURCE_OR_CLAIM_READBACK_MISMATCH'); }
}
