import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import {
	assert100RowApplyCohortV1,
	assertEg2ParentChildBatchLimitV1,
	selectEg2ResumeEntriesV1,
	buildEg2ParentBatchPlanV1,
	validateEg2ParentBatchPlanV1,
	assertEg2ParentBatchApplyV1,
	assertEg2ParentGrantSourceCoverageV1,
	reconcileEg2ChildReadbackV1,
	validateEg2ProvenanceCohortV1,
	parseManifestV1,
	validateCheckpointV1,
	validateEmbeddingResponseV1,
	validateBinaryEmbeddingResponseV1,
	decodeEmbeddingHttpBodyV1,
	validateExecutionProfileV1,
	validateManifestSourceRowV1,
	validateTokenizeResponseV1,
	cosineV1,
	createRunGuardsV1,
	matchingProfileNamesV1,
	recipeFromCompileReceiptV1,
	validateWorkerHealthV1,
	planAdaptiveTokenBatchesV1,
	validateGpuLeaseV1,
	verifyGpuRunV1,
} from './eg2-reembed-batch-v1.mjs';

const { encode: encodeMessagePack } = createRequire(path.resolve('sveltekit-frontend/package.json'))('@msgpack/msgpack');

const entry = {
	id: 'chunk-1',
	relativePath: 'src/a.ts',
	chunkContentHash: 'chunk-hash-1',
	inputSha256: 'a'.repeat(64),
	inputChars: 12,
	truncatedAt512: null,
};
const manifestBytes = Buffer.from(`${JSON.stringify(entry)}\n`, 'utf8');
const manifestSha256 = createHash('sha256').update(manifestBytes).digest('hex');

test('apply cohort is limited to one exact 100-entry manifest', () => {
	const requiredCheckpointPath = 'C:/repo/.tmp/review/eg2-checkpoints/eg2-trt-rtx-canary-authorized.json';
	const accepted = { limit: 100, manifestEntryCount: 100, checkpointPath: requiredCheckpointPath, requiredCheckpointPath };
	assert.deepEqual(assert100RowApplyCohortV1(accepted), {
		limit: 100,
		manifestEntryCount: 100,
		checkpointPath: requiredCheckpointPath,
	});
	assert.throws(() => assert100RowApplyCohortV1({ ...accepted, limit: 5000 }), /EG2_APPLY_LIMIT_MUST_BE_100/);
	assert.throws(() => assert100RowApplyCohortV1({ ...accepted, manifestEntryCount: 99 }), /EG2_APPLY_MANIFEST_MUST_CONTAIN_EXACTLY_100_ENTRIES/);
	assert.throws(() => assert100RowApplyCohortV1({ ...accepted, manifestEntryCount: 101 }), /EG2_APPLY_MANIFEST_MUST_CONTAIN_EXACTLY_100_ENTRIES/);
	assert.throws(() => assert100RowApplyCohortV1({ ...accepted, checkpointPath: 'C:/repo/.tmp/review/other.json' }), /EG2_APPLY_REQUIRES_DEDICATED_CANARY_CHECKPOINT/);
});

test('manifest digest binds parsed entries and rejects duplicate source IDs', () => {
	const parsed = parseManifestV1(manifestBytes, { expectedSha256: manifestSha256, limit: 10 });
	assert.equal(parsed.manifestSha256, manifestSha256);
	assert.deepEqual(parsed.entries, [entry]);
	assert.throws(() => parseManifestV1(manifestBytes, { expectedSha256: '0'.repeat(64), limit: 10 }), /SHA256_MISMATCH/);
	const duplicate = Buffer.from(`${JSON.stringify(entry)}\n${JSON.stringify(entry)}\n`);
	const duplicateHash = createHash('sha256').update(duplicate).digest('hex');
	assert.throws(() => parseManifestV1(duplicate, { expectedSha256: duplicateHash, limit: 10 }), /DUPLICATE_ID/);
	const emptyBytes = Buffer.from('', 'utf8');
	const emptyHash = createHash('sha256').update(emptyBytes).digest('hex');
	assert.deepEqual(parseManifestV1(emptyBytes, { expectedSha256: emptyHash, limit: 10 }), { manifestSha256: emptyHash, entries: [] });
});

test('manifest source row is bound to exact ID, path, chunk hash, and prompt digest', () => {
	validateManifestSourceRowV1(entry, { id: 'chunk-1', relative_path: 'src/a.ts', content_hash: 'chunk-hash-1' }, 'a'.repeat(64));
	assert.throws(() => validateManifestSourceRowV1(entry, { id: 'chunk-1', relative_path: 'src/other.ts', content_hash: 'chunk-hash-1' }, 'a'.repeat(64)), /PATH_CHANGED/);
	assert.throws(() => validateManifestSourceRowV1(entry, { id: 'chunk-1', relative_path: 'src/a.ts', content_hash: 'new-hash' }, 'a'.repeat(64)), /HASH_CHANGED/);
	assert.throws(() => validateManifestSourceRowV1(entry, { id: 'chunk-1', relative_path: 'src/a.ts', content_hash: 'chunk-hash-1' }, 'b'.repeat(64)), /INPUT_SHA256_MISMATCH/);
});

test('token counts and embedding truncation flags must agree exactly', () => {
	const tokens = validateTokenizeResponseV1({ model_id: 'eg2', max_tokens: 512, token_counts: [12, 513], would_truncate: [false, true] }, 2);
	assert.deepEqual(tokens.wouldTruncate, [false, true]);
	const vectors = [Array(768).fill(0), Array(768).fill(0)];
	vectors[0][0] = 1;
	vectors[1][1] = 1;
	assert.equal(validateEmbeddingResponseV1({ model_id: 'eg2', count: 2, dims: [768], max_tokens: 512, truncated_count: 1, truncated_indices: [1], embeddings: { '768': vectors } }, 2, tokens.wouldTruncate).length, 2);
	assert.throws(() => validateEmbeddingResponseV1({ model_id: 'eg2', count: 2, dims: [768], max_tokens: 512, truncated_count: 0, truncated_indices: [], embeddings: { '768': vectors } }, 2, tokens.wouldTruncate), /EMBED_RESPONSE_INVALID/);
	const longProfile = validateTokenizeResponseV1({ model_id: 'eg2', max_tokens: 8192, token_counts: [8192], would_truncate: [false] }, 1, 8192);
	const oneVector = [Array(768).fill(0)];
	oneVector[0][0] = 1;
	assert.equal(validateEmbeddingResponseV1({ model_id: 'eg2', count: 1, dims: [768], max_tokens: 8192, truncated_count: 0, truncated_indices: [], embeddings: { '768': oneVector } }, 1, longProfile.wouldTruncate, 8192).length, 1);
});

test('HTTP embedding decoder preserves JSON default and rejects incompatible response formats', () => {
	const vectors = Array.from({ length: 2 }, (_, row) => {
		const vector = Array(768).fill(0);
		vector[row] = 1;
		return vector;
	});
	const payload = {
		model_id: 'eg2', count: 2, dims: [768], max_tokens: 512, truncated_count: 0, truncated_indices: [],
		input_sha256: ['1'.repeat(64), '2'.repeat(64)],
		embeddings: { '768': vectors },
	};
	const expectedInputSha256 = ['1'.repeat(64), '2'.repeat(64)];
	const result = decodeEmbeddingHttpBodyV1({
		format: 'JSON', body: Buffer.from(JSON.stringify(payload)), count: 2,
		expectedTruncation: [false, false], expectedInputSha256,
	});
	assert.deepEqual(result.vectors, vectors);
	assert.throws(() => decodeEmbeddingHttpBodyV1({
		format: 'JSON', body: Buffer.from(JSON.stringify(payload)), count: 2,
		expectedTruncation: [false, false], expectedInputSha256: ['2'.repeat(64), '1'.repeat(64)],
	}), /EG2_JSON_RESPONSE_INPUT_SHA256_MISMATCH/);
	assert.throws(() => decodeEmbeddingHttpBodyV1({
		format: 'ARPC_MSGPACK_FLOAT32_LE_V1', body: Buffer.from('{}'), count: 2,
		expectedTruncation: [false, false], expectedInputSha256: [], decodeMessagePack: () => ({}),
	}), /EXPECTED_INPUTS_INVALID/);
});

