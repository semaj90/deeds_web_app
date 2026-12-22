import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildContextManifestV2 } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { buildPromptPlanV1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/prompt-plan-v1.js';
import { parseDspyRepairOutputV1 } from '../../sveltekit-frontend/src/lib/server/atlas/evals/dspy-repair-output-v1.js';
import { readSerializedChatTokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/serialized-chat-token-readback-v1.js';

// Diagnostic proposal only. No workspace admission, execution or store writes.
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const revision = (s: string | Buffer) => 'sha256:' + sha(s);
const read = (p: string) => readFileSync(p);
const boardBytes = read('.tmp/review/wave35-current-program-v2.json');
const board = JSON.parse(boardBytes.toString());
const task = board.tasks.find((t: any) => t.change === 'parent-atlas-eg2-mrl-symbol-reranker-pipeline'
  && t.taskIdentity?.logicalTaskKey === 'parent-atlas-eg2-mrl-symbol-reranker-pipeline:FC-07');
if (!task || task.state !== 'OPEN') throw Error('TASK_NOT_OPEN');
const taskFile = read(task.source);
if (revision(taskFile) !== board.source.sourceFileHashes[task.source]) throw Error('TASK_SOURCE_DRIFT');
const files = [
  { path: task.source, start: task.line - 1, end: task.line + 3 },
  { path: 'sveltekit-frontend/src/lib/server/retrieval/candidate-scorer.ts', start: 148, end: 166 },
  { path: 'sveltekit-frontend/src/lib/server/retrieval/canonical-rerank-executor.ts', start: 668, end: 685 },
  { path: 'sveltekit-frontend/src/lib/server/retrieval/candidate-scorer.spec.ts', start: 65, end: 83 },
  { path: 'sveltekit-frontend/src/lib/server/retrieval/canonical-rerank-executor.test.ts', start: 28, end: 61 },
];
const evidence = files.map(({ path, start, end }) => {
  const bytes = read(path), lines = bytes.toString('utf8').split(/\r?\n/);
  const excerpt = lines.slice(start, end).join('\n');
  if (!excerpt.trim()) throw Error('EMPTY_EVIDENCE');
  const sourceRevision = revision(bytes);
  return { path, sourceRevision, startLine: start + 1, endLine: end, excerpt,
    ref: 'evidence:' + sha(JSON.stringify([path, sourceRevision, start, end, sha(excerpt)])) };
});
const receiptPaths = ['.tmp/atlas/wave35-lexical-score-repair-v1/receipt.json',
  '.tmp/review/wave35-bm25-self-retrieval-v1.json', '.tmp/review/wave35-go-authenticated-probe-v3.json'];
for (const path of receiptPaths) {
  const bytes = read(path), data = JSON.parse(bytes.toString());
  const summary = path.includes('lexical-score-repair')
    ? { proven: data.proven, baselineReconstructed: data.baselineReconstructed,
        taskClosed: data.taskClosed, results: { before: data.results.before.exitCode, after: data.results.after.exitCode } }
    : path.includes('self-retrieval')
      ? { scope: data.scope, metrics: data.metrics, trainingEligible: data.trainingEligible }
      : { scope: 'SCOPED_DIAGNOSTIC', results: data.go ?? data.results ?? data };
  const excerpt = JSON.stringify(summary), sourceRevision = revision(bytes);
  evidence.push({ path, sourceRevision, startLine: 1, endLine: 1, excerpt,
    ref: 'evidence:' + sha(JSON.stringify([path, sourceRevision, sha(excerpt)])) });
}
const snapshotId = sha(JSON.stringify(evidence.map(e => [e.path, e.sourceRevision, e.ref])));
const manifest = buildContextManifestV2({ schema: 'atlas.context-manifest.v1', requestId: 'wave35-fc07-diagnostic',
  snapshotId, graphRevision: null, query: task.text, candidateBucket: 8, candidateCount: evidence.length,
  tokenBudget: 4096, selectedNodeKeys: evidence.map(e => e.path), evidenceRefs: evidence.map(e => e.ref),
  producerRevision: 'wave35-fc07-diagnostic-v1' }, {
  selectedOrdinalSetChecksum: sha(JSON.stringify(evidence.map(e => e.ref))), ordinalMapChecksum: snapshotId,
  retrievalPolicyRevision: 'diagnostic-source-readback-v1', acePlaybookRevision: 'wave35-fc07-diagnostic-v1',
  evidenceRevisions: { sourceRevision: null, representationRevision: null, featureRevision: null,
    ontologyRevision: null, modelRevision: 'ornith-1.5-9b', promptTemplateRevision: 'wave35-fc07-v1' },
  sourceRevisionBindings: evidence.map(e => ({ sourceRef: e.path, sourceRevision: e.sourceRevision }))
    .sort((a,b) => a.sourceRef.localeCompare(b.sourceRef)),
  sourceRevisionBindingsChecksum: (await import('../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js'))
    .canonicalSha256V1({ schema: 'atlas.context-manifest-source-revision-bindings.v1', bindings:
      evidence.map(e => ({ sourceRef: e.path, sourceRevision: e.sourceRevision })).sort((a,b) => a.sourceRef.localeCompare(b.sourceRef)) }),
});
const content = JSON.stringify({ instruction: 'Return a concrete repair proposal as JSON. Explain the BM25 versus FTS provenance issue in diagnosis, name the specific guard in patchPlan, and name the regression checks and live ParadeDB verification in validationPlan. Only cite supplied evidence refs and source targets. Do not claim deployment or task completion. Each text field must be a substantive sentence.',
  task: task.taskIdentity.logicalTaskKey, manifestChecksum: 'sha256:' + manifest.identityChecksum, evidence });
const endpoint = 'http://127.0.0.1:8090';
const props = await (await fetch(endpoint + '/props', { signal: AbortSignal.timeout(5000) })).json() as any;
const slots = await (await fetch(endpoint + '/slots', { signal: AbortSignal.timeout(5000) })).json() as any[];
if (props.model_alias !== 'ornith-1.5-9b' || !props.build_info || !slots.length || slots.some(s => s.is_processing !== false)) throw Error('MODEL_OR_SLOT_UNQUALIFIED');
const measured = await readSerializedChatTokensV1({ endpoint, modelId: props.model_alias,
  messages: [{ role: 'user', content }], timeoutMs: 10000 });
if (measured.tokens > 4096) throw Error('ACE_TOKEN_BUDGET_EXCEEDED');
const plan = buildPromptPlanV1({ requestId: manifest.v1.requestId, contextManifestChecksum: manifest.identityChecksum,
  tokenizerRevision: 'runtime-props:' + sha(JSON.stringify([props.model_path, props.build_info, props.model_alias])),
  promptTemplateRevision: 'wave35-fc07-v1', instructionRevision: 'wave35-fc07-v1',
  segments: [{ ordinal: 0, kind: 'EVIDENCE', packetKey: null, evidenceRefs: evidence.map(e => e.ref),
    contentChecksum: sha(content), tokenCount: measured.tokens }], maxInputTokens: 4096 });
const schema = { type: 'object', additionalProperties: false,
  required: ['schema','contextManifestChecksum','diagnosis','targetCandidates','patchPlan','validationPlan','evidenceRefs'],
  properties: { schema: { const: 'atlas.dspy-repair-output.v1' }, contextManifestChecksum: { const: 'sha256:' + manifest.identityChecksum },
    diagnosis: { type: 'string', minLength: 20 }, patchPlan: { type: 'string', minLength: 20 }, validationPlan: { type: 'string', minLength: 20 },
    targetCandidates: { type: 'array', minItems: 1, maxItems: 2, items: { enum: files.slice(1).map(e => e.path) } },
    evidenceRefs: { type: 'array', minItems: 1, maxItems: 2, items: { enum: evidence.map(e => e.ref) } } } };
const response = await fetch(endpoint + '/v1/chat/completions', { method: 'POST', redirect: 'error',
  headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(90000),
  body: JSON.stringify({ model: props.model_alias, messages: [{ role: 'user', content }], max_tokens: 1200,
    temperature: 0, stream: false, chat_template_kwargs: { enable_thinking: false },
    response_format: { type: 'json_schema', json_schema: { name: 'atlas_repair_proposal', strict: true, schema } } }) });
if (!response.ok) throw Error('MODEL_HTTP_' + response.status);
const completion = await response.json() as any;
const choice = completion.choices?.[0];
if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') {
  writeFileSync('.tmp/review/wave35-fc07-ace-attempt-v3.json', JSON.stringify({
    status: 'INCOMPLETE_MODEL_RESPONSE', finishReason: choice?.finish_reason ?? null,
    usage: completion.usage ?? null, manifestChecksum: manifest.identityChecksum,
    promptSha256: sha(content), tokens: measured.tokens, model: props.model_alias,
    executionAuthorized: false, productionAdmission: false,
  }, null, 2) + '\n', { flag: 'wx' });
  throw Error('INCOMPLETE_MODEL_RESPONSE:' + choice?.finish_reason);
}
const proposal = parseDspyRepairOutputV1(choice.message.content, manifest);
for (const e of evidence) if (revision(read(e.path)) !== e.sourceRevision) throw Error('EVIDENCE_SOURCE_DRIFT');
const receipt = { schema: 'atlas.wave35.fc07-ace-proposal.v1', taskId: task.taskIdentity.logicalTaskKey,
  taskRevision: task.taskIdentity.taskRevision, taskSource: task.source, boardSha256: sha(boardBytes),
  manifestChecksum: manifest.identityChecksum, promptPlanChecksum: plan.checksumSha256,
  model: props.model_alias, build: props.build_info, tokens: measured, usage: completion.usage ?? null,
  finishReason: choice.finish_reason, evidence: evidence.map(({ excerpt: _text, ...e }) => e), proposal,
  sourceReadbackVerified: true, independentSemanticReview: false, workspaceAdmission: false,
  executionAuthorized: false, canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/wave35-fc07-ace-proposal-v3.json', JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ tokens: measured.tokens, finishReason: choice.finish_reason, evidenceCount: evidence.length }));
