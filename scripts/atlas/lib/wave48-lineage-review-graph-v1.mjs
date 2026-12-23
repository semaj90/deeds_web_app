import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const requireFrontend = createRequire(resolve('sveltekit-frontend/package.json'));
const { Annotation, StateGraph, MemorySaver, interrupt, Command, START, END } =
  await import(pathToFileURL(requireFrontend.resolve('@langchain/langgraph')).href);
const sha = b => createHash('sha256').update(b).digest('hex');

// The caller supplies a read-only verifier. This graph has no write or execution node.
export function buildLineageReviewGraphV1(verify) {
  const state = Annotation.Root({ request:Annotation(), digest:Annotation(), verification:Annotation(), decision:Annotation() });
  const graph = new StateGraph(state)
    .addNode('verify_source', async s => {
      const verification = await verify(s.request);
      if (!verification?.sourceVerified || !verification?.workspaceBindingChecksum ||
          !verification?.sourceRevision || !verification?.workspaceRevision) throw Error('LINEAGE_NOT_QUALIFIED');
      const digest = sha(JSON.stringify([s.request,verification]));
      return { verification, digest, decision:'PENDING_REVIEW' };
    })
    .addNode('review', s => {
      const response = interrupt({kind:'LINEAGE_PROPOSAL_REVIEW',digest:s.digest});
      return {decision:response?.approved === true && response.digest === s.digest ? 'REVIEWED_PROPOSAL' : 'REJECTED'};
    })
    .addEdge(START,'verify_source').addEdge('verify_source','review').addEdge('review',END)
    .compile({checkpointer:new MemorySaver()});
  return { graph, resume: decision => new Command({resume:decision}) };
}

// Orchestration only. Ports are supplied by the host, never by an agent request.
// The execution port must use the existing scoped promotion/transaction owner.
export function buildGovernedLineageWorkflowV1(ports) {
  const required = ['discover', 'verifySource', 'verifyStructure', 'classify', 'prepare',
    'independentValidate', 'resolveExecutionGrant', 'executeScoped', 'readback', 'reconcileProjection', 'replayRetrieval'];
  for (const name of required) if (typeof ports[name] !== 'function') throw Error('LINEAGE_PORT_REQUIRED:' + name);
  const state = Annotation.Root({ request:Annotation(), evidence:Annotation(), structure:Annotation(),
    classification:Annotation(), proposal:Annotation(), validation:Annotation(), digest:Annotation(),
    approval:Annotation(), execution:Annotation(), readback:Annotation(), projection:Annotation(),
    replay:Annotation(), status:Annotation() });
  const requireProof = (proof, code) => {
    if (proof?.verified !== true || !proof.receiptSha256 || !/^[a-f0-9]{64}$/.test(proof.receiptSha256))
      throw Error(code);
    return proof;
  };
  const graph = new StateGraph(state)
    .addNode('discover', async s => ({ evidence:await ports.discover(s.request), status:'DISCOVERED' }))
    .addNode('verify_source', async s => ({ evidence:requireProof(await ports.verifySource(s.request,s.evidence),'SOURCE_UNVERIFIED') }))
    .addNode('verify_structure', async s => ({ structure:requireProof(await ports.verifyStructure(s.request,s.evidence),'STRUCTURE_UNVERIFIED') }))
    .addNode('classify', async s => {
      const classification = await ports.classify(s.request,s.evidence,s.structure);
      if (!['REBIND_ELIGIBLE_READONLY','CANONICAL_REBUILD_REQUIRED'].includes(classification?.status)) throw Error('LINEAGE_REBIND_INELIGIBLE');
      return { classification };
    })
    .addNode('prepare_proposal', async s => {
      const proposal = await ports.prepare(s.request,s.evidence,s.structure,s.classification);
      if (!proposal || proposal.mode !== 'PROPOSAL_ONLY') throw Error('LINEAGE_PROPOSAL_REQUIRED');
      return { proposal, digest:sha(JSON.stringify([s.request,s.evidence,s.structure,s.classification,proposal])) };
    })
    .addNode('independent_validation', async s => {
      const validation = requireProof(await ports.independentValidate(s.proposal,s.digest),'PROPOSAL_UNVERIFIED');
      if (validation.proposalDigest !== s.digest) throw Error('VALIDATION_DIGEST_MISMATCH');
      return { validation, status:s.classification.status==='CANONICAL_REBUILD_REQUIRED' ? 'REBUILD_REVIEW_REQUIRED' : 'PENDING_APPROVAL' };
    })
    .addNode('request_approval', async s => {
      const decision = interrupt({ kind:'LINEAGE_EXECUTION_APPROVAL', digest:s.digest });
      if (decision?.approved !== true || decision.digest !== s.digest) return { status:'REJECTED' };
      // A resume payload is a reference only. The host resolves the current grant independently.
      const grant = await ports.resolveExecutionGrant(decision.grantRef,s.digest,s.proposal);
      if (!grant || grant.proposalDigest !== s.digest || grant.authorized !== true || !grant.grantId)
        return { status:'REJECTED' };
      return { approval:{ grantId:grant.grantId, proposalDigest:s.digest }, status:'GRANTED' };
    })
    .addNode('scoped_transaction', async s => {
      // Re-resolve immediately before dispatch to catch expiry or revocation.
      const grant = await ports.resolveExecutionGrant(s.approval.grantId,s.digest,s.proposal);
      if (!grant?.authorized || grant.proposalDigest !== s.digest || grant.grantId !== s.approval.grantId)
        throw Error('EXECUTION_GRANT_STALE');
      return { execution:requireProof(await ports.executeScoped(s.proposal,grant),'TRANSACTION_UNVERIFIED') };
    })
    .addNode('verify_readback', async s => ({ readback:requireProof(await ports.readback(s.proposal,s.execution),'READBACK_UNVERIFIED') }))
    .addNode('projection_reconciliation', async s => ({ projection:requireProof(await ports.reconcileProjection(s.proposal,s.readback),'PROJECTION_UNVERIFIED') }))
    .addNode('retrieval_replay', async s => ({ replay:requireProof(await ports.replayRetrieval(s.proposal,s.projection),'REPLAY_UNVERIFIED'), status:'REPLAY_VERIFIED' }))
    .addEdge(START,'discover').addEdge('discover','verify_source').addEdge('verify_source','verify_structure')
    .addEdge('verify_structure','classify').addEdge('classify','prepare_proposal')
    .addEdge('prepare_proposal','independent_validation')
    .addConditionalEdges('independent_validation',s => s.status === 'REBUILD_REVIEW_REQUIRED' ? 'stop' : 'review', {stop:END,review:'request_approval'})
    .addConditionalEdges('request_approval',s => s.status === 'GRANTED' ? 'execute' : 'stop', {execute:'scoped_transaction',stop:END})
    .addEdge('scoped_transaction','verify_readback').addEdge('verify_readback','projection_reconciliation')
    .addEdge('projection_reconciliation','retrieval_replay').addEdge('retrieval_replay',END)
    .compile({checkpointer:new MemorySaver()});
  return { graph, resume: decision => new Command({resume:decision}) };
}