test('binary ARPC embedding response preserves float32 request order and rejects tampering', () => {
	const vectors = Array.from({ length: 2 }, (_, row) => {
		const vector = Array(768).fill(0);
		vector[row] = 1;
		return vector;
	});
	const tensorBytes = Buffer.alloc(2 * 768 * 4);
	const tensorView = new DataView(tensorBytes.buffer, tensorBytes.byteOffset, tensorBytes.byteLength);
	for (let row = 0; row < vectors.length; row += 1) {
		for (let col = 0; col < 768; col += 1) tensorView.setFloat32((row * 768 + col) * 4, vectors[row][col], true);
	}
	const payload = {
		schema: 'atlas.eg2-embed-binary-response.v1',
		model_id: 'embeddinggemma-2-onnx-q8',
		instance_id: 'fixture-worker',
		artifact_manifest_sha256: 'a'.repeat(64),
		tokenizer_sha256: 'b'.repeat(64),
		count: 2,
		dims: [768],
		max_tokens: 512,
		input_sha256: ['1'.repeat(64), '2'.repeat(64)],
		truncated_count: 0,
		truncated_indices: [],
		embeddings: {
			'768': {
				dtype: 'float32', byte_order: 'little', shape: [2, 768], row_order: 'request_order',
				byte_length: tensorBytes.byteLength,
				sha256: createHash('sha256').update(tensorBytes).digest('hex'),
				data: new Uint8Array(tensorBytes),
			},
		},
	};
	const body = encodeMessagePack(payload);
	const header = Buffer.alloc(10);
	header.write('ARPC', 0, 'ascii');
	header.writeUInt8(1, 4);
	header.writeUInt8(1, 5);
	header.writeUInt32LE(body.byteLength, 6);
	const packet = Buffer.concat([header, Buffer.from(body), createHash('sha256').update(body).digest()]);
	const expectedHashes = ['1'.repeat(64), '2'.repeat(64)];
	const decoded = decodeEmbeddingHttpBodyV1({
		format: 'ARPC_MSGPACK_FLOAT32_LE_V1', body: packet, count: 2,
		expectedTruncation: [false, false], expectedInputSha256: expectedHashes,
		decodeMessagePack: (bytes) => {
		const { decode } = createRequire(path.resolve('sveltekit-frontend/package.json'))('@msgpack/msgpack');
		return decode(bytes);
		},
	});
	assert.deepEqual(decoded.vectors, vectors);
	assert.equal(decoded.payload.tokenizer_sha256, 'b'.repeat(64));
	const tampered = Buffer.from(packet);
	tampered[10] ^= 1;
	assert.throws(() => decodeEmbeddingHttpBodyV1({
		format: 'ARPC_MSGPACK_FLOAT32_LE_V1', body: tampered, count: 2,
		expectedTruncation: [false, false], expectedInputSha256: expectedHashes, decodeMessagePack: () => payload,
	}), /CHECKSUM_MISMATCH/);
	assert.throws(() => decodeEmbeddingHttpBodyV1({
		format: 'ARPC_MSGPACK_FLOAT32_LE_V1', body: packet, count: 2,
		expectedTruncation: [false, false], expectedInputSha256: ['0'.repeat(64), '2'.repeat(64)], decodeMessagePack: () => payload,
	}), /CONTRACT_INVALID/);
});

test('resume checkpoint is tied to manifest and representation identity', () => {
	const identity = { manifestSha256, representationId: 'eg2-rtx-v1', modelRevision: 'model-v1' };
	const completed = validateCheckpointV1({ ...identity, lastId: 'chunk-1' }, identity);
	assert.deepEqual(completed, { lastId: 'chunk-1' });
	assert.equal(completed.lastId, entry.id, 'a checkpoint at the manifest tail is a completed resume');
	assert.throws(() => validateCheckpointV1({ ...identity, manifestSha256: '0'.repeat(64), lastId: 'chunk-1' }, identity), /CHECKPOINT_IDENTITY_MISMATCH/);
});

function parentFixture(count = 205) {
	const rows = Array.from({ length: count }, (_, i) => ({
		id: `chunk-${String(i).padStart(4, '0')}`,
		relativePath: `src/${String(i).padStart(4, '0')}.ts`,
		chunkContentHash: shaOf(Buffer.from(`chunk-${i}`)),
		inputSha256: shaOf(Buffer.from(`input-${i}`)),
	}));
	const manifestBytes = Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
	const manifestSha256 = shaOf(manifestBytes);
	const plan = buildEg2ParentBatchPlanV1({
		manifestBytes,
		expectedManifestSha256: manifestSha256,
		parentId: '12345678-1234-1234-1234-123456789012',
		taskId: 'task-eg2-indexing-v1',
		workspaceRevision: `sha256:${'a'.repeat(64)}`,
		sourceAdmissionReceiptSha256: 'b'.repeat(64),
		provenanceAuditSha256: 'd'.repeat(64),
		provenanceManifestSha256: 'e'.repeat(64),
		refusedRowCount: 6,
		representationId: 'semantic_768_eg2_trt_rtx_v1',
		modelRevision: 'eg2-model-v1',
		compileReceiptSha256: 'c'.repeat(64),
	});
	return { rows, manifestBytes, manifestSha256, ...plan };
}

test('parent plan creates immutable contiguous 100-row children and validates exact bytes', () => {
	const fixture = parentFixture();
	assert.deepEqual(fixture.childManifests.map((child) => child.entryCount), [100, 100, 5]);
	assert.equal(fixture.parent.entryCount, 205);
	const childBytesByIndex = new Map(fixture.childManifests.map((child) => [child.childIndex, child.bytes]));
	const validated = validateEg2ParentBatchPlanV1({
		parentBytes: fixture.parentBytes,
		expectedParentSha256: fixture.parentSha256,
		sourceManifestBytes: fixture.manifestBytes,
		childBytesByIndex,
	});
	assert.equal(validated.entryCount, 205);
	const altered = new Map(childBytesByIndex);
	altered.set(0, Buffer.concat([altered.get(0), Buffer.from(' ') ]));
	assert.throws(() => validateEg2ParentBatchPlanV1({
		parentBytes: fixture.parentBytes, expectedParentSha256: fixture.parentSha256,
		sourceManifestBytes: fixture.manifestBytes, childBytesByIndex: altered,
	}), /CHILD/);
});

test('5,000-row parent creates exactly fifty fixed-size children while 4,994 remains representable', () => {
	const full = parentFixture(5000);
	assert.equal(full.parent.entryCount, 5000);
	assert.equal(full.childManifests.length, 50);
	assert.ok(full.childManifests.every((child) => child.entryCount === 100));
	const reduced = parentFixture(4994);
	assert.equal(reduced.parent.entryCount, 4994);
	assert.equal(reduced.childManifests.length, 50);
	assert.equal(reduced.childManifests.at(-1).entryCount, 94);
});

test('audit cohort keeps refused rows separate and is fenced to its workspace revision', () => {
	const rows = Array.from({ length: 10 }, (_, i) => ({
		id: `chunk-${String(i).padStart(4, '0')}`, relativePath: `src/${i}.ts`,
		chunkContentHash: shaOf(Buffer.from(`chunk-${i}`)), inputSha256: shaOf(Buffer.from(`input-${i}`)),
	}));
	const fullBytes = Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
	const fullSha = shaOf(fullBytes);
	const qualifiedRows = rows.slice(0, 9);
	const qualifiedBytes = Buffer.from(`${qualifiedRows.map((row) => JSON.stringify(row)).join('\n')}\n`);
	const auditBytes = Buffer.from(JSON.stringify({
		schema: 'atlas.eg2-binding-derived-provenance-audit.v1', manifestSha256: `sha256:${fullSha}`,
		workspaceRevision: `sha256:${'a'.repeat(64)}`, checkedRows: 10, exactBindingDerivedProofs: 9,
		refusedRows: 1, duplicateBindingRows: 0, sampleRefused: [{ id: rows[9].id, reasons: ['SOURCE_FILE_DIGEST_MISMATCH'] }],
	}));
	const result = validateEg2ProvenanceCohortV1({
		fullManifestBytes: fullBytes, auditBytes, expectedFullManifestSha256: fullSha,
		expectedAuditSha256: shaOf(auditBytes), workspaceRevision: `sha256:${'a'.repeat(64)}`,
		qualifiedManifestBytes: qualifiedBytes, expectedQualifiedManifestSha256: shaOf(qualifiedBytes),
	});
	assert.equal(result.qualifiedRows, 9);
	assert.equal(result.refusedRows, 1);
	assert.throws(() => validateEg2ProvenanceCohortV1({
		fullManifestBytes: fullBytes, auditBytes, expectedFullManifestSha256: fullSha,
		expectedAuditSha256: shaOf(auditBytes), workspaceRevision: `sha256:${'f'.repeat(64)}`,
		qualifiedManifestBytes: qualifiedBytes, expectedQualifiedManifestSha256: shaOf(qualifiedBytes),
	}), /NOT_EXACT_OR_CURRENT/);
});

