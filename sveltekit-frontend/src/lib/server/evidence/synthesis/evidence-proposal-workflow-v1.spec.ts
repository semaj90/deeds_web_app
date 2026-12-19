import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { proposeEvidenceWorkflowV1 } from './evidence-proposal-workflow-v1.js';
import { runEvidenceProposalDagV1 } from './evidence-proposal-dag-v1.js';
const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const evidenceId = '22222222-2222-4222-8222-222222222222';
function fixture() {
  const sourceBytes = Buffer.from('café on Monday');
  const revision = `sha256:${hash(sourceBytes)}`;
  const input = { evidenceId, workspaceRevision: `sha256:${'b'.repeat(64)}`, sourceRevision: revision,
    caseId: null, extractedText: sourceBytes.toString(), sourceBytes };
  const extract = vi.fn(async () => ({ facts: [{ schema: 'atlas.documentation-fact.v1', subject: 'café', predicate: 'states', object: 'Monday',
    statement: 'café on Monday', evidenceText: 'café', sourceUrl: `evidence://${evidenceId}`, sourceRevision: revision,
    startChar: 0, endChar: 4, startByte: 0, endByte: 5, alignmentStatus: 'MATCH_EXACT', productVersion: 'fixture',
    confidence: 0.9, extractionMethod: 'fixture', canonicalAuthority: false }], apiRules: [], provider: 'fixture',
    producerRevision: 'fixture:1', modelId: null, outputHash: 'a'.repeat(64) }));
  const summarize = vi.fn(async () => ({ status: 'NOT_REQUESTED', text: null, supportingClaimIds: [], provider: null, modelId: null, modelSelectionChecksum: null }));
  const searchOak = vi.fn(async () => { throw new Error('fixture unavailable'); });
  const readSource = vi.fn(async () => Buffer.from('café on Monday'));
  const readSpanSource = vi.fn(async () => Buffer.from('café on Monday'));
  return { input, providers: { extract, summarize, searchOak, readSource, readSpanSource } };
}
describe('proposal workflow', () => {
  it('propagates cancellation to an in-flight provider and skips independent reads', async () => {
    const { input, providers } = fixture();
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;
    providers.extract.mockImplementation(async (_request, options) => {
      observedSignal = options?.signal;
      await new Promise<void>((_resolve, reject) => {
        if (observedSignal?.aborted) reject(observedSignal.reason);
        else observedSignal?.addEventListener('abort', () => reject(observedSignal?.reason), { once: true });
      });
      throw new Error('unreachable');
    });
    const running = runEvidenceProposalDagV1(input, providers as never, 'fixture-inflight-cancel', controller.signal);
    await vi.waitFor(() => expect(observedSignal).toBeDefined());
    controller.abort();
    expect((await running).receipt.ok).toBe(false);
    expect(observedSignal?.aborted).toBe(true);
    expect(providers.readSource).not.toHaveBeenCalled();
    expect(providers.readSpanSource).not.toHaveBeenCalled();
  });
  it('runs the read-only DAG and blocks cancelled work', async () => {
    const { input, providers } = fixture();
    const result = await runEvidenceProposalDagV1(input, providers as never, 'fixture-run');
    expect(result.receipt.ok).toBe(true);
    expect(result.dispatchAuthorized).toBe(false);
    const controller = new AbortController();
    controller.abort();
    const calls = providers.extract.mock.calls.length;
    const cancelled = await runEvidenceProposalDagV1(input, providers as never, 'fixture-cancel', controller.signal);
    expect(cancelled.receipt.ok).toBe(false);
    expect(providers.extract.mock.calls.length).toBe(calls);
  });
  it('joins source-grounded claims, taxonomy and timeline to independent readback without dispatch', async () => {
    const { input, providers } = fixture();
    const result = await proposeEvidenceWorkflowV1(input, providers as never);
    expect(result).toMatchObject({ status: 'PROPOSAL_ONLY', dispatchAuthorized: false, writesPerformed: false,
      taskCompletionAuthorized: false, readback: { status: 'SOURCE_READBACK_VERIFIED', semanticTruthVerified: false },
      synthesis: { claims: [{ workspaceRevision: input.workspaceRevision }], timelineProposal: { status: 'PROPOSED' }, canonicalAuthority: false } });
  });
  it('blocks mismatched bytes before invoking extraction', async () => {
    const { input, providers } = fixture();
    expect(await proposeEvidenceWorkflowV1({ ...input, sourceBytes: Buffer.from('changed') }, providers as never)).toMatchObject({ status: 'BLOCKED', dispatchAuthorized: false });
    expect(providers.extract).not.toHaveBeenCalled();
  });
  it('blocks when the independent reader returns different bytes', async () => {
    const { input, providers } = fixture();
    providers.readSource.mockResolvedValue(Buffer.from('stale'));
    expect(await proposeEvidenceWorkflowV1(input, providers as never)).toMatchObject({ status: 'BLOCKED' });
  });
  it('blocks substituted extracted text from an independent reader', async () => {
    const { input, providers } = fixture();
    providers.readSpanSource.mockResolvedValue(Buffer.from('other'));
    expect(await proposeEvidenceWorkflowV1(input, providers as never)).toMatchObject({ status: 'BLOCKED', reason: 'INDEPENDENT_SPAN_SOURCE_MISMATCH' });
  });
});
