import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { classifyCanonicalEg2TargetV1, classifyEg2RowProvenanceV1, verifyCurrentEg2SourceSpanV1 } from './eg2-rtx-evidence-inventory-readonly-v1.mjs';

const requireFrontend = createRequire(path.resolve('sveltekit-frontend/package.json'));
requireFrontend('tsx/cjs/api').register();
const { canonicalSha256V1 } = requireFrontend(path.resolve('sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.ts'));

const digest = (value) => createHash('sha256').update(value).digest('hex');
const runId = '50a143cf-60dd-4bd3-9d1f-7054b58c42a2';
const batchRequestId = '647af072-0d8c-45fc-823c-215a6e9a0180';
const sourceId = '11111111-2222-4333-8444-555555555555';
const modelRevision = 'embeddinggemma2-fp32-trt-rtx-v1';
const representationId = 'semantic_768_eg2_trt_rtx_v1';
const wireBytes = Buffer.alloc(1540, 8);
const row = {
	sourceId,
	sourceRef: 'src/example.ts',
	chunkId: 'fullrepo:src/example.ts:7',
	sourceRevision: `sha256:${'5'.repeat(64)}`,
	sourceFileSha256: '5'.repeat(64),
	chunkSha256: '6'.repeat(64),
	storedChunkHash: '6'.repeat(64),
	bindingChecksum: '8'.repeat(64),
	hashMatchedBy: 'UTF8_CHUNK_BYTES_SHA256_V1',
	sourceByteLength: 100,
	startByte: 10,
	endByte: 24,
	sourceSpanSha256: '6'.repeat(64),
	inputSha256: 'a'.repeat(64),
	inputTruncated: false,
	fp32OutputSha256: 'b'.repeat(64),
	persistedHalfvecWireSha256: digest(wireBytes),
};
const manifest = {
	schema: 'atlas.eg2-batch-row-provenance.v1',
	runId,
	batchRequestId,
	workerInstanceId: 'fixture-worker-1',
	profilePrefix: '.tmp/review/ort/fixture',
	modelArtifactSha256: '1'.repeat(64),
	tokenizerSha256: '2'.repeat(64),
	admittedWorkspaceRevision: `sha256:${'3'.repeat(64)}`,
	manifestSha256: '4'.repeat(64),
	representationId,
	modelRevision,
	actorId: 'operator-james',
	taskId: 'task-eg2-fixture',
	rows: [row],
};
const receipt = {
	execution_id: `eg2-batch:${runId}:${batchRequestId}`,
	workflow_id: manifest.taskId,
	action_id: batchRequestId,
	compute_backend: 'NvTensorRTRTXExecutionProvider',
	representation_revision: modelRevision,
	source_snapshot_revision: manifest.admittedWorkspaceRevision,
	input_checksum: canonicalSha256V1({ schema: 'atlas.eg2-batch-inputs.v1', rows: [{ sourceId, inputSha256: row.inputSha256, inputTruncated: false }] }),
	output_checksum: canonicalSha256V1({ schema: 'atlas.eg2-batch-outputs.v1', rows: [{ sourceId, fp32OutputSha256: row.fp32OutputSha256, persistedHalfvecWireSha256: row.persistedHalfvecWireSha256 }] }),
	manifest_checksum: canonicalSha256V1({ schema: 'atlas.eg2-batch-receipt-checksum.v1', manifest }),
	manifest,
};
const run = {
	runId,
	batchRequestIds: [batchRequestId],
	batchReceiptIds: [receipt.execution_id],
	workerInstanceId: manifest.workerInstanceId,
	manifestSha256: manifest.manifestSha256,
	modelRevision,
	representationId,
	profileCheck: { verified: true },
	acceptance: { status: 'ACCEPTED', runSha256Matches: true, profileSha256Matches: true },
};
const stored = { representation_id: representationId, model_revision: modelRevision, input_sha256: row.inputSha256, halfvec_wire_hex: wireBytes.toString('hex') };

test('classifies exact PG row plus accepted run and profile as GPU_ROW_VERIFIED', () => {
	assert.equal(classifyEg2RowProvenanceV1({ receipt, row, run, stored }).status, 'GPU_ROW_VERIFIED');
});