test('bulk child apply requires exact parent grant scope and accepted matching canary', () => {
	const fixture = parentFixture();
	assert.throws(() => assert100RowApplyCohortV1({ limit: 5000, manifestEntryCount: 5000 }), /MUST_BE_100/);
	assert.throws(() => assertEg2ParentGrantSourceCoverageV1({
		grant: { status: 'GRANTED', permittedSourceRefs: ['src/0000.ts'] }, entries: fixture.rows,
	}), /DOES_NOT_COVER/);
	const canaryRun = {
		bytes: Buffer.from('accepted 100-row canary'), mode: 'APPLY', insertedRows: 100,
		representationId: fixture.parent.representationId, modelRevision: fixture.parent.modelRevision,
		workspaceRevision: fixture.parent.workspaceRevision, parentManifestSha256: fixture.parentSha256, childIndex: 0,
	};
	const result = assertEg2ParentBatchApplyV1({
		parent: fixture.parent, expectedParentSha256: fixture.parentSha256,
		taskId: fixture.parent.taskId, workspaceRevision: fixture.parent.workspaceRevision,
		representationId: fixture.parent.representationId, modelRevision: fixture.parent.modelRevision,
		childIndex: 0,
	});
	assert.equal(result.child.entryCount, 100);
	assert.doesNotThrow(() => assertEg2ParentGrantSourceCoverageV1({
		grant: { status: 'GRANTED', permittedSourceRefs: fixture.rows.map((row) => row.relativePath) }, entries: fixture.rows,
	}));
	assert.throws(() => assertEg2ParentBatchApplyV1({
		parent: fixture.parent, expectedParentSha256: fixture.parentSha256,
		taskId: fixture.parent.taskId, workspaceRevision: fixture.parent.workspaceRevision,
		representationId: fixture.parent.representationId, modelRevision: fixture.parent.modelRevision,
		childIndex: 1,
	}), /ACCEPTED_MATCHING_100_ROW_CANARY/);
	assert.doesNotThrow(() => assertEg2ParentBatchApplyV1({
		parent: fixture.parent, expectedParentSha256: fixture.parentSha256,
		taskId: fixture.parent.taskId, workspaceRevision: fixture.parent.workspaceRevision,
		representationId: fixture.parent.representationId, modelRevision: fixture.parent.modelRevision,
		childIndex: 1, canaryRun,
		canaryAcceptance: { schema: 'atlas.eg2-gpu-run-acceptance.v1', status: 'ACCEPTED', runSha256: shaOf(canaryRun.bytes) },
	}));
});

test('4,994-row parent binds the exact 94-row final child and rejects partial intermediate or standalone apply', () => {
	const fixture = parentFixture(4994);
	const child = fixture.childManifests.at(-1);
	assert.equal(child.entryCount, 94);
	assert.deepEqual(assertEg2ParentChildBatchLimitV1({
		limit: 94, manifestEntryCount: 94, childEntryCount: 94, parent: fixture.parent, child,
		childManifestBytes: child.bytes, sourceEntries: fixture.rows,
	}), { limit: 94, manifestEntryCount: 94, childEntryCount: 94, childIndex: 49, firstOrdinal: 4900, lastOrdinal: 4993 });
	assert.throws(() => assertEg2ParentChildBatchLimitV1({
		limit: 94, manifestEntryCount: 94, childEntryCount: 94, parent: fixture.parent,
		child: { ...child, childIndex: 48, offset: 4800, firstOrdinal: 4800, lastOrdinal: 4893 },
		childManifestBytes: child.bytes, sourceEntries: fixture.rows,
	}), /PLAN_BINDING_MISMATCH/);
	assert.throws(() => assertEg2ParentChildBatchLimitV1({
		limit: 100, manifestEntryCount: 94, childEntryCount: 94, parent: fixture.parent, child,
		childManifestBytes: child.bytes, sourceEntries: fixture.rows,
	}), /CHILD_APPLY_SIZE_MISMATCH/);
	assert.throws(() => assertEg2ParentChildBatchLimitV1({ limit: 94, manifestEntryCount: 94, childEntryCount: 94 }), /PLAN_BINDING_REQUIRED/);
	assert.throws(() => assert100RowApplyCohortV1({ limit: 94, manifestEntryCount: 94,
		checkpointPath: 'C:/repo/.tmp/review/eg2-checkpoints/short.json', requiredCheckpointPath: 'C:/repo/.tmp/review/eg2-checkpoints/canary.json' }), /MUST_BE_100/);
	assert.throws(() => assertEg2ParentChildBatchLimitV1({ limit: 101, manifestEntryCount: 101, childEntryCount: 101,
		parent: fixture.parent, child, childManifestBytes: child.bytes, sourceEntries: fixture.rows }), /CHILD_APPLY_SIZE_MISMATCH/);
	assert.throws(() => assertEg2ParentChildBatchLimitV1({ limit: 0, manifestEntryCount: 0, childEntryCount: 0,
		parent: fixture.parent, child, childManifestBytes: child.bytes, sourceEntries: fixture.rows }), /CHILD_APPLY_SIZE_MISMATCH/);
});

test('4,994-row parent can recover a committed final partial child before checkpoint persistence', () => {
	const fixture = parentFixture(4994);
	const child = fixture.childManifests.at(-1);
	const entries = child.bytes.toString('utf8').trim().split('\n').map(JSON.parse);
	const committedRows = entries.map((row) => ({ source_id: row.id, input_sha256: row.inputSha256,
		representation_id: fixture.parent.representationId, model_revision: fixture.parent.modelRevision, vector_dim: 768 }));
	const recovered = reconcileEg2ChildReadbackV1({ parentSha256: fixture.parentSha256, child, entries, committedRows,
		checkpoint: null, representationId: fixture.parent.representationId, modelRevision: fixture.parent.modelRevision });
	assert.equal(recovered.recoveredCommitBeforeCheckpoint, true);
	assert.equal(recovered.checkpoint.verifiedRows, 94);
	assert.equal(recovered.pending.length, 0);
});

test('parent child plan rejects an undersized intermediate shard during byte validation', () => {
	const fixture = parentFixture(205);
	const alteredParent = structuredClone(fixture.parent);
	alteredParent.children[0].entryCount = 99;
	const parentBytes = Buffer.from(`${JSON.stringify(alteredParent, null, 2)}\n`);
	const childBytesByIndex = new Map(fixture.childManifests.map((entry) => [entry.childIndex, entry.bytes]));
	assert.throws(() => validateEg2ParentBatchPlanV1({ parentBytes,
		expectedParentSha256: shaOf(parentBytes), sourceManifestBytes: fixture.manifestBytes, childBytesByIndex }), /CHILD_IDENTITY_INVALID/);
});

test('parent resume reads every child row even when checkpoint claims progress', () => {
	const entries = Array.from({ length: 100 }, (_, index) => ({ id: `chunk-${String(index).padStart(3, '0')}` }));
	assert.equal(selectEg2ResumeEntriesV1({ entries, lastId: 'chunk-049', reconcileAll: true }).length, 100);
	assert.deepEqual(selectEg2ResumeEntriesV1({ entries, lastId: 'chunk-049' }).map((entry) => entry.id),
		entries.slice(50).map((entry) => entry.id));
	assert.throws(() => selectEg2ResumeEntriesV1({ entries: null, lastId: '' }), /RESUME_SELECTION_INPUT_INVALID/);
});

