import { createHash } from 'node:crypto';
import { MAX_EXTRACTED_TEXT_CHARS, synthesizeEvidenceClaimsV1 } from './evidence-synthesis-v1.js';
import { verifyEvidenceProposalReadbackV1 } from './independent-evidence-proposal-readback-v1.js';

/** Bounded proposal workflow. The host supplies approved read-only extraction and synthesis dependencies. */
export async function proposeEvidenceWorkflowV1(input: {
  evidenceId: string; workspaceRevision: string; sourceRevision: string; caseId: string | null;
  extractedText: string; sourceBytes: Uint8Array;
}, providers: {
  extract: Parameters<typeof synthesizeEvidenceClaimsV1>[2];
  summarize: Parameters<typeof synthesizeEvidenceClaimsV1>[3];
  searchOak: Parameters<typeof synthesizeEvidenceClaimsV1>[4];
  readSource: (identity: { evidenceId: string; workspaceRevision: string; sourceRevision: string }, signal?: AbortSignal) => Promise<Uint8Array>;
  readSpanSource: (identity: { evidenceId: string; workspaceRevision: string; sourceRevision: string }, signal?: AbortSignal) => Promise<Uint8Array>;
}, signal?: AbortSignal) {
  const blocked = (reason: string) => ({ status: 'BLOCKED' as const, reason, canonicalAuthority: false as const,
    dispatchAuthorized: false as const, writesPerformed: false as const, taskCompletionAuthorized: false as const });
  if (signal?.aborted) return blocked('WORKFLOW_CANCELLED');
  if (!input.workspaceRevision || !providers || ![providers.extract, providers.summarize, providers.searchOak, providers.readSource, providers.readSpanSource].every(p => typeof p === 'function')) return blocked('QUALIFIED_READ_PROVIDERS_REQUIRED');
  if (!ArrayBuffer.isView(input.sourceBytes) || Object.prototype.toString.call(input.sourceBytes) !== '[object Uint8Array]' || input.sourceBytes.byteLength > 8 * 1024 * 1024) return blocked('SOURCE_BYTES_INVALID');
  let synthesis: Awaited<ReturnType<typeof synthesizeEvidenceClaimsV1>>;
  try { synthesis = await synthesizeEvidenceClaimsV1({ evidenceId: input.evidenceId, workspaceRevision: input.workspaceRevision,
    sourceRevision: input.sourceRevision, caseId: input.caseId, extractedText: input.extractedText, enabled: true },
    input.sourceBytes, providers.extract, providers.summarize, providers.searchOak, signal); }
  catch { return blocked('SYNTHESIS_PROVIDER_FAILED'); }
  if (signal?.aborted) return blocked('WORKFLOW_CANCELLED');
  if (!['SOURCE_GROUNDED', 'PARTIAL'].includes(synthesis.status) || !synthesis.textSourceSha256 || synthesis.claims.length === 0) return blocked('SYNTHESIS_UNQUALIFIED');
  const claimIds = new Set(synthesis.claims.map(c => c.claimId));
  if (synthesis.summary.supportingClaimIds.some(id => !claimIds.has(id)) ||
      synthesis.taxonomyProposal.mappings.some(m => !claimIds.has(m.claimId) || m.sourceRevision !== input.sourceRevision) ||
      synthesis.timelineProposal.events.some(e => !claimIds.has(e.claimId) || e.sourceRevision !== input.sourceRevision)) return blocked('PROPOSAL_REFERENCE_MISMATCH');
  // Recompute the bounded extracted-text representation used by the synthesis owner.
  const spanBytes = Buffer.from(input.extractedText.slice(0, MAX_EXTRACTED_TEXT_CHARS), 'utf8');
  const digest = createHash('sha256').update(spanBytes).digest('hex');
  if (digest !== synthesis.textSourceSha256) return blocked('SPAN_SOURCE_RECIPE_MISMATCH');
  let reopened: Uint8Array;
  let reopenedSpan: Uint8Array;
  const identity = { evidenceId: input.evidenceId, workspaceRevision: input.workspaceRevision, sourceRevision: input.sourceRevision };
  try {
    reopened = await providers.readSource(identity, signal);
    if (signal?.aborted) return blocked('WORKFLOW_CANCELLED');
    reopenedSpan = await providers.readSpanSource(identity, signal);
  }
  catch { return blocked('INDEPENDENT_SOURCE_READ_FAILED'); }
  if (signal?.aborted) return blocked('WORKFLOW_CANCELLED');
  if (!ArrayBuffer.isView(reopenedSpan) || reopenedSpan.byteLength !== spanBytes.byteLength ||
      createHash('sha256').update(reopenedSpan).digest('hex') !== digest) return blocked('INDEPENDENT_SPAN_SOURCE_MISMATCH');
  const readback = verifyEvidenceProposalReadbackV1({ claims: synthesis.claims, sourceBytes: reopened,
    spanSourceBytes: reopenedSpan, expected: { sourceId: input.evidenceId, sourceRevision: input.sourceRevision,
      workspaceRevision: input.workspaceRevision, caseId: input.caseId,
      contentSha256: createHash('sha256').update(input.sourceBytes).digest('hex'), spanContentSha256: digest } });
  if (readback.status !== 'SOURCE_READBACK_VERIFIED') return blocked(readback.reason);
  return { status: 'PROPOSAL_ONLY' as const, synthesis, readback, extractionProvenanceVerified: false as const,
    canonicalAuthority: false as const,
    dispatchAuthorized: false as const, writesPerformed: false as const, taskCompletionAuthorized: false as const };
}
