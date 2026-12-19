import { executeContextToolDagV1, type ContextToolDagV1 } from '../../atlas/workflow/context-tool-dag-contracts.js';
import { proposeEvidenceWorkflowV1 } from './evidence-proposal-workflow-v1.js';

/** Read-only orchestration for the existing proposal owner. No dispatch or promotion handlers are installed. */
export async function runEvidenceProposalDagV1(
  input: Parameters<typeof proposeEvidenceWorkflowV1>[0],
  providers: Parameters<typeof proposeEvidenceWorkflowV1>[1],
  requestId: string,
  signal?: AbortSignal,
) {
  const node = (nodeId: string, kind: ContextToolDagV1['nodes'][number]['kind'], dependsOn: string[]) => ({
    nodeId, kind, dependsOn, canonicalIds: [input.evidenceId], toolName: null, readOnly: true,
    requiresExactPromotion: false, requiresValidation: false, maxAttempts: 1,
  });
  const dag: ContextToolDagV1 = { schema: 'atlas.context-tool-dag.v1', workflowId: 'evidence-proposal-readback',
    workflowRevision: 1, requestId, workspaceRevision: input.workspaceRevision, graphRevision: null,
    canonicalWritesAllowed: false, producerRevision: 'atlas.evidence-proposal-dag.v1', nodes: [
      node('SYNTHESIS_TAXONOMY_TIMELINE', 'RETRIEVAL', []),
      node('SOURCE_READBACK_GATE', 'VALIDATE', ['SYNTHESIS_TAXONOMY_TIMELINE']),
      node('PROPOSAL_RESULT', 'MATERIALIZE', ['SOURCE_READBACK_GATE']),
    ] };
  const receipt = await executeContextToolDagV1(dag, {
    SYNTHESIS_TAXONOMY_TIMELINE: async ({ signal: nodeSignal }) => {
      nodeSignal.throwIfAborted();
      const result = await proposeEvidenceWorkflowV1(input, providers, nodeSignal);
      nodeSignal.throwIfAborted();
      if (result.status !== 'PROPOSAL_ONLY') throw new Error(result.reason);
      return result;
    },
    SOURCE_READBACK_GATE: async ({ inputs }) => {
      const proposal = inputs.SYNTHESIS_TAXONOMY_TIMELINE as Awaited<ReturnType<typeof proposeEvidenceWorkflowV1>>;
      if (proposal.status !== 'PROPOSAL_ONLY' || proposal.readback.status !== 'SOURCE_READBACK_VERIFIED' ||
          proposal.writesPerformed || proposal.dispatchAuthorized || proposal.taskCompletionAuthorized) throw new Error('READBACK_GATE_BLOCKED');
      return proposal;
    },
    PROPOSAL_RESULT: async ({ inputs }) => inputs.SOURCE_READBACK_GATE,
  }, { signal, maxConcurrency: 1, retryBudget: 0, nodeTimeoutMs: 60_000 });
  return { receipt, dispatchAuthorized: false as const, writesPerformed: false as const, taskCompletionAuthorized: false as const };
}