test('child readback recovers commit before checkpoint, rejects checkpoint-ahead and stale inputs', () => {
	const fixture = parentFixture(2);
	const entries = fixture.childManifests[0].bytes.toString('utf8').trim().split('\n').map(JSON.parse);
	const committedRows = entries.map((row) => ({
		source_id: row.id, input_sha256: row.inputSha256,
		representation_id: fixture.parent.representationId,
		model_revision: fixture.parent.modelRevision, vector_dim: 768,
	}));
	const recovered = reconcileEg2ChildReadbackV1({
		parentSha256: fixture.parentSha256, child: fixture.childManifests[0], entries,
		committedRows, checkpoint: null,
		representationId: fixture.parent.representationId, modelRevision: fixture.parent.modelRevision,
	});
	assert.equal(recovered.recoveredCommitBeforeCheckpoint, true);
	assert.equal(recovered.checkpoint.verifiedRows, 2);
	assert.throws(() => reconcileEg2ChildReadbackV1({
		parentSha256: fixture.parentSha256, child: fixture.childManifests[0], entries,
		committedRows: committedRows.slice(0, 1), checkpoint: { ...recovered.checkpoint },
		representationId: fixture.parent.representationId, modelRevision: fixture.parent.modelRevision,
	}), /CHECKPOINT_AHEAD/);
	assert.throws(() => reconcileEg2ChildReadbackV1({
		parentSha256: fixture.parentSha256, child: fixture.childManifests[0], entries,
		committedRows: [{ ...committedRows[0], input_sha256: '0'.repeat(64) }], checkpoint: null,
		representationId: fixture.parent.representationId, modelRevision: fixture.parent.modelRevision,
	}), /IDENTITY_CONFLICT/);
	const beforeCommit = reconcileEg2ChildReadbackV1({
		parentSha256: fixture.parentSha256, child: fixture.childManifests[0], entries,
		committedRows: [], checkpoint: null,
		representationId: fixture.parent.representationId, modelRevision: fixture.parent.modelRevision,
	});
	assert.equal(beforeCommit.pending.length, 2);
	assert.equal(beforeCommit.checkpoint, null);
});

test('execution profile must be checksum-pinned and contain only TensorRT-RTX node events', () => {
	const profile = Buffer.from(JSON.stringify([
		{ cat: 'Node', args: { provider: 'NvTensorRTRTXExecutionProvider' } },
		{ cat: 'Session', args: {} },
	]));
	const sha = createHash('sha256').update(profile).digest('hex');
	assert.deepEqual(validateExecutionProfileV1(profile, sha), {
		profileSha256: sha,
		nodeEvents: 1,
		providerEvents: { NvTensorRTRTXExecutionProvider: 1 },
	});
	assert.throws(() => validateExecutionProfileV1(profile, '0'.repeat(64)), /PROFILE_SHA256_MISMATCH/);
	const mixed = Buffer.from(JSON.stringify([
		{ cat: 'Node', args: { provider: 'NvTensorRTRTXExecutionProvider' } },
		{ cat: 'Node', args: { provider: 'CPUExecutionProvider' } },
	]));
	assert.throws(() => validateExecutionProfileV1(mixed, createHash('sha256').update(mixed).digest('hex')), /NOT_EXCLUSIVE_TENSORRT_RTX/);
});

const TRT = 'NvTensorRTRTXExecutionProvider';
const hex = (c) => c.repeat(64);
const compileReceipt = Buffer.from(JSON.stringify({
	schema: 'atlas.eg2-rtx-ep-context.v1', status: 'PASS', ortVersion: '1.32.0',
	source: { path: 'graph.onnx', sha256: hex('1') }, weightsSha256: hex('2'), tokenizerSha256: hex('3'),
	artifacts: [{ path: 'model_trt_ctx.onnx', sha256: hex('4') }, { path: 'x.engine', sha256: hex('5') }],
}));
const shaOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
const recipe = recipeFromCompileReceiptV1(compileReceipt, shaOf(compileReceipt));
const goodHealth = {
	status: 'ok', model_id: 'eg2', fallback_to_cpu: false, fallback_used: false,
	requested_providers: [TRT], providers: [TRT, 'CPUExecutionProvider'], max_tokens: 512, max_batch: 8, max_padded_tokens: 4096,
	ort_version: '1.32.0', instance_id: 'abc', ort_profile_prefix: '/tmp/p/run',
	ep_package_version: '0.5.0', trt_rtx_engine_version: '1.7.1.116',
	artifacts: { model_file_sha256: hex('4'), tokenizer_sha256: hex('3'), engines: [{ name: 'x.engine', sha256: hex('5') }] },
};

test('adaptive token batches preserve order and respect context, batch, and padded budgets', () => {
	assert.deepEqual(planAdaptiveTokenBatchesV1([100, 300, 512, 1000, 2000], {
		maxTokens: 8192, maxBatch: 8, maxPaddedTokens: 4096,
	}), [
		{ start: 0, end: 4, count: 4, maxEffectiveTokens: 1000, paddedTokens: 4000 },
		{ start: 4, end: 5, count: 1, maxEffectiveTokens: 2000, paddedTokens: 2000 },
	]);
	assert.deepEqual(planAdaptiveTokenBatchesV1([8192, 100], {
		maxTokens: 8192, maxBatch: 8, maxPaddedTokens: 8192,
	}), [
		{ start: 0, end: 1, count: 1, maxEffectiveTokens: 8192, paddedTokens: 8192 },
		{ start: 1, end: 2, count: 1, maxEffectiveTokens: 100, paddedTokens: 100 },
	]);
	const tail = planAdaptiveTokenBatchesV1(Array.from({ length: 94 }, (_, index) => 32 + (index % 7)), {
		maxTokens: 512, maxBatch: 8, maxPaddedTokens: 4096,
	});
	assert.deepEqual(tail.map((batch) => batch.count), Array(11).fill(8).concat(6));
	assert.equal(tail.at(-1).end, 94);
	assert.equal(tail.reduce((sum, batch) => sum + batch.count, 0), 94, 'worker requests contain only real rows; no padding rows');
	assert.throws(() => planAdaptiveTokenBatchesV1([9000], {
		maxTokens: 8192, maxBatch: 8, maxPaddedTokens: 4096,
	}), /ITEM_EXCEEDS_PADDED_BUDGET/);
	assert.throws(() => planAdaptiveTokenBatchesV1([1], { maxTokens: 8193 }), /LIMITS_INVALID/);
});

test('model revision is derived from the pinned compile receipt', () => {
	assert.match(recipe.modelRevision, /^eg2-trt-epcontext@sha256:[a-f0-9]{64}$/);
	assert.throws(() => recipeFromCompileReceiptV1(compileReceipt, hex('0')), /COMPILE_RECEIPT_SHA256_MISMATCH/);
	for (const mutate of [(r) => { r.weightsSha256 = 'x'; }, (r) => { r.artifacts.pop(); }, (r) => { r.status = 'FAIL'; }]) {
		const copy = JSON.parse(compileReceipt); mutate(copy);
		const bytes = Buffer.from(JSON.stringify(copy));
		assert.throws(() => recipeFromCompileReceiptV1(bytes, shaOf(bytes)), /COMPILE_RECEIPT/);
	}
});