test('refuses persisted input or halfvec digest mismatch', () => {
	assert.equal(classifyEg2RowProvenanceV1({ receipt, row, run, stored: { ...stored, input_sha256: 'c'.repeat(64) } }).status, 'DATABASE_ROW_MISMATCH');
	assert.equal(classifyEg2RowProvenanceV1({ receipt, row, run, stored: { ...stored, halfvec_wire_hex: Buffer.alloc(1540, 9).toString('hex') } }).status, 'DATABASE_ROW_MISMATCH');
});

test('recovers an atomic PG receipt when the run file missed its post-commit receipt-list update', () => {
	assert.equal(classifyEg2RowProvenanceV1({ receipt, row, run: { ...run, batchReceiptIds: [] }, stored }).status, 'GPU_ROW_VERIFIED');
	assert.equal(classifyEg2RowProvenanceV1({ receipt, row, run: { ...run, batchRequestIds: [] }, stored }).status, 'RUN_RECEIPT_LINK_MISMATCH');
	assert.equal(classifyEg2RowProvenanceV1({ receipt, row, run: { ...run, acceptance: { ...run.acceptance, profileSha256Matches: false } }, stored }).status, 'GPU_PROFILE_NOT_ACCEPTED');
});

test('detects modified database receipt manifests', () => {
	assert.equal(classifyEg2RowProvenanceV1({ receipt: { ...receipt, manifest_checksum: 'd'.repeat(64) }, row, run, stored }).status, 'RECEIPT_INVALID');
});

test('accepts a validated recipe revision distinct from the model revision', () => {
  const recipe = {
    schema:'atlas.eg2-embedding-input-recipe.v1', modelId:'google/embeddinggemma-2',
    modelRevision, representationId, tokenizerSha256:manifest.tokenizerSha256,
    compileReceiptSha256:'1'.repeat(64), sourceGraphSha256:'2'.repeat(64),
    weightsSha256:'3'.repeat(64), contextModelSha256:'4'.repeat(64), engineSha256:'5'.repeat(64),
    maxTokens:512, ortVersion:'fixture', corpusPromptRevision:'fixture:v1',
    encoderRevision:'embeddinggemma2-corpus-encoder-v1'
  };
  const recipeHash = canonicalSha256V1(recipe);
  const revised = { ...manifest, inputRecipe:recipe, inputRecipeSha256:recipeHash,
    representationRevision:'sha256:'+recipeHash, writeTarget:'public.codebase_chunk_eg2_embeddings' };
  const revisedReceipt = { ...receipt, manifest:revised, representation_revision:revised.representationRevision,
    manifest_checksum:canonicalSha256V1({schema:'atlas.eg2-batch-receipt-checksum.v1',manifest:revised}) };
  assert.equal(classifyEg2RowProvenanceV1({receipt:revisedReceipt,row,run,stored}).status,'GPU_ROW_VERIFIED');
  assert.equal(classifyEg2RowProvenanceV1({receipt:{...revisedReceipt,representation_revision:modelRevision},row,run,stored}).status,'RECEIPT_INVALID');
});

test('refuses duplicate claims for the same source and representation', () => {
	assert.equal(classifyEg2RowProvenanceV1({ receipt, row, run, stored, duplicateClaim: true }).status, 'DUPLICATE_ROW_CLAIM');
});

test('requires current full source bytes and the exact receipt span', () => {
	const source = Buffer.alloc(100, 'x');
	const qualifiedRow = {
		...row,
		sourceFileSha256: digest(source),
		sourceRevision: `sha256:${digest(source)}`,
		sourceSpanSha256: digest(source.subarray(row.startByte, row.endByte)),
	};
	const read = { readBytes: () => source };
	assert.equal(verifyCurrentEg2SourceSpanV1({ row: qualifiedRow, sourceFetchPort: read }).status, 'CURRENT_SOURCE_SPAN_VERIFIED');
	assert.equal(verifyCurrentEg2SourceSpanV1({ row: qualifiedRow, sourceFetchPort: { readBytes: () => null } }).status, 'SOURCE_BYTES_UNAVAILABLE');
	assert.equal(verifyCurrentEg2SourceSpanV1({ row: qualifiedRow, sourceFetchPort: { readBytes: () => Buffer.alloc(100, 'y') } }).status, 'SOURCE_FILE_CHANGED');
	assert.equal(verifyCurrentEg2SourceSpanV1({ row: { ...qualifiedRow, endByte: 101 }, sourceFetchPort: read }).status, 'SOURCE_RECEIPT_INVALID');
	assert.equal(verifyCurrentEg2SourceSpanV1({ row: { ...qualifiedRow, sourceSpanSha256: digest('different') }, sourceFetchPort: read }).status, 'SOURCE_SPAN_MISMATCH');
});

