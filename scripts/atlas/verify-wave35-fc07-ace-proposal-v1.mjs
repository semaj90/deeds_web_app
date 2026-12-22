import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildContextManifestV2 } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';
import { parseDspyRepairOutputV1 } from '../../sveltekit-frontend/src/lib/server/atlas/evals/dspy-repair-output-v1.js';

const sha = x => createHash('sha256').update(x).digest('hex');
const read = p => readFileSync(p);
const path = '.tmp/review/wave35-fc07-ace-proposal-v3.json';
const bytes = read(path), receipt = JSON.parse(bytes);
const boardBytes = read('.tmp/review/wave35-current-program-v2.json');
if (sha(boardBytes) !== receipt.boardSha256) throw Error('BOARD_DRIFT');
const board = JSON.parse(boardBytes);
const task = board.tasks.find(t => t.taskIdentity?.logicalTaskKey === receipt.taskId && t.change === 'parent-atlas-eg2-mrl-symbol-reranker-pipeline');
if (!task || task.state !== 'OPEN' || task.taskIdentity.taskRevision !== receipt.taskRevision) throw Error('TASK_DRIFT');
const refs = new Set();
for (const e of receipt.evidence) {
  const source = read(e.path);
  if ('sha256:' + sha(source) !== e.sourceRevision) throw Error('SOURCE_DRIFT:' + e.path);
  if (refs.has(e.ref)) throw Error('DUPLICATE_EVIDENCE');
  refs.add(e.ref);
  if (!e.path.startsWith('.tmp/')) {
    const excerpt = source.toString('utf8').split(/\r?\n/).slice(e.startLine - 1, e.endLine).join('\n');
    const expected = 'evidence:' + sha(JSON.stringify([e.path, e.sourceRevision, e.startLine - 1, e.endLine, sha(excerpt)]));
    if (expected !== e.ref) throw Error('SPAN_BINDING_MISMATCH:' + e.path);
  }
}
if (receipt.proposal.contextManifestChecksum !== 'sha256:' + receipt.manifestChecksum
  || receipt.proposal.evidenceRefs.some(ref => !refs.has(ref))
  || receipt.proposal.targetCandidates.some(p => !receipt.evidence.some(e => e.path === p))) throw Error('PROPOSAL_BINDING_MISMATCH');
const snapshotId = sha(JSON.stringify(receipt.evidence.map(e => [e.path, e.sourceRevision, e.ref])));
const bindings = receipt.evidence.map(e => ({ sourceRef: e.path, sourceRevision: e.sourceRevision }))
  .sort((a,b) => a.sourceRef.localeCompare(b.sourceRef));
const manifest = buildContextManifestV2({ schema: 'atlas.context-manifest.v1', requestId: 'wave35-fc07-diagnostic',
  snapshotId, graphRevision: null, query: task.text, candidateBucket: 8, candidateCount: receipt.evidence.length,
  tokenBudget: 4096, selectedNodeKeys: receipt.evidence.map(e => e.path), evidenceRefs: receipt.evidence.map(e => e.ref),
  producerRevision: 'wave35-fc07-diagnostic-v1' }, {
  selectedOrdinalSetChecksum: sha(JSON.stringify(receipt.evidence.map(e => e.ref))), ordinalMapChecksum: snapshotId,
  retrievalPolicyRevision: 'diagnostic-source-readback-v1', acePlaybookRevision: 'wave35-fc07-diagnostic-v1',
  evidenceRevisions: { sourceRevision: null, representationRevision: null, featureRevision: null,
    ontologyRevision: null, modelRevision: 'ornith-1.5-9b', promptTemplateRevision: 'wave35-fc07-v1' },
  sourceRevisionBindings: bindings, sourceRevisionBindingsChecksum: canonicalSha256V1({
    schema: 'atlas.context-manifest-source-revision-bindings.v1', bindings }) });
if (manifest.identityChecksum !== receipt.manifestChecksum) throw Error('MANIFEST_RECONSTRUCTION_MISMATCH');
parseDspyRepairOutputV1(receipt.proposal, manifest);
const scorer = read('sveltekit-frontend/src/lib/server/retrieval/candidate-scorer.ts').toString();
const executor = read('sveltekit-frontend/src/lib/server/retrieval/canonical-rerank-executor.ts').toString();
if (!scorer.includes('bm25Score:              candidate.bm25Score,') ||
  !executor.includes("bm25Score: envelope.retrieval_source === 'postgres_bm25' ? envelope.lexical?.score : undefined")) {
  throw Error('EXPECTED_GUARDS_MISSING');
}
const result = { schema: 'atlas.wave35.fc07-proposal-verification.v1', proposalSha256: sha(bytes),
  sourceFilesRechecked: receipt.evidence.length, evidenceRefsBound: true, manifestReconstructed: true,
  disposition: 'REVIEW_REQUIRED_ALREADY_IMPLEMENTED', reason: 'The proposed guard exists in the inspected source. The model also asserted an unsupported dense score for FTS; deployed BM25 and semantic parity remain open.',
  tests: 'Run focused scorer and executor suites independently', taskClosed: false,
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/wave35-fc07-ace-verification-v1.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