test('worker must be strict, profiled and loaded from the recipe files', () => {
	const check = (patch) => validateWorkerHealthV1({ ...goodHealth, ...patch }, { expectedModelId: 'eg2', recipe });
	assert.deepEqual(
		{ instance: check({}).instanceId, ort: check({}).ortVersion, ep: check({}).epPackageVersion, engine: check({}).trtRtxEngineVersion },
		{ instance: 'abc', ort: '1.32.0', ep: '0.5.0', engine: '1.7.1.116' },
	);
	assert.equal(validateWorkerHealthV1({ ...goodHealth, max_tokens: 8192, max_padded_tokens: 8192 }, {
		expectedModelId: 'eg2', recipe, expectedMaxTokens: 8192,
	}).maxTokens, 8192);
	const refused = [
		[{ fallback_to_cpu: true }, /CPU_FALLBACK_NOT_DISABLED/],
		[{ fallback_to_cpu: undefined }, /CPU_FALLBACK_NOT_DISABLED/],
		[{ requested_providers: [TRT, 'CPUExecutionProvider'] }, /NOT_ADMITTED/],
		[{ artifacts: null }, /ARTIFACT_HASHES_MISSING/],
		[{ artifacts: { ...goodHealth.artifacts, model_file_sha256: hex('9') } }, /MODEL_FILE_SHA256/],
		[{ artifacts: { ...goodHealth.artifacts, tokenizer_sha256: hex('9') } }, /TOKENIZER_SHA256/],
		[{ artifacts: { ...goodHealth.artifacts, engines: [{ sha256: hex('9') }] } }, /ENGINE_SHA256/],
		[{ artifacts: { ...goodHealth.artifacts, engines: [...goodHealth.artifacts.engines, { sha256: hex('5') }] } }, /ENGINE_SHA256/],
		[{ ort_version: '1.31.0' }, /ORT_VERSION/],
		[{ ep_package_version: undefined }, /RUNTIME_VERSION_IDENTITY_MISSING/],
		[{ trt_rtx_engine_version: undefined }, /RUNTIME_VERSION_IDENTITY_MISSING/],
		[{ instance_id: '' }, /INSTANCE_ID/],
		[{ ort_profile_prefix: null }, /PROFILING_NOT_ENABLED/],
	];
	for (const [patch, expected] of refused) assert.throws(() => check(patch), expected);
});

test('GPU work requires the one active lease and its matching owner', () => {
	const now = Date.now();
	const lease = {
		schema: 'atlas.gpu-vram-lease.v1', status: 'GPU_LEASE_GRANTED', owner: 'eg2-index-task',
		admissionState: 'VERIFIED_STOPPED', freeMiBAtGrant: 6200, minFreeMiB: 2000,
		grantedAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + 60 * 60_000).toISOString(),
		leaseId: 'a'.repeat(32), generation: 7, gpuIdentity: 'GPU-01234567-89ab-cdef-0123-456789abcdef',
		workerInstanceId: 'b'.repeat(32),
	};
	assert.deepEqual(validateGpuLeaseV1(lease, { expectedOwner: 'eg2-index-task' }), {
		owner: 'eg2-index-task', grantedAt: lease.grantedAt, expiresAt: lease.expiresAt,
		freeMiBAtGrant: 6200, leaseId: lease.leaseId, generation: 7,
		gpuIdentity: lease.gpuIdentity, workerInstanceId: lease.workerInstanceId,
	});
	assert.throws(() => validateGpuLeaseV1({ ...lease, status: 'RELEASED' }, { expectedOwner: lease.owner }), /LEASE_NOT_ACTIVE/);
	assert.throws(() => validateGpuLeaseV1(lease, { expectedOwner: 'other-task' }), /OWNER_MISMATCH/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, admissionState: 'UNKNOWN' }, { expectedOwner: lease.owner }), /ADMISSION_UNVERIFIED/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, admissionState: 'RUNNING_IDLE' }, { expectedOwner: lease.owner }), /expected VERIFIED_STOPPED, received RUNNING_IDLE/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, admissionState: undefined }, { expectedOwner: lease.owner }), /expected VERIFIED_STOPPED, received MISSING/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, freeMiBAtGrant: 1999 }, { expectedOwner: lease.owner }), /VRAM_FLOOR_NOT_MET/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, grantedAt: 'bad-time' }, { expectedOwner: lease.owner }), /TIMESTAMP_INVALID/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, expiresAt: new Date(now - 1).toISOString() }, { expectedOwner: lease.owner }), /LEASE_EXPIRED/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, grantedAt: new Date(now + 6 * 60_000).toISOString() }, { expectedOwner: lease.owner }), /TIMESTAMP_IN_FUTURE/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, generation: 0 }, { expectedOwner: lease.owner }), /LEASE_GENERATION_INVALID/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, leaseId: undefined }, { expectedOwner: lease.owner }), /LEASE_ID_INVALID/);
	assert.throws(() => validateGpuLeaseV1({ ...lease, workerInstanceId: undefined }, { expectedOwner: lease.owner }), /LEASE_WORKER_ID_INVALID/);
});

test('a run is accepted only on its own later profile with enough RTX-only events', () => {
	const run = { schema: 'atlas.eg2-gpu-run.v1', workerInstanceId: 'abc', profilePrefix: '/p/run-1',
		startedAt: '2026-11-28T10:00:00.000Z', embedRequests: 3 };
	const after = Date.parse(run.startedAt) + 1000;
	const events = (n, provider = TRT) => Buffer.from(JSON.stringify(Array.from({ length: n }, () => ({ cat: 'Node', args: { provider } }))));
	const profile = (bytes, mtimeMs = after) => ({ name: 'run-1_2026-11-28_02-00-00_001.json', bytes, mtimeMs });
	assert.equal(verifyGpuRunV1(run, [profile(events(3))]).nodeEvents, 3);
	const finalized = profile(events(3));
	const pinned = { ...run, profileNameAtAdmission: finalized.name };
	assert.equal(verifyGpuRunV1(pinned, [finalized]).nodeEvents, 3);
	assert.throws(() => verifyGpuRunV1(pinned, [{ ...finalized, bytes: Buffer.alloc(0) }]), /PROFILE_NOT_FINALIZED/);
	assert.throws(() => verifyGpuRunV1(pinned, [{ ...finalized, name: 'another.json' }]), /PROFILE_NAME_MISMATCH/);
	assert.throws(() => verifyGpuRunV1(run, []), /PROFILE_NOT_FOUND/);
	assert.throws(() => verifyGpuRunV1(run, [profile(events(1))]), /TOO_FEW_EVENTS/);
	assert.throws(() => verifyGpuRunV1(run, [profile(events(343), after - 3_600_000)]), /OLDER_THAN_RUN/);
	assert.throws(() => verifyGpuRunV1(run, [profile(events(3)), profile(events(3))]), /AMBIGUOUS/);
	assert.throws(() => verifyGpuRunV1(run, [profile(events(3, 'CPUExecutionProvider'))]), /NOT_EXCLUSIVE/);
	assert.throws(() => verifyGpuRunV1({ ...run, embedRequests: 0 }, [profile(events(3))]), /NO_EMBED_REQUESTS/);
	assert.deepEqual(matchingProfileNamesV1([
		'run-1_2026-11-28_02-00-00_001.json', 'run-10_2026-11-28_02-00-00_001.json',
		'run-1_2026-11-28_02-00-00_001.json.acceptance.json', 'cold-http_2026-11-27_18-41-50_191.json',
	], 'run-1'), ['run-1_2026-11-28_02-00-00_001.json']);
});

test('checkpoint keeps the pending GPU run so a later apply can require acceptance', () => {
	const identity = { manifestSha256: hex('a'), representationId: 'r', modelRevision: 'm' };
	assert.deepEqual(validateCheckpointV1({ ...identity, lastId: 'x', gpuRunPath: '/runs/1.json' }, identity),
		{ lastId: 'x', gpuRunPath: '/runs/1.json' });
});

const unit = (i) => { const v = Array(768).fill(0); v[i] = 1; return v; };
const fakeProbes = (over = {}) => {
	const log = { sleeps: 0, vram: 0, reference: [] };
	return { log, probes: {
		getSlots: async () => [{ is_processing: false }],
		getFreeMiB: async () => { log.vram += 1; return 900; },
		referenceEmbed: async (text) => { log.reference.push(text); return unit(0); },
		sleep: async () => { log.sleeps += 1; },
		...over,
	} };
};

test('guards pause while llama-server is busy and time out if it never frees', async () => {
	const answers = [true, true, false];
	const { probes, log } = fakeProbes({ getSlots: async () => [{ is_processing: answers.shift() }] });
	const guards = createRunGuardsV1(probes);
	await guards.beforeBatch(0);
	assert.equal(log.sleeps, 2);
	assert.equal(guards.stats.busyPauses, 1);
	assert.ok(guards.stats.timingsMs.slotsProbe >= 0);
	assert.ok(guards.stats.timingsMs.vramProbe >= 0);
	const stuck = createRunGuardsV1(fakeProbes({ getSlots: async () => [{ is_processing: true }] }).probes, { busyPollMs: 10, maxBusyWaitMs: 30 });
	await assert.rejects(stuck.beforeBatch(0), /LLAMA_BUSY_TIMEOUT/);
});