test('separates exact historical binding from legacy canonical-vector replacement', () => {
	const canonical = {
		id: row.sourceId, relative_path: row.sourceRef, source_ref: row.sourceRef,
		content_hash: row.storedChunkHash, workspace_revision: manifest.admittedWorkspaceRevision,
		source_revision: row.sourceRevision, representation_revision: null,
		embedding_model: 'embeddinggemma:latest', vector_present: true,
		vector_text: '[0.25,0,0.75]',
		binding_workspace_revision: manifest.admittedWorkspaceRevision,
		binding_source_revision: row.sourceRevision, binding_checksum: row.bindingChecksum,
	};
	const input = { row, admittedWorkspaceRevision: manifest.admittedWorkspaceRevision,
		currentSourceStatus: 'CURRENT_SOURCE_SPAN_VERIFIED', canonicalRows: [canonical] };
	const result = classifyCanonicalEg2TargetV1(input);
	assert.equal(result.identityStatus, 'HISTORICAL_BINDING_EXACT');
	assert.equal(result.canonicalVectorState, 'LEGACY_VECTOR_PRESENT');
	assert.equal(result.canonicalVectorTextSha256, `sha256:${digest('[0.25,0,0.75]')}`);
	assert.equal(result.canonicalVectorReadbackStatus, 'VECTOR_TEXT_SHA256_READ_BACK');
	assert.equal(result.requiresReplacementReview, true);
	assert.equal(result.canonicalWriteAuthorized, false);
	assert.equal(classifyCanonicalEg2TargetV1({ ...input, canonicalRows: [{ ...canonical, vector_text: null }] }).canonicalVectorReadbackStatus,
		'VECTOR_TEXT_UNAVAILABLE');
	assert.equal(classifyCanonicalEg2TargetV1({ ...input, canonicalRows: [{ ...canonical, binding_checksum: null }] }).identityStatus,
		'EXACT_RECEIPT_BINDING_NOT_UNIQUE');
	assert.equal(classifyCanonicalEg2TargetV1({ ...input, currentSourceStatus: 'SOURCE_FILE_CHANGED' }).identityStatus,
		'CURRENT_SOURCE_NOT_VERIFIED');
	assert.equal(classifyCanonicalEg2TargetV1({ ...input, canonicalRows: [{ ...canonical, vector_present: false }] }).canonicalVectorState,
		'EMPTY');
	const reportedWorkspaceRevision = `sha256:${'9'.repeat(64)}`;
	const currentBinding = { ...canonical, binding_workspace_revision: reportedWorkspaceRevision,
		binding_source_revision: row.sourceRevision, binding_checksum: 'different' };
	assert.equal(classifyCanonicalEg2TargetV1({ ...input, reportedWorkspaceRevision, canonicalRows: [canonical, currentBinding] }).reportedWorkspaceBindingStatus,
		'SOURCE_REVISION_MATCH');
	assert.equal(classifyCanonicalEg2TargetV1({ ...input, reportedWorkspaceRevision, canonicalRows: [canonical] }).reportedWorkspaceBindingStatus,
		'BINDING_MISSING');
	assert.equal(classifyCanonicalEg2TargetV1({ ...input, reportedWorkspaceRevision, canonicalRows: [canonical, { ...currentBinding, binding_source_revision: `sha256:${'0'.repeat(64)}` }] }).reportedWorkspaceBindingStatus,
		'SOURCE_REVISION_CHANGED');
});
