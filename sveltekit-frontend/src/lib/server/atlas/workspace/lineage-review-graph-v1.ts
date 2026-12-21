import { Annotation, Command, END, interrupt, MemorySaver, START, StateGraph } from '@langchain/langgraph';
import { createHash } from 'node:crypto';

export interface LineageReviewEvidenceV1 {
  chunkId: string;
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  representationRevision: string;
  bindingChecksum: string;
  sourceBytesVerified: boolean;
  exactSpanVerified: boolean;
  workspaceBindingVerified: boolean;
  packetMembershipVerified: boolean;
}

const State = Annotation.Root({
  evidence: Annotation<LineageReviewEvidenceV1>(),
  classification: Annotation<'EXACT_SOURCE_BOUND' | 'REVIEW_REQUIRED'>(),
  proposalDigest: Annotation<string>(),
  review: Annotation<'PENDING' | 'APPROVED_FOR_REVIEW' | 'REJECTED'>()
});

// The caller supplies read-only observations from the existing lineage verifier.
// A resumed review records a decision only. It never grants a database write.
export function createLineageReviewGraphV1() {
  const graph = new StateGraph(State)
    .addNode('classify', (s) => {
      const e = s.evidence;
      const digest = (v: string) => /^sha256:[a-f0-9]{64}$/.test(v);
      const valid = Boolean(e.chunkId && e.packetKey && e.sourceRef && e.representationRevision &&
        digest(e.sourceRevision) && digest(e.workspaceRevision) && digest(e.bindingChecksum) &&
        e.sourceBytesVerified && e.exactSpanVerified && e.workspaceBindingVerified && e.packetMembershipVerified);
      const identity = [e.chunkId, e.packetKey, e.sourceRef, e.sourceRevision, e.workspaceRevision,
        e.representationRevision, e.bindingChecksum, e.sourceBytesVerified, e.exactSpanVerified,
        e.workspaceBindingVerified, e.packetMembershipVerified];
      return { classification: valid ? 'EXACT_SOURCE_BOUND' as const : 'REVIEW_REQUIRED' as const,
        proposalDigest: 'sha256:' + createHash('sha256').update(JSON.stringify(identity)).digest('hex'),
        review: 'PENDING' as const };
    })
    .addNode('await_review', (s) => {
      const decision = interrupt({ kind: 'LINEAGE_PROPOSAL_REVIEW', proposalDigest: s.proposalDigest });
      const approved = typeof decision === 'object' && decision !== null &&
        'proposalDigest' in decision && decision.proposalDigest === s.proposalDigest &&
        'approved' in decision && decision.approved === true;
      return { review: approved ? 'APPROVED_FOR_REVIEW' as const : 'REJECTED' as const };
    })
    .addEdge(START, 'classify')
    .addConditionalEdges('classify', (s) => s.classification === 'EXACT_SOURCE_BOUND' ? 'await_review' : END)
    .addEdge('await_review', END);
  return graph.compile({ checkpointer: new MemorySaver() });
}

export { Command as LineageReviewCommandV1 };