test('guards fail closed when a probe cannot answer', async () => {
	for (const [over, expected] of [
		[{ getSlots: async () => { throw new Error('ECONNREFUSED'); } }, /SLOTS_UNAVAILABLE/],
		[{ getSlots: async () => [] }, /SLOTS_UNREADABLE/],
		[{ getSlots: async () => [{}] }, /SLOTS_UNREADABLE/],
		[{ getFreeMiB: async () => Number.NaN }, /VRAM_UNREADABLE/],
	]) await assert.rejects(createRunGuardsV1(fakeProbes(over).probes).beforeBatch(0), expected);
});

test('guards enforce the free-VRAM floor on the sampling interval', async () => {
	const { probes, log } = fakeProbes();
	const guards = createRunGuardsV1(probes);
	for (let i = 0; i < 17; i += 1) await guards.beforeBatch(i);
	assert.equal(log.vram, 3);
	await assert.rejects(createRunGuardsV1(fakeProbes({ getFreeMiB: async () => 499 }).probes).beforeBatch(0), /BELOW_FLOOR/);
	await createRunGuardsV1(fakeProbes({ getFreeMiB: async () => 500 }).probes).beforeBatch(0);
});

test('guards check the longest sampled text against the reference and refuse drift', async () => {
	const { probes, log } = fakeProbes();
	const guards = createRunGuardsV1(probes);
	await guards.checkParity(0, ['a', 'longest', 'bb'], [unit(1), unit(0), unit(1)]);
	assert.deepEqual(log.reference, ['longest']);
	await guards.checkParity(1, ['x'], [unit(5)]);
	assert.equal(guards.stats.parityChecks, 1);
	assert.ok(guards.stats.timingsMs.parityReference >= 0);
	await assert.rejects(guards.checkParity(128, ['x'], [unit(5)]), /PARITY_BELOW_THRESHOLD/);
	await assert.rejects(createRunGuardsV1(fakeProbes({ referenceEmbed: async () => undefined }).probes).checkParity(0, ['x'], [unit(0)]), /REFERENCE_INVALID/);
	assert.ok(Math.abs(cosineV1([1, 1], [2, 2]) - 1) < 1e-12);
});

import {
	persistBatchWithConflictHandlingV1,
	verifyPersistedRecipeRowV1,
	verifyZeroWorkResumeV1,
} from './eg2-reembed-batch-v1.mjs';

test('zero-work resume handles empty manifests and completed checkpoints without GPU runs', async () => {
	const empty = await verifyZeroWorkResumeV1({
		manifestEntries: [],
		pendingEntries: [],
		verifyExistingBatch: async () => { throw new Error('should not query'); },
	});
	assert.equal(empty.zeroWork, true);
	assert.equal(empty.verifiedExisting, 0);
	assert.equal(empty.acceptanceStatus, 'EMPTY_MANIFEST_VERIFIED');

	const entry = { id: 'c1', inputSha256: 'a'.repeat(64) };
	const completed = await verifyZeroWorkResumeV1({
		manifestEntries: [entry],
		pendingEntries: [],
		verifyExistingBatch: async (batch) => {
			for (const item of batch) {
				verifyPersistedRecipeRowV1(item, { target_present: true, input_sha256: 'a'.repeat(64), input_truncated: 'false', vector_dim: 768 });
			}
			return batch.length;
		},
	});
	assert.equal(completed.zeroWork, true);
	assert.equal(completed.verifiedExisting, 1);
	assert.equal(completed.acceptanceStatus, 'ZERO_WORK_RECIPE_VERIFIED');
	await assert.rejects(
		verifyZeroWorkResumeV1({ manifestEntries: [entry], pendingEntries: [], verifyExistingBatch: async () => 0 }),
		/EG2_ZERO_WORK_READBACK_COUNT_MISMATCH/,
	);
});

test('existing row digest mismatch, partial failure, and independent DB conflict handling', async () => {
	const entry1 = { id: 'c1', inputSha256: 'a'.repeat(64) };
	const entry2 = { id: 'c2', inputSha256: 'b'.repeat(64) };
	assert.throws(
		() => verifyPersistedRecipeRowV1(entry1, { target_present: true, input_sha256: 'c'.repeat(64), input_truncated: 'false', vector_dim: 768 }),
		/EG2_EXISTING_RECIPE_INPUT_DIGEST_MISMATCH/,
	);
	assert.throws(
		() => verifyPersistedRecipeRowV1(entry1, { target_present: true, input_sha256: entry1.inputSha256, input_truncated: 'false', vector_dim: 768 }, true),
		/EG2_EXISTING_RECIPE_TRUNCATION_MISMATCH/,
	);

	// Independent DB conflict (ON CONFLICT DO NOTHING returns rowCount 0) + existing row
	const conflictRes = await persistBatchWithConflictHandlingV1({
		items: [{ entry: entry1 }, { entry: entry2 }],
		fetchFreshRows: async () => new Map([[entry1.id, { target_present: true }], [entry2.id, { target_present: false }]]),
		insertRow: async () => 0, // simulated concurrent insert conflict
		readbackBatch: async () => new Map([
			[entry1.id, { target_present: true, input_sha256: 'a'.repeat(64), input_truncated: 'false', vector_dim: 768 }],
			[entry2.id, { target_present: true, input_sha256: 'b'.repeat(64), input_truncated: 'false', vector_dim: 768 }],
		]),
	});
	assert.deepEqual(conflictRes, {
		inserted: 0,
		alreadyPresent: 2,
		dispositions: [
			{ id: 'c1', disposition: 'ALREADY_PRESENT_VERIFIED' },
			{ id: 'c2', disposition: 'ALREADY_PRESENT_VERIFIED' },
		],
	});
	await assert.rejects(
		persistBatchWithConflictHandlingV1({
			items: [{ entry: entry1 }],
			fetchFreshRows: async () => new Map([[entry1.id, { target_present: false }]]),
			insertRow: async () => 0,
			readbackBatch: async () => new Map([[entry1.id, { row_present: true, target_present: false }]]),
		}),
		/EG2_PARITY_REJECTED/,
	);
	await assert.rejects(
		persistBatchWithConflictHandlingV1({
			items: [{ entry: entry1 }],
			fetchFreshRows: async () => new Map([[entry1.id, { target_present: false }]]),
			insertRow: async () => 0,
			readbackBatch: async () => new Map(),
		}),
		/EG2_CONFLICT_REQUIRES_READBACK/,
	);

	// Partial failure during readback throws and fails closed
	await assert.rejects(
		persistBatchWithConflictHandlingV1({
			items: [{ entry: entry1 }, { entry: entry2 }],
			fetchFreshRows: async () => new Map(),
			insertRow: async () => 1,
			readbackBatch: async () => new Map([
				[entry1.id, { target_present: true, input_sha256: 'a'.repeat(64), input_truncated: 'false', vector_dim: 768 }],
			]),
		}),
		/EG2_ZERO_WORK_ROW_MISSING/,
	);
	await assert.rejects(
		persistBatchWithConflictHandlingV1({
			items: [{ entry: entry1 }, { entry: entry2 }],
			fetchFreshRows: async () => new Map([[entry1.id, { target_present: false }], [entry2.id, { target_present: false }]]),
			insertRow: async (item) => { if (item.entry.id === entry2.id) throw new Error('simulated database conflict failure'); return 1; },
			readbackBatch: async () => new Map(),
		}),
		/simulated database conflict failure/,
	);
});

