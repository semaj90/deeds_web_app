import { createHash } from 'node:crypto';
import { z } from 'zod';
import { EvidenceClaimV1Schema, type EvidenceClaimV1 } from './evidence-claim-v1.js';

/**
 * A person's recorded judgement that two source-grounded claims contradict each other.
 * Never inferred from claim text. Each side is bound to the claim ID, the exact source revision and the
 * exact quoted span, so a link stops applying as soon as either claim changes.
 * This contract does not authenticate the reviewer or say where links are stored; the caller owns both.
 */
const endpointSchema = z.object({
  claimId: z.string().uuid(),
  sourceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  exactTextSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export const ReviewedContradictionLinkV1Schema = z.object({
  schema: z.literal('atlas.reviewed-contradiction-link.v1'),
  left: endpointSchema,
  right: endpointSchema,
  reviewedByUserId: z.number().int().positive(),
  reviewedAt: z.string().datetime(),
  rationale: z.string().trim().min(1).max(1_000),
  canonicalAuthority: z.literal(false),
}).strict().superRefine((link, context) => {
  if (link.left.claimId === link.right.claimId) {
    context.addIssue({ code: 'custom', path: ['right', 'claimId'], message: 'CONTRADICTION_LINK_SELF_REFERENCE' });
  }
});

export type ReviewedContradictionLinkV1 = z.infer<typeof ReviewedContradictionLinkV1Schema>;

export function contradictionEndpointV1(claim: EvidenceClaimV1): ReviewedContradictionLinkV1['left'] {
  return {
    claimId: claim.claimId,
    sourceRevision: claim.sourceRevision,
    exactTextSha256: createHash('sha256').update(claim.span.exactText, 'utf8').digest('hex'),
  };
}

/** Marks both sides of every matching link CONFLICTED. Links that no longer match are counted, never dropped silently. */
export function applyReviewedContradictionLinksV1(
  claims: readonly EvidenceClaimV1[],
  links: readonly ReviewedContradictionLinkV1[],
): { claims: EvidenceClaimV1[]; unresolvedLinkCount: number } {
  const byId = new Map(claims.map((claim) => [claim.claimId, claim]));
  const matches = (end: ReviewedContradictionLinkV1['left']) => {
    const claim = byId.get(end.claimId);
    if (!claim) return false;
    const current = contradictionEndpointV1(claim);
    return current.sourceRevision === end.sourceRevision && current.exactTextSha256 === end.exactTextSha256;
  };
  const conflicts = new Map<string, Set<string>>();
  const connect = (from: string, to: string) => conflicts.set(from, (conflicts.get(from) ?? new Set()).add(to));
  let unresolvedLinkCount = 0;
  for (const { left, right } of links) {
    if (!matches(left) || !matches(right)) {
      unresolvedLinkCount += 1;
      continue;
    }
    connect(left.claimId, right.claimId);
    connect(right.claimId, left.claimId);
  }
  return {
    claims: claims.map((claim) => {
      const linked = conflicts.get(claim.claimId);
      if (!linked) return claim;
      return EvidenceClaimV1Schema.parse({
        ...claim,
        contradictingClaimIds: [...new Set([...claim.contradictingClaimIds, ...linked])].sort(),
        verificationStatus: 'CONFLICTED',
      });
    }),
    unresolvedLinkCount,
  };
}