test('authorized fixture insertion and idempotent replay; mid-batch revocation writes zero rows', async () => {
	const { evaluateEg2WriteAuthorityV1, EG2_BINDING_DERIVED_PROVENANCE_V1, EG2_WRITE_OPERATION_SCOPE_V1 } = await import('./eg2-write-authority-guard-v1.mjs');
	const wsRev = 'sha256:' + '1'.repeat(64);
	const srcRev = 'sha256:' + '2'.repeat(64);
	const authority = { status: 'TRUSTED', workspaceRevision: wsRev, source: 'OPERATOR_PIN' };
	let grant = { status: 'GRANTED', actorId: 'op-1', taskId: 'task-1', scope: EG2_WRITE_OPERATION_SCOPE_V1, taskIdentityVerified: true, actorIdentityVerified: true, issuerAuthorityVerified: true, permittedSourceRefs: ['src/a.ts'], expiresAt: '2026-12-31T00:00:00Z' };
	const stored = new Map();
	let insertCalls = 0;

	const runAuthorizedBatch = () => persistBatchWithConflictHandlingV1({
		items: [{ entry: { id: 'id-1', inputSha256: 'a'.repeat(64) }, expectedTruncated: false }],
		fetchFreshRows: async (items) => {
			const out = new Map();
			for (const item of items) {
				const decision = evaluateEg2WriteAuthorityV1({
					workspaceAuthority: authority,
					grant,
					row: { bindingPresent: true, workspaceRevision: wsRev, sourceRevision: srcRev, bindingSourceRevision: srcRev, diskSourceRevision: srcRev, bindingWorkspaceRevision: wsRev, relativePath: 'src/a.ts', contentHash: 'chunk-hash', inputSha256: 'a'.repeat(64), bindingDerivedProof: { verified: true, schema: EG2_BINDING_DERIVED_PROVENANCE_V1, policy: 'EXACT_ADMITTED_BINDING_SOURCE_AND_UNIQUE_CHUNK_BYTES_V1', historicalWorkspaceLabel: wsRev, sourceRef: 'src/a.ts', sourceRevision: srcRev, workspaceRevision: wsRev, bindingChecksum: 'b'.repeat(64), storedChunkHash: 'chunk-hash', inputSha256: 'a'.repeat(64), canonicalAuthority: false, evidenceAdmitted: false } },
					now: '2026-11-29T00:00:00Z',
					actorId: 'op-1',
					taskId: 'task-1',
					requiredScope: EG2_WRITE_OPERATION_SCOPE_V1,
				});
				if (!decision.allowed) throw new Error(`EG2_WRITE_AUTHORITY_REFUSED:${decision.reasons.join(',')}`);
				out.set(item.entry.id, stored.get(item.entry.id) ?? { target_present: false });
			}
			return out;
		},
		insertRow: async (item, current) => {
			if (current?.target_present) return 0;
			insertCalls += 1;
			stored.set(item.entry.id, { target_present: true, input_sha256: item.entry.inputSha256, input_truncated: 'false', vector_dim: 768 });
			return 1;
		},
		readbackBatch: async () => stored,
	});

	// 1) First authorized run inserts 1 row
	const first = await runAuthorizedBatch();
	assert.deepEqual(first, { inserted: 1, alreadyPresent: 0, dispositions: [{ id: 'id-1', disposition: 'INSERTED' }] });
	assert.equal(insertCalls, 1);

	// 2) Idempotent replay inserts 0 additional rows
	const replay = await runAuthorizedBatch();
	assert.deepEqual(replay, { inserted: 0, alreadyPresent: 1, dispositions: [{ id: 'id-1', disposition: 'ALREADY_PRESENT_VERIFIED' }] });
	assert.equal(insertCalls, 1);

	// 3) Revoked grant mid-run refuses before insertRow is called
	grant = { ...grant, status: 'DENIED' };
	await assert.rejects(runAuthorizedBatch, /EG2_WRITE_AUTHORITY_REFUSED:GRANT_NOT_ACTIVE:DENIED/);
	assert.equal(insertCalls, 1);
});

test('an updated halfvec recipe row is classified as FP32_RECOVERED after readback', async () => {
	const item = { entry: { id: 'legacy-halfvec-row', inputSha256: 'd'.repeat(64) }, expectedTruncated: false };
	const result = await persistBatchWithConflictHandlingV1({
		items: [item],
		fetchFreshRows: async () => new Map([[item.entry.id, { row_present: true, target_present: false }]]),
		insertRow: async () => 1,
		readbackBatch: async () => new Map([[item.entry.id, {
			row_present: true, target_present: true, input_sha256: item.entry.inputSha256,
			input_truncated: 'false', vector_dim: 768,
		}]]),
	});
	assert.deepEqual(result.dispositions, [{ id: item.entry.id, disposition: 'FP32_RECOVERED' }]);
	assert.equal(result.inserted, 1);
	assert.equal(result.alreadyPresent, 0);
});

test('run guards detect unexpected llama-server startup and pwsh timeout', async () => {
	let slotsCalls = 0;
	const guards = createRunGuardsV1({
		getSlots: async () => {
			slotsCalls += 1;
			if (slotsCalls === 1) return [{ id: 0, is_processing: false, verifiedStopped: true }];
			// Simulate :8090 unexpectedly starting and busy
			return [{ id: 0, is_processing: true }];
		},
		getFreeMiB: () => 5000,
		referenceEmbed: async () => new Array(768).fill(0.1),
		sleep: async () => {},
		config: { busyPollMs: 1, maxBusyWaitMs: 3 },
	});
	await guards.beforeBatch(0);
	await assert.rejects(() => guards.beforeBatch(8), /EG2_LLAMA_BUSY_TIMEOUT/);
});

test('verified persistence callback runs only after row recipe readback passes', async () => {
	const item = { entry: { id: 'id-verified', inputSha256: 'a'.repeat(64) }, expectedTruncated: false };
	const verified = [];
	const provenance = { __eg2VerifiedContextV1: true, bindingDerivedProof: { verified: true, sourceRevision: 'fresh' } };
	const result = await persistBatchWithConflictHandlingV1({
		items: [item],
		fetchFreshRows: async () => new Map([[item.entry.id, { target_present: false }]]),
		insertRow: async () => 1,
		readbackBatch: async () => new Map([[item.entry.id, { ...provenance, row: { target_present: true, input_sha256: item.entry.inputSha256, input_truncated: 'false', vector_dim: 768, embedding_halfvec_wire_hex: 'abcd' } }]]),
		onVerified: async (verifiedItem, row, verifiedContext) => verified.push({ id: verifiedItem.entry.id, row, verifiedContext }),
	});
	assert.deepEqual(result, { inserted: 1, alreadyPresent: 0, dispositions: [{ id: 'id-verified', disposition: 'INSERTED' }] });
	assert.deepEqual(verified, [{ id: item.entry.id, row: { target_present: true, input_sha256: item.entry.inputSha256, input_truncated: 'false', vector_dim: 768, embedding_halfvec_wire_hex: 'abcd' }, verifiedContext: provenance }]);
	await assert.rejects(() => persistBatchWithConflictHandlingV1({
		items: [item], fetchFreshRows: async () => new Map([[item.entry.id, { target_present: false }]]), insertRow: async () => 1,
		readbackBatch: async () => new Map([[item.entry.id, { target_present: true, input_sha256: 'b'.repeat(64), input_truncated: 'false', vector_dim: 768 }]]),
		onVerified: async () => assert.fail('must not issue provenance callback for mismatched readback'),
	}), /EXISTING_RECIPE_INPUT_DIGEST_MISMATCH/);
});

test('tokenizeInBoundedBatchesV1 chunks 1, 4, 5, 92, 100 texts by maxBatch=4 and preserves order', async () => {
	const { tokenizeInBoundedBatchesV1 } = await import('./eg2-reembed-batch-v1.mjs');
	const cases = [
		{ n: 1, expectedCalls: 1 },
		{ n: 4, expectedCalls: 1 },
		{ n: 5, expectedCalls: 2 },
		{ n: 92, expectedCalls: 23 },
		{ n: 100, expectedCalls: 25 },
	];
	for (const { n, expectedCalls } of cases) {
		const texts = Array.from({ length: n }, (_, i) => `chunk-${i}`);
		const seenSliceSizes = [];
		const result = await tokenizeInBoundedBatchesV1({
			texts,
			maxBatch: 4,
			maxTokens: 512,
			expectedModelId: 'eg2-test-model',
			requestSlice: async (slice) => {
				seenSliceSizes.push(slice.length);
				assert.ok(slice.length >= 1 && slice.length <= 4);
				const counts = slice.map((t) => Number(t.split('-')[1]) + 10);
				return {
					model_id: 'eg2-test-model',
					max_tokens: 512,
					token_counts: counts,
					would_truncate: counts.map((c) => c > 512),
				};
			},
		});
		assert.equal(result.requestCount, expectedCalls);
		assert.equal(seenSliceSizes.length, expectedCalls);
		assert.deepEqual(result.tokenCounts, Array.from({ length: n }, (_, i) => i + 10));
	}
	await assert.rejects(() => tokenizeInBoundedBatchesV1({
		texts: ['a', 'b', 'c'],
		maxBatch: 4,
		maxTokens: 512,
		expectedModelId: 'eg2-test-model',
		requestSlice: async () => ({
			model_id: 'eg2-test-model',
			max_tokens: 512,
			token_counts: [5, 6],
			would_truncate: [false, false],
		}),
	}), /EG2_TOKENIZE_RESPONSE_INVALID/);
});

test('validateWorkerHealthV1 preserves per-process sessionId alongside lease-scoped instanceId', () => {
	const health = validateWorkerHealthV1({
		status: 'ok',
		model_id: 'eg2-model',
		fallback_to_cpu: false,
		fallback_used: false,
		requested_providers: ['NvTensorRTRTXExecutionProvider'],
		providers: ['NvTensorRTRTXExecutionProvider', 'CPUExecutionProvider'],
		max_tokens: 512,
		max_batch: 4,
		max_padded_tokens: 2048,
		ort_version: '1.32.0',
		ep_package_version: '0.5.0',
		trt_rtx_engine_version: '1.7',
		artifacts: { model_file_sha256: 'a'.repeat(64), tokenizer_sha256: 'b'.repeat(64), engines: [{ sha256: 'c'.repeat(64) }] },
		instance_id: 'lease-instance-1',
		session_id: 'proc-session-2',
		ort_profile_prefix: '/tmp/prof',
	}, {
		expectedModelId: 'eg2-model',
		recipe: { ortVersion: '1.32.0', contextModelSha256: 'a'.repeat(64), tokenizerSha256: 'b'.repeat(64), engineSha256: 'c'.repeat(64) },
	});
	assert.equal(health.instanceId, 'lease-instance-1');
	assert.equal(health.sessionId, 'proc-session-2');
});

test('reduceEg2ParentReceiptsV1 enforces N = Nq + Nn + Nu + Nf + Np and rejects duplicates/stale receipts', async () => {
	const { reduceEg2ParentReceiptsV1 } = await import('./eg2-reembed-batch-v1.mjs');
	const parentIds = ['id-1', 'id-2', 'id-3', 'id-4', 'id-5'];
	const parentSha = 'd'.repeat(64);
	const reduced = reduceEg2ParentReceiptsV1({
		parentManifestSha256: parentSha,
		parentEntryIds: parentIds,
		childReceipts: [
			{
				childIndex: 0,
				parentManifestSha256: parentSha,
				rows: [
					{ id: 'id-1', classification: 'QUALIFIED_PRIOR' },
					{ id: 'id-2', classification: 'QUALIFIED_NEW' },
					{ id: 'id-3', classification: 'PERSISTED_UNQUALIFIED' },
					{ id: 'id-4', classification: 'FAILED_RECOVERY' },
				],
			},
		],
	});
	assert.equal(reduced.conserved, true);
	assert.equal(reduced.totalRowsN, 5);
	assert.equal(reduced.qualifiedPriorNq, 1);
	assert.equal(reduced.qualifiedNewNn, 1);
	assert.equal(reduced.persistedUnqualifiedNu, 1);
	assert.equal(reduced.failedRecoveryNf, 1);
	assert.equal(reduced.pendingNp, 1);
	assert.equal(reduced.fullyQualified, false);

	assert.throws(() => reduceEg2ParentReceiptsV1({
		parentManifestSha256: parentSha,
		parentEntryIds: parentIds,
		childReceipts: [
			{ childIndex: 0, parentManifestSha256: parentSha, rows: [{ id: 'id-1', classification: 'QUALIFIED_NEW' }] },
			{ childIndex: 0, parentManifestSha256: parentSha, rows: [{ id: 'id-2', classification: 'QUALIFIED_NEW' }] },
		],
	}), /EG2_DUPLICATE_CHILD_RECEIPT/);

	assert.throws(() => reduceEg2ParentReceiptsV1({
		parentManifestSha256: parentSha,
		parentEntryIds: parentIds,
		childReceipts: [
			{ childIndex: 0, parentManifestSha256: 'e'.repeat(64), rows: [{ id: 'id-1', classification: 'QUALIFIED_NEW' }] },
		],
	}), /EG2_STALE_CHILD_RECEIPT/);
});

test('assertEg2ParentConservationV1 verifies N = Nq + Nn + Nu + Nf + Np for parent session receipts', async () => {
	const { assertEg2ParentConservationV1 } = await import('./eg2-reembed-batch-v1.mjs');
	const ok = assertEg2ParentConservationV1({
		totalRowsN: 1992,
		qualifiedRowsNq: 1892,
		pendingOrPresentNp: 100,
		refusedNf: 0,
	});
	assert.equal(ok.conserved, true);
	assert.throws(() => assertEg2ParentConservationV1({
		totalRowsN: 1992,
		qualifiedRowsNq: 1800,
		pendingOrPresentNp: 100,
		refusedNf: 0,
	}), /EG2_PARENT_CONSERVATION_MISMATCH/);
});


test('parent grant coverage for a mapped entry requires the bound source ref, not the stored path', () => {
	const entry = { id: 'chunk-1', relativePath: 'src/c.ts', boundSourceRef: 'sveltekit-frontend/src/c.ts', chunkContentHash: 'h', inputSha256: 'a'.repeat(64) };
	assert.throws(() => assertEg2ParentGrantSourceCoverageV1({
		grant: { status: 'GRANTED', permittedSourceRefs: ['src/c.ts'] }, entries: [entry],
	}), /EG2_PARENT_GRANT_DOES_NOT_COVER_PARENT_COHORT/);
	assert.doesNotThrow(() => assertEg2ParentGrantSourceCoverageV1({
		grant: { status: 'GRANTED', permittedSourceRefs: ['sveltekit-frontend/src/c.ts'] }, entries: [entry],
	}));
});

test('a manifest entry may declare only the fixed src/ mapping as its bound source ref', () => {
	const parse = (patch) => {
		const bytes = Buffer.from(JSON.stringify({ id: 'chunk-1', relativePath: 'src/c.ts', chunkContentHash: 'h', inputSha256: 'a'.repeat(64), ...patch }) + '\n');
		return parseManifestV1(bytes, { expectedSha256: createHash('sha256').update(bytes).digest('hex'), limit: 10 });
	};
	assert.equal(parse({ boundSourceRef: 'sveltekit-frontend/src/c.ts' }).entries[0].boundSourceRef, 'sveltekit-frontend/src/c.ts');
	for (const patch of [{ boundSourceRef: 'sveltekit-frontend/src/other.ts' }, { boundSourceRef: 'src/c.ts' }, { boundSourceRef: null },
		{ relativePath: 'lib/c.ts', boundSourceRef: 'sveltekit-frontend/lib/c.ts' }]) {
		assert.throws(() => parse(patch), /EG2_MANIFEST_BOUND_SOURCE_REF_INVALID/);
	}
});

test('retitle replaces only the exact source-ref-titled pre-image', async () => {
	const { eg2RetitleRowStateV1 } = await import('./eg2-reembed-batch-v1.mjs');
	const entry = { id: 'x', inputSha256: 'new' };
	assert.equal(eg2RetitleRowStateV1(entry, { row_present: true, input_sha256: 'old' }, 'old'), 'REPLACEABLE');
	assert.equal(eg2RetitleRowStateV1(entry, { row_present: true, input_sha256: 'new' }, 'old'), 'DONE');
	assert.throws(() => eg2RetitleRowStateV1(entry, { row_present: true, input_sha256: 'other' }, 'old'), /PREIMAGE_MISMATCH/);
	assert.throws(() => eg2RetitleRowStateV1(entry, { row_present: false }, 'old'), /ROW_MISSING/);
	assert.throws(() => eg2RetitleRowStateV1(entry, { row_present: true, input_sha256: 'new' }, 'new'), /TITLE_UNCHANGED/);
});
