import { createHash } from 'node:crypto';

export function sha256Hex(bytes) {
	return createHash('sha256').update(bytes).digest('hex');
}

export function assert100RowApplyCohortV1({ limit, manifestEntryCount, checkpointPath, requiredCheckpointPath }) {
	if (limit !== 100) throw new Error('EG2_APPLY_LIMIT_MUST_BE_100');
	if (manifestEntryCount !== 100) throw new Error('EG2_APPLY_MANIFEST_MUST_CONTAIN_EXACTLY_100_ENTRIES');
	if (!checkpointPath || checkpointPath !== requiredCheckpointPath) {
		throw new Error('EG2_APPLY_REQUIRES_DEDICATED_CANARY_CHECKPOINT');
	}
	return { limit, manifestEntryCount, checkpointPath };
}

/** A partial child is valid only as the exact digest-pinned final range of its immutable parent. */
export function assertEg2ParentChildBatchLimitV1({ limit, manifestEntryCount, childEntryCount,
	parent, child, childManifestBytes, sourceEntries }) {
	if (!Number.isSafeInteger(childEntryCount) || childEntryCount < 1 || childEntryCount > 100 ||
		manifestEntryCount !== childEntryCount || limit !== childEntryCount) {
		throw new Error('EG2_PARENT_CHILD_APPLY_SIZE_MISMATCH');
	}
	if (!parent || parent.schema !== 'atlas.eg2-parent-batch-manifest.v1' || !Array.isArray(parent.children) ||
		!child || !Number.isSafeInteger(child.childIndex) || !Buffer.isBuffer(childManifestBytes) || !Array.isArray(sourceEntries)) {
		throw new Error('EG2_PARENT_CHILD_PLAN_BINDING_REQUIRED');
	}
	const index = child.childIndex;
	const expectedOffset = index * 100;
	const expectedCount = Math.min(100, parent.entryCount - expectedOffset);
	const parentChild = parent.children[index];
	if (index < 0 || index >= parent.children.length || !parentChild ||
		(parentChild.entryCount < 100 && index !== parent.children.length - 1) ||
		parentChild.offset !== expectedOffset || parentChild.firstOrdinal !== expectedOffset ||
		parentChild.lastOrdinal !== expectedOffset + expectedCount - 1 || parentChild.entryCount !== expectedCount ||
		child.manifestSha256 !== parentChild.manifestSha256 || child.offset !== parentChild.offset ||
		child.firstOrdinal !== parentChild.firstOrdinal || child.lastOrdinal !== parentChild.lastOrdinal ||
		child.entryCount !== parentChild.entryCount || childManifestBytes.length === 0 ||
		sha256Hex(childManifestBytes) !== parentChild.manifestSha256 || sourceEntries.length !== parent.entryCount) {
		throw new Error('EG2_PARENT_CHILD_PLAN_BINDING_MISMATCH');
	}
	const range = sourceEntries.slice(expectedOffset, expectedOffset + expectedCount);
	if (range.length !== expectedCount || range[0]?.id !== parentChild.firstId || range.at(-1)?.id !== parentChild.lastId ||
		childManifestBytes.toString('utf8') !== `${range.map((entry) => JSON.stringify(entry)).join('\n')}\n`) {
		throw new Error('EG2_PARENT_CHILD_ORDINAL_RANGE_MISMATCH');
	}
	return { limit, manifestEntryCount, childEntryCount, childIndex: index,
		firstOrdinal: expectedOffset, lastOrdinal: expectedOffset + expectedCount - 1 };
}

/** Parent-child resume always re-reads the full child; checkpoint IDs never skip canonical readback. */
export function selectEg2ResumeEntriesV1({ entries, lastId, reconcileAll = false }) {
	if (!Array.isArray(entries) || typeof lastId !== 'string') throw new Error('EG2_RESUME_SELECTION_INPUT_INVALID');
	return reconcileAll ? [...entries] : entries.filter((entry) => entry.id > lastId);
}

export function parseManifestV1(bytes, { expectedSha256, limit }) {
	if (!/^[a-f0-9]{64}$/i.test(String(expectedSha256 ?? ''))) {
		throw new Error('EG2_MANIFEST_SHA256_REQUIRED');
	}
	const manifestSha256 = sha256Hex(bytes);
	if (manifestSha256 !== String(expectedSha256).toLowerCase()) {
		throw new Error('EG2_MANIFEST_SHA256_MISMATCH');
	}
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000) {
		throw new Error('EG2_MANIFEST_LIMIT_INVALID');
	}
	const lines = Buffer.isBuffer(bytes) ? bytes.toString('utf8').split(/\r?\n/) : String(bytes).split(/\r?\n/);
	const entries = [];
	const ids = new Set();
	let previousId = '';
	for (const [index, line] of lines.entries()) {
		if (!line.trim()) continue;
		let item;
		try {
			item = JSON.parse(line);
		} catch {
			throw new Error(`EG2_MANIFEST_JSON_INVALID line=${index + 1}`);
		}
		if (
			typeof item.id !== 'string' || !item.id ||
			typeof item.relativePath !== 'string' || !item.relativePath ||
			typeof item.chunkContentHash !== 'string' || !item.chunkContentHash ||
			!/^[a-f0-9]{64}$/i.test(String(item.inputSha256 ?? ''))
		) {
			throw new Error(`EG2_MANIFEST_ENTRY_INVALID line=${index + 1}`);
		}
		if (Object.hasOwn(item, 'boundSourceRef') &&
			(!item.relativePath.startsWith('src/') || item.boundSourceRef !== `sveltekit-frontend/${item.relativePath}`)) {
			throw new Error(`EG2_MANIFEST_BOUND_SOURCE_REF_INVALID line=${index + 1}`);
		}
		if (ids.has(item.id)) throw new Error(`EG2_MANIFEST_DUPLICATE_ID id=${item.id}`);
		if (previousId && item.id <= previousId) throw new Error(`EG2_MANIFEST_NOT_STRICTLY_SORTED line=${index + 1}`);
		ids.add(item.id);
		previousId = item.id;
		if (entries.length < limit) entries.push(item);
	}
	return { manifestSha256, entries };
}

/** Rebuild the eligible manifest from an exact audit; refused rows remain attached as evidence. */
export function validateEg2ProvenanceCohortV1({ fullManifestBytes, auditBytes, expectedFullManifestSha256,
	expectedAuditSha256, workspaceRevision, qualifiedManifestBytes, expectedQualifiedManifestSha256 }) {
	if (sha256Hex(auditBytes) !== String(expectedAuditSha256 ?? '').replace(/^sha256:/i, '').toLowerCase()) throw new Error('EG2_PROVENANCE_AUDIT_SHA256_MISMATCH');
	const full = parseManifestV1(fullManifestBytes, { expectedSha256: expectedFullManifestSha256, limit: 5001 });
	let audit;
	try { audit = JSON.parse(Buffer.from(auditBytes).toString('utf8')); } catch { throw new Error('EG2_PROVENANCE_AUDIT_JSON_INVALID'); }
	if (audit.schema !== 'atlas.eg2-binding-derived-provenance-audit.v1' ||
		String(audit.manifestSha256).replace(/^sha256:/i, '').toLowerCase() !== full.manifestSha256 ||
		audit.workspaceRevision !== workspaceRevision || audit.checkedRows !== full.entries.length ||
		audit.exactBindingDerivedProofs + audit.refusedRows + audit.duplicateBindingRows !== audit.checkedRows ||
		audit.duplicateBindingRows !== 0 || !Array.isArray(audit.sampleRefused) || audit.sampleRefused.length !== audit.refusedRows) {
		throw new Error('EG2_PROVENANCE_AUDIT_NOT_EXACT_OR_CURRENT');
	}
	const refusedIds = new Set(audit.sampleRefused.map((row) => String(row.id)));
	if (refusedIds.size !== audit.refusedRows || [...refusedIds].some((id) => !full.entries.some((entry) => entry.id === id))) {
		throw new Error('EG2_PROVENANCE_REFUSED_ID_SET_INVALID');
	}
	const eligible = full.entries.filter((entry) => !refusedIds.has(entry.id));
	const rebuiltBytes = Buffer.from(`${eligible.map((entry) => JSON.stringify(entry)).join('\n')}\n`, 'utf8');
	if (eligible.length !== audit.exactBindingDerivedProofs || !Buffer.from(qualifiedManifestBytes).equals(rebuiltBytes) ||
		sha256Hex(qualifiedManifestBytes) !== String(expectedQualifiedManifestSha256 ?? '').replace(/^sha256:/i, '').toLowerCase()) {
		throw new Error('EG2_PROVENANCE_QUALIFIED_MANIFEST_MISMATCH');
	}
	return { fullManifestSha256: full.manifestSha256, auditSha256: sha256Hex(auditBytes), qualifiedManifestSha256: sha256Hex(qualifiedManifestBytes),
		requestedRows: full.entries.length, qualifiedRows: eligible.length, refusedRows: audit.refusedRows,
		refused: audit.sampleRefused };
}

const EG2_PARENT_CHILD_SIZE_V1 = 100;
const SHA256_REVISION = /^sha256:[a-f0-9]{64}$/i;

/** Build an immutable parent/child plan. It is a proposal until current source admission and task grant bind it. */
export function buildEg2ParentBatchPlanV1({
	manifestBytes,
	expectedManifestSha256,
	parentId,
	taskId,
	workspaceRevision,
	sourceAdmissionReceiptSha256 = null,
	provenanceAuditSha256 = null,
	provenanceManifestSha256 = null,
	refusedRowCount = 0,
	representationId,
	modelRevision,
	compileReceiptSha256,
	childSize = EG2_PARENT_CHILD_SIZE_V1,
}) {
	if (!Buffer.isBuffer(manifestBytes) && !(manifestBytes instanceof Uint8Array)) throw new Error('EG2_PARENT_MANIFEST_BYTES_REQUIRED');
	const parsed = parseManifestV1(manifestBytes, { expectedSha256: expectedManifestSha256, limit: 5001 });
	if (parsed.entries.length < 1 || parsed.entries.length > 5000) throw new Error('EG2_PARENT_ROW_COUNT_OUT_OF_RANGE');
	if (childSize !== EG2_PARENT_CHILD_SIZE_V1) throw new Error('EG2_PARENT_CHILD_SIZE_MUST_BE_100');
	if (!/^[a-f0-9-]{16,128}$/i.test(String(parentId ?? ''))) throw new Error('EG2_PARENT_ID_INVALID');
	if (typeof taskId !== 'string' || !taskId.trim()) throw new Error('EG2_PARENT_TASK_ID_REQUIRED');
	if (!SHA256_REVISION.test(String(workspaceRevision ?? ''))) throw new Error('EG2_PARENT_WORKSPACE_REVISION_INVALID');
	if (sourceAdmissionReceiptSha256 !== null && !/^[a-f0-9]{64}$/i.test(sourceAdmissionReceiptSha256)) throw new Error('EG2_PARENT_ADMISSION_RECEIPT_SHA256_INVALID');
	if (provenanceAuditSha256 !== null && !/^[a-f0-9]{64}$/i.test(provenanceAuditSha256)) throw new Error('EG2_PARENT_PROVENANCE_AUDIT_SHA256_INVALID');
	if (provenanceManifestSha256 !== null && !/^[a-f0-9]{64}$/i.test(provenanceManifestSha256)) throw new Error('EG2_PARENT_PROVENANCE_MANIFEST_SHA256_INVALID');
	if (!Number.isSafeInteger(refusedRowCount) || refusedRowCount < 0) throw new Error('EG2_PARENT_REFUSED_ROW_COUNT_INVALID');
	if (typeof representationId !== 'string' || !representationId.trim() || typeof modelRevision !== 'string' || !modelRevision.trim()) {
		throw new Error('EG2_PARENT_REPRESENTATION_IDENTITY_REQUIRED');
	}
	if (!/^[a-f0-9]{64}$/i.test(String(compileReceiptSha256 ?? ''))) throw new Error('EG2_PARENT_COMPILE_RECEIPT_SHA256_INVALID');
	const childManifests = [];
	for (let offset = 0, childIndex = 0; offset < parsed.entries.length; offset += childSize, childIndex += 1) {
		const entries = parsed.entries.slice(offset, offset + childSize);
		const childBytes = Buffer.from(`${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`, 'utf8');
		childManifests.push({
			childIndex,
			offset,
			firstOrdinal: offset,
			lastOrdinal: offset + entries.length - 1,
			entryCount: entries.length,
			firstId: entries[0].id,
			lastId: entries.at(-1).id,
			path: `children/child-${String(childIndex).padStart(3, '0')}.ndjson`,
			manifestSha256: sha256Hex(childBytes),
			bytes: childBytes,
		});
	}
	const body = {
		schema: 'atlas.eg2-parent-batch-manifest.v1',
		parentId,
		status: sourceAdmissionReceiptSha256 ? 'CANDIDATE_REQUIRES_CURRENT_AUTHORITY' : 'PROPOSAL_ONLY',
		createdAt: new Date().toISOString(),
		taskId,
		workspaceRevision,
		sourceAdmissionReceiptSha256,
		provenanceAuditSha256,
		provenanceManifestSha256,
		refusedRowCount,
		sourceManifestSha256: `sha256:${parsed.manifestSha256}`,
		compileReceiptSha256: String(compileReceiptSha256).toLowerCase(),
		representationId,
		modelRevision,
		writeTarget: 'public.codebase_chunk_eg2_embeddings',
		entryCount: parsed.entries.length,
		childSize,
		children: childManifests.map(({ bytes: _bytes, ...child }) => child),
		canonicalAuthority: false,
		writesPerformed: false,
	};
	return {
		parent: body,
		parentBytes: Buffer.from(`${JSON.stringify(body, null, 2)}\n`, 'utf8'),
		parentSha256: sha256Hex(Buffer.from(`${JSON.stringify(body, null, 2)}\n`, 'utf8')),
		childManifests,
	};
}

/** Validate all parent and child bytes before a child can be associated with an apply request. */
export function validateEg2ParentBatchPlanV1({ parentBytes, expectedParentSha256, sourceManifestBytes, childBytesByIndex }) {
	if (!Buffer.isBuffer(parentBytes) && !(parentBytes instanceof Uint8Array)) throw new Error('EG2_PARENT_BYTES_REQUIRED');
	if (sha256Hex(parentBytes) !== String(expectedParentSha256 ?? '').replace(/^sha256:/i, '').toLowerCase()) {
		throw new Error('EG2_PARENT_SHA256_MISMATCH');
	}
	let parent;
	try { parent = JSON.parse(Buffer.from(parentBytes).toString('utf8')); } catch { throw new Error('EG2_PARENT_JSON_INVALID'); }
	if (parent?.schema !== 'atlas.eg2-parent-batch-manifest.v1' || parent.canonicalAuthority !== false || parent.writesPerformed !== false) {
		throw new Error('EG2_PARENT_SCHEMA_OR_AUTHORITY_INVALID');
	}
	const sourceHash = sha256Hex(sourceManifestBytes);
	if (parent.sourceManifestSha256 !== `sha256:${sourceHash}`) throw new Error('EG2_PARENT_SOURCE_MANIFEST_MISMATCH');
	const source = parseManifestV1(sourceManifestBytes, { expectedSha256: sourceHash, limit: 5001 });
	if (source.entries.length !== parent.entryCount || source.entries.length < 1 || source.entries.length > 5000 ||
		parent.childSize !== EG2_PARENT_CHILD_SIZE_V1 || !Array.isArray(parent.children)) {
		throw new Error('EG2_PARENT_COUNTS_INVALID');
	}
	if (parent.children.length !== Math.ceil(parent.entryCount / EG2_PARENT_CHILD_SIZE_V1) || childBytesByIndex.size !== parent.children.length) {
		throw new Error('EG2_PARENT_CHILD_COVERAGE_INVALID');
	}
	for (let childIndex = 0; childIndex < parent.children.length; childIndex += 1) {
		const child = parent.children[childIndex];
		const offset = childIndex * EG2_PARENT_CHILD_SIZE_V1;
		const expectedEntries = source.entries.slice(offset, offset + EG2_PARENT_CHILD_SIZE_V1);
		const childBytes = childBytesByIndex.get(childIndex);
		if (!childBytes || sha256Hex(childBytes) !== child.manifestSha256 || child.offset !== offset ||
			child.childIndex !== childIndex || child.firstOrdinal !== offset ||
			child.lastOrdinal !== offset + expectedEntries.length - 1 || child.entryCount !== expectedEntries.length ||
			child.firstId !== expectedEntries[0]?.id || child.lastId !== expectedEntries.at(-1)?.id) {
			throw new Error(`EG2_PARENT_CHILD_IDENTITY_INVALID:${childIndex}`);
		}
		const expectedBytes = Buffer.from(`${expectedEntries.map((entry) => JSON.stringify(entry)).join('\n')}\n`, 'utf8');
		if (!Buffer.from(childBytes).equals(expectedBytes)) throw new Error(`EG2_PARENT_CHILD_CONTENT_MISMATCH:${childIndex}`);
	}
	return { parent, parentSha256: sha256Hex(parentBytes), sourceManifestSha256: sourceHash,
		entryCount: source.entries.length, sourceEntries: source.entries };
}

/** Validate the explicit E7 bulk gate while leaving the exact-100 canary guard unchanged. */
export function assertEg2ParentBatchApplyV1({ parent, expectedParentSha256, taskId, workspaceRevision,
	representationId, modelRevision, childIndex, canaryAcceptance, canaryRun }) {
	if (!parent || parent.schema !== 'atlas.eg2-parent-batch-manifest.v1' || parent.canonicalAuthority !== false || parent.writesPerformed !== false) {
		throw new Error('EG2_PARENT_APPLY_PARENT_INVALID');
	}
	if (sha256Hex(Buffer.from(`${JSON.stringify(parent, null, 2)}\n`, 'utf8')) !== String(expectedParentSha256 ?? '').replace(/^sha256:/i, '').toLowerCase()) {
		throw new Error('EG2_PARENT_APPLY_DIGEST_MISMATCH');
	}
	if (parent.status !== 'CANDIDATE_REQUIRES_CURRENT_AUTHORITY' || !SHA256_REVISION.test(parent.workspaceRevision) ||
		!parent.sourceAdmissionReceiptSha256 || !/^[a-f0-9]{64}$/i.test(String(parent.provenanceAuditSha256 ?? '')) ||
		!/^[a-f0-9]{64}$/i.test(String(parent.provenanceManifestSha256 ?? '')) || !Number.isSafeInteger(parent.refusedRowCount)) {
		throw new Error('EG2_PARENT_CURRENT_ADMISSION_REQUIRED');
	}
	if (parent.taskId !== taskId || parent.workspaceRevision !== workspaceRevision) throw new Error('EG2_PARENT_TASK_OR_WORKSPACE_MISMATCH');
	if (parent.representationId !== representationId || parent.modelRevision !== modelRevision) throw new Error('EG2_PARENT_REPRESENTATION_MISMATCH');
	if (parent.entryCount < 1 || parent.entryCount > 5000 || parent.childSize !== 100 || !Array.isArray(parent.children)) {
		throw new Error('EG2_PARENT_SIZE_OR_CHILD_PLAN_INVALID');
	}
	if (!Number.isSafeInteger(childIndex) || childIndex < 0 || childIndex >= parent.children.length) throw new Error('EG2_PARENT_CHILD_INDEX_INVALID');
	const child = parent.children[childIndex];
	const expectedOffset = childIndex * 100;
	const expectedCount = Math.min(100, parent.entryCount - expectedOffset);
	if (child.childIndex !== childIndex || child.offset !== expectedOffset || child.firstOrdinal !== expectedOffset ||
		child.lastOrdinal !== expectedOffset + expectedCount - 1 || child.entryCount !== expectedCount ||
		child.entryCount < 1 || child.entryCount > 100 || (child.entryCount < 100 && childIndex !== parent.children.length - 1)) {
		throw new Error('EG2_PARENT_CHILD_DESCRIPTOR_INVALID');
	}
	if (childIndex === 0 && child.entryCount !== 100) throw new Error('EG2_PARENT_FIRST_CHILD_MUST_BE_100_ROW_CANARY');
	if (childIndex > 0 && (!canaryAcceptance || canaryAcceptance.schema !== 'atlas.eg2-gpu-run-acceptance.v1' || canaryAcceptance.status !== 'ACCEPTED' ||
		!canaryRun || canaryAcceptance.runSha256 !== sha256Hex(canaryRun.bytes) || canaryRun.mode !== 'APPLY' || canaryRun.insertedRows !== 100 ||
		canaryRun.representationId !== representationId || canaryRun.modelRevision !== modelRevision || canaryRun.workspaceRevision !== workspaceRevision ||
		canaryRun.parentManifestSha256 !== String(expectedParentSha256).replace(/^sha256:/i, '').toLowerCase() || canaryRun.childIndex !== 0)) {
		throw new Error('EG2_PARENT_REQUIRES_ACCEPTED_MATCHING_100_ROW_CANARY');
	}
	return { parentSha256: String(expectedParentSha256).replace(/^sha256:/i, '').toLowerCase(), child, childIndex };
}

/** The source ref an entry's file is read, titled and granted under. `relativePath` stays the stored chunk path. */
export function eg2EntrySourceRefV1(entry) {
	return entry.boundSourceRef ?? entry.relativePath;
}

/** Existing task grants authorize exact source refs. Require full parent coverage before any child write. */
export function assertEg2ParentGrantSourceCoverageV1({ grant, entries }) {
	if (!grant || grant.status !== 'GRANTED' || !Array.isArray(grant.permittedSourceRefs) || !Array.isArray(entries) || entries.length < 1) {
		throw new Error('EG2_PARENT_GRANT_SOURCE_SCOPE_INVALID');
	}
	const permitted = new Set(grant.permittedSourceRefs);
	const required = new Set(entries.map(eg2EntrySourceRefV1));
	if ([...required].some((sourceRef) => !permitted.has(sourceRef))) throw new Error('EG2_PARENT_GRANT_DOES_NOT_COVER_PARENT_COHORT');
	return { requiredSourceCount: required.size, permittedSourceCount: permitted.size };
}

/** Reconcile committed PG rows with the immutable child before advancing its checkpoint. */
export function reconcileEg2ChildReadbackV1({ parentSha256, child, entries, committedRows, checkpoint,
	representationId, modelRevision }) {
	const normalizedParent = String(parentSha256 ?? '').replace(/^sha256:/i, '').toLowerCase();
	if (!/^[a-f0-9]{64}$/.test(normalizedParent) || !child?.manifestSha256 || !Array.isArray(entries) || entries.length !== child.entryCount) {
		throw new Error('EG2_CHILD_RECONCILIATION_INPUT_INVALID');
	}
	if (checkpoint && (checkpoint.parentManifestSha256 !== normalizedParent || checkpoint.childManifestSha256 !== child.manifestSha256 ||
		checkpoint.childIndex !== child.childIndex || checkpoint.status !== 'COMMITTED')) throw new Error('EG2_CHILD_CHECKPOINT_IDENTITY_MISMATCH');
	const rows = new Map();
	for (const row of committedRows ?? []) {
		const id = String(row.source_id ?? row.id ?? '');
		if (!id || rows.has(id)) throw new Error('EG2_CHILD_READBACK_DUPLICATE_OR_EMPTY_ID');
		rows.set(id, row);
	}
	const pending = [];
	let compatibleExisting = 0;
	for (const entry of entries) {
		const row = rows.get(entry.id);
		if (!row) { pending.push(entry); continue; }
		if (row.input_sha256 !== entry.inputSha256 || row.representation_id !== representationId ||
			row.model_revision !== modelRevision || Number(row.vector_dim ?? 768) !== 768) {
			throw new Error(`EG2_CHILD_READBACK_IDENTITY_CONFLICT:${entry.id}`);
		}
		compatibleExisting += 1;
	}
	for (const id of rows.keys()) if (!entries.some((entry) => entry.id === id)) throw new Error(`EG2_CHILD_READBACK_EXTRA_ID:${id}`);
	if (checkpoint && pending.length > 0) throw new Error('EG2_CHILD_CHECKPOINT_AHEAD_OF_READBACK');
	return {
		compatibleExisting,
		pending,
		childCommitted: pending.length === 0,
		recoveredCommitBeforeCheckpoint: !checkpoint && pending.length === 0,
		checkpoint: pending.length === 0 ? {
			parentManifestSha256: normalizedParent,
			childManifestSha256: child.manifestSha256,
			childIndex: child.childIndex,
			lastId: child.lastId,
			status: 'COMMITTED',
			verifiedRows: compatibleExisting,
		} : null,
	};
}

export function validateManifestSourceRowV1(entry, row, formattedInputSha256) {
	if (!row) throw new Error(`EG2_SOURCE_ROW_MISSING id=${entry.id}`);
	if (String(row.id) !== entry.id) throw new Error(`EG2_SOURCE_ID_MISMATCH id=${entry.id}`);
	if (String(row.relative_path) !== entry.relativePath) throw new Error(`EG2_SOURCE_PATH_CHANGED id=${entry.id}`);
	if (String(row.content_hash ?? '') !== entry.chunkContentHash) {
		throw new Error(`EG2_SOURCE_HASH_CHANGED id=${entry.id}`);
	}
	if (formattedInputSha256 !== entry.inputSha256) {
		throw new Error(`EG2_INPUT_SHA256_MISMATCH id=${entry.id}`);
	}
}

/**
 * Retitle mode replaces a stored vector only when its recorded input digest is exactly the
 * source-ref-titled one. Anything else is refused, so an unknown pre-image is never overwritten.
 */
export function eg2RetitleRowStateV1(entry, row, previousInputSha256) {
	if (!row?.row_present) throw new Error(`EG2_RETITLE_ROW_MISSING id=${entry.id}`);
	if (previousInputSha256 === entry.inputSha256) throw new Error(`EG2_RETITLE_TITLE_UNCHANGED id=${entry.id}`);
	if (row.input_sha256 === entry.inputSha256) return 'DONE';
	if (row.input_sha256 === previousInputSha256) return 'REPLACEABLE';
	throw new Error(`EG2_RETITLE_PREIMAGE_MISMATCH id=${entry.id}`);
}

export function validateTokenizeResponseV1(payload, count, expectedMaxTokens = 512) {
	if (
		!payload || typeof payload.model_id !== 'string' || !payload.model_id ||
		payload.max_tokens !== expectedMaxTokens ||
		!Array.isArray(payload.token_counts) || payload.token_counts.length !== count ||
		!Array.isArray(payload.would_truncate) || payload.would_truncate.length !== count
	) throw new Error('EG2_TOKENIZE_RESPONSE_INVALID');
	for (let i = 0; i < count; i += 1) {
		if (!Number.isSafeInteger(payload.token_counts[i]) || payload.token_counts[i] < 0 ||
			typeof payload.would_truncate[i] !== 'boolean' ||
			payload.would_truncate[i] !== (payload.token_counts[i] > payload.max_tokens)) {
			throw new Error(`EG2_TOKENIZE_ITEM_INVALID index=${i}`);
		}
	}
	return { modelId: payload.model_id, tokenCounts: payload.token_counts, wouldTruncate: payload.would_truncate };
}

export function validateEmbeddingResponseV1(payload, count, expectedTruncation, expectedMaxTokens = 512) {
	if (
		!payload || typeof payload.model_id !== 'string' ||
		payload.count !== count || payload.max_tokens !== expectedMaxTokens ||
		!Array.isArray(payload.dims) || payload.dims.length !== 1 || payload.dims[0] !== 768 ||
		!Array.isArray(payload.truncated_indices) ||
		payload.truncated_count !== payload.truncated_indices.length ||
		payload.truncated_count !== expectedTruncation.filter(Boolean).length
	) throw new Error('EG2_EMBED_RESPONSE_INVALID');
	const actualTruncated = new Set(payload.truncated_indices);
	if (actualTruncated.size !== payload.truncated_indices.length ||
		payload.truncated_indices.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= count)) {
		throw new Error('EG2_EMBED_TRUNCATION_INDICES_INVALID');
	}
	for (let i = 0; i < count; i += 1) {
		if (actualTruncated.has(i) !== expectedTruncation[i]) {
			throw new Error(`EG2_EMBED_TRUNCATION_MISMATCH index=${i}`);
		}
	}
	const vectors = payload.embeddings?.['768'];
	if (!Array.isArray(vectors) || vectors.length !== count) throw new Error('EG2_EMBED_VECTORS_MISSING');
	return vectors.map((vector, index) => {
		if (!Array.isArray(vector) || vector.length !== 768 ||
			vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
			throw new Error(`EG2_EMBED_VECTOR_INVALID index=${index}`);
		}
		const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
		if (!Number.isFinite(norm) || norm < 0.98 || norm > 1.02) {
			throw new Error(`EG2_EMBED_VECTOR_NOT_UNIT_NORMALIZED index=${index}`);
		}
		return vector;
	});
}

/** Decode the strict ARPC/MessagePack float32 response returned by `/embed` when requested. */
export function validateBinaryEmbeddingResponseV1(packet, count, expectedTruncation, expectedInputSha256, decodeMessagePack, expectedMaxTokens = 512) {
	if (!(packet instanceof Uint8Array) || typeof decodeMessagePack !== 'function') {
		throw new Error('EG2_BINARY_RESPONSE_INPUT_INVALID');
	}
	if (!Array.isArray(expectedInputSha256) || expectedInputSha256.length !== count ||
		expectedInputSha256.some((digest) => !/^[a-f0-9]{64}$/i.test(String(digest)))) {
		throw new Error('EG2_BINARY_RESPONSE_EXPECTED_INPUTS_INVALID');
	}
	if (packet.byteLength < 42) throw new Error('EG2_BINARY_RESPONSE_TRUNCATED');
	if (packet[0] !== 0x41 || packet[1] !== 0x52 || packet[2] !== 0x50 || packet[3] !== 0x43) {
		throw new Error('EG2_BINARY_RESPONSE_MAGIC_INVALID');
	}
	const header = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
	if (header.getUint8(4) !== 1 || header.getUint8(5) !== 1) throw new Error('EG2_BINARY_RESPONSE_CODEC_INVALID');
	const bodyLength = header.getUint32(6, true);
	if (packet.byteLength !== 10 + bodyLength + 32) throw new Error('EG2_BINARY_RESPONSE_LENGTH_INVALID');
	const body = packet.subarray(10, 10 + bodyLength);
	const expectedDigest = packet.subarray(10 + bodyLength);
	const actualDigest = createHash('sha256').update(body).digest();
	if (!actualDigest.equals(Buffer.from(expectedDigest))) throw new Error('EG2_BINARY_RESPONSE_CHECKSUM_MISMATCH');
	let payload;
	try {
		payload = decodeMessagePack(body);
	} catch (error) {
		throw new Error(`EG2_BINARY_RESPONSE_MSGPACK_INVALID:${error instanceof Error ? error.message : String(error)}`);
	}
	if (!payload || payload.schema !== 'atlas.eg2-embed-binary-response.v1' ||
		!Array.isArray(payload.dims) || payload.dims.length !== 1 || payload.dims[0] !== 768 ||
		!Array.isArray(payload.input_sha256) || payload.input_sha256.length !== count ||
		payload.input_sha256.some((digest, index) => digest !== expectedInputSha256[index])) {
		throw new Error('EG2_BINARY_RESPONSE_CONTRACT_INVALID');
	}
	const tensor = payload.embeddings?.['768'];
	if (!tensor || tensor.dtype !== 'float32' || tensor.byte_order !== 'little' ||
		tensor.row_order !== 'request_order' || !Array.isArray(tensor.shape) ||
		tensor.shape.length !== 2 || tensor.shape[0] !== count || tensor.shape[1] !== 768 ||
		!(tensor.data instanceof Uint8Array) || tensor.byte_length !== count * 768 * 4 ||
		tensor.data.byteLength !== tensor.byte_length ||
		tensor.sha256 !== createHash('sha256').update(tensor.data).digest('hex')) {
		throw new Error('EG2_BINARY_RESPONSE_TENSOR_INVALID');
	}
	const tensorView = new DataView(tensor.data.buffer, tensor.data.byteOffset, tensor.data.byteLength);
	const vectors = Array.from({ length: count }, (_, row) =>
		Array.from({ length: 768 }, (_, col) => tensorView.getFloat32((row * 768 + col) * 4, true)));
	const jsonCompatible = { ...payload, embeddings: { '768': vectors } };
	return {
		payload: jsonCompatible,
		vectors: validateEmbeddingResponseV1(jsonCompatible, count, expectedTruncation, expectedMaxTokens),
	};
}

/** Parse the existing JSON default or the opt-in ARPC body after HTTP content negotiation. */
export function decodeEmbeddingHttpBodyV1({ format, body, count, expectedTruncation, expectedInputSha256, decodeMessagePack, expectedMaxTokens = 512 }) {
	if (!(body instanceof Uint8Array) || !Number.isSafeInteger(count) || count < 1) {
		throw new Error('EG2_HTTP_EMBED_BODY_INVALID');
	}
	if (format === 'ARPC_MSGPACK_FLOAT32_LE_V1') {
		return validateBinaryEmbeddingResponseV1(body, count, expectedTruncation, expectedInputSha256, decodeMessagePack, expectedMaxTokens);
	}
	if (format !== 'JSON') throw new Error('EG2_HTTP_EMBED_FORMAT_UNSUPPORTED');
	let payload;
	try {
		payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
	} catch (error) {
		throw new Error(`EG2_JSON_RESPONSE_INVALID:${error instanceof Error ? error.message : String(error)}`);
	}
	if (!Array.isArray(expectedInputSha256) || expectedInputSha256.length !== count ||
		expectedInputSha256.some((digest) => !/^[a-f0-9]{64}$/i.test(String(digest)))) {
		throw new Error('EG2_JSON_RESPONSE_EXPECTED_INPUTS_INVALID');
	}
	if (!Array.isArray(payload?.input_sha256) || payload.input_sha256.length !== count ||
		payload.input_sha256.some((digest, index) => digest !== expectedInputSha256[index])) {
		throw new Error('EG2_JSON_RESPONSE_INPUT_SHA256_MISMATCH');
	}
	return {
		payload,
		vectors: validateEmbeddingResponseV1(payload, count, expectedTruncation, expectedMaxTokens),
	};
}

/**
 * Greedily batch consecutive inputs under the worker's real context, batch, and padded-token limits.
 * Order is preserved so manifest/checkpoint identity never depends on sorting by token length.
 */
export function planAdaptiveTokenBatchesV1(tokenCounts, { maxTokens = 512, maxBatch = 8, maxPaddedTokens = 4096 } = {}) {
	if (!Array.isArray(tokenCounts) || tokenCounts.length === 0) throw new Error('EG2_ADAPTIVE_BATCH_TOKEN_COUNTS_REQUIRED');
	if (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 8192 ||
		!Number.isSafeInteger(maxBatch) || maxBatch < 1 || maxBatch > 32 ||
		!Number.isSafeInteger(maxPaddedTokens) || maxPaddedTokens < 1) {
		throw new Error('EG2_ADAPTIVE_BATCH_LIMITS_INVALID');
	}
	const effective = tokenCounts.map((count, index) => {
		if (!Number.isSafeInteger(count) || count < 0) throw new Error(`EG2_ADAPTIVE_BATCH_TOKEN_COUNT_INVALID index=${index}`);
		return Math.min(count, maxTokens);
	});
	const batches = [];
	let start = 0;
	while (start < effective.length) {
		let end = start;
		let maxEffectiveTokens = 0;
		while (end < effective.length && end - start < maxBatch) {
			const nextMax = Math.max(maxEffectiveTokens, effective[end]);
			const nextSize = end - start + 1;
			const paddedTokens = nextSize * nextMax;
			if (paddedTokens > maxPaddedTokens) break;
			maxEffectiveTokens = nextMax;
			end += 1;
		}
		if (end === start) throw new Error(`EG2_ADAPTIVE_BATCH_ITEM_EXCEEDS_PADDED_BUDGET index=${start}`);
		batches.push({ start, end, count: end - start, maxEffectiveTokens, paddedTokens: (end - start) * maxEffectiveTokens });
		start = end;
	}
	return batches;
}

export function validateCheckpointV1(checkpoint, identity) {
	if (!checkpoint) return { lastId: '' };
	if (checkpoint.manifestSha256 !== identity.manifestSha256 ||
		checkpoint.representationId !== identity.representationId ||
		checkpoint.modelRevision !== identity.modelRevision ||
		(identity.parentManifestSha256 && checkpoint.parentManifestSha256 !== identity.parentManifestSha256) ||
		(identity.childIndex !== undefined && checkpoint.childIndex !== identity.childIndex) ||
		(identity.childManifestSha256 && checkpoint.childManifestSha256 !== identity.childManifestSha256) ||
		(identity.parentManifestSha256 && checkpoint.status !== 'COMMITTED') ||
		typeof checkpoint.lastId !== 'string') {
		throw new Error('EG2_CHECKPOINT_IDENTITY_MISMATCH');
	}
	return {
		lastId: checkpoint.lastId,
		...(checkpoint.parentManifestSha256 ? { parentManifestSha256: checkpoint.parentManifestSha256 } : {}),
		...(Number.isSafeInteger(checkpoint.childIndex) ? { childIndex: checkpoint.childIndex } : {}),
		...(typeof checkpoint.gpuRunPath === 'string' ? { gpuRunPath: checkpoint.gpuRunPath } : {}),
	};
}

export function validateExecutionProfileV1(bytes, expectedSha256) {
	if (!/^[a-f0-9]{64}$/i.test(String(expectedSha256 ?? ''))) {
		throw new Error('EG2_GPU_PROFILE_SHA256_REQUIRED');
	}
	const profileSha256 = sha256Hex(bytes);
	if (profileSha256 !== String(expectedSha256).toLowerCase()) {
		throw new Error('EG2_GPU_PROFILE_SHA256_MISMATCH');
	}
	let events;
	try {
		events = JSON.parse(Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes));
	} catch {
		throw new Error('EG2_GPU_PROFILE_JSON_INVALID');
	}
	if (!Array.isArray(events)) throw new Error('EG2_GPU_PROFILE_EVENTS_INVALID');
	const nodeEvents = events.filter((event) => event?.cat === 'Node');
	const providers = nodeEvents.map((event) => event?.args?.provider).filter((provider) => typeof provider === 'string');
	const counts = Object.fromEntries([...new Set(providers)].map((provider) => [provider, providers.filter((item) => item === provider).length]));
	if (!nodeEvents.length || providers.length !== nodeEvents.length ||
		(counts.NvTensorRTRTXExecutionProvider ?? 0) < 1 ||
		Object.keys(counts).some((provider) => provider !== 'NvTensorRTRTXExecutionProvider')) {
		throw new Error(`EG2_GPU_PROFILE_NOT_EXCLUSIVE_TENSORRT_RTX nodeEvents=${nodeEvents.length} providers=${JSON.stringify(counts)}`);
	}
	return { profileSha256, nodeEvents: nodeEvents.length, providerEvents: counts };
}

const TRT_EP = 'NvTensorRTRTXExecutionProvider';
const SHA256_HEX = /^[a-f0-9]{64}$/;

/** The recipe (and so the stored model revision) comes only from a checksum-pinned passing compile receipt. */
export function recipeFromCompileReceiptV1(bytes, expectedSha256) {
	const receiptSha256 = sha256Hex(bytes);
	if (receiptSha256 !== String(expectedSha256 ?? '').toLowerCase()) throw new Error('EG2_COMPILE_RECEIPT_SHA256_MISMATCH');
	const receipt = JSON.parse(Buffer.from(bytes).toString('utf8'));
	if (receipt.schema !== 'atlas.eg2-rtx-ep-context.v1' || receipt.status !== 'PASS') {
		throw new Error('EG2_COMPILE_RECEIPT_NOT_PASSING');
	}
	const artifacts = Array.isArray(receipt.artifacts) ? receipt.artifacts : [];
	const context = artifacts.filter((a) => a.path === 'model_trt_ctx.onnx');
	const engines = artifacts.filter((a) => String(a.path).endsWith('.engine'));
	const fields = {
		sourceGraphSha256: receipt.source?.sha256,
		weightsSha256: receipt.weightsSha256,
		tokenizerSha256: receipt.tokenizerSha256,
		contextModelSha256: context.length === 1 ? context[0].sha256 : undefined,
		engineSha256: engines.length === 1 ? engines[0].sha256 : undefined,
	};
	for (const [name, value] of Object.entries(fields)) {
		if (!SHA256_HEX.test(String(value ?? ''))) throw new Error(`EG2_COMPILE_RECEIPT_FIELD_INVALID ${name}`);
	}
	if (typeof receipt.source?.path !== 'string' || typeof receipt.ortVersion !== 'string') {
		throw new Error('EG2_COMPILE_RECEIPT_FIELD_INVALID source.path/ortVersion');
	}
	return {
		...fields,
		sourceGraphPath: receipt.source.path,
		ortVersion: receipt.ortVersion,
		receiptSha256,
		modelRevision: `eg2-trt-epcontext@sha256:${sha256Hex(JSON.stringify(fields))}`,
	};
}

export function validateWorkerHealthV1(health, { expectedModelId, recipe, expectedMaxTokens = 512 }) {
	if (health?.status !== 'ok' || !expectedModelId || health.model_id !== expectedModelId) {
		throw new Error('EG2_WORKER_MODEL_IDENTITY_UNVERIFIED');
	}
	if (health.fallback_to_cpu !== false) throw new Error('EG2_WORKER_CPU_FALLBACK_NOT_DISABLED');
	const requested = Array.isArray(health.requested_providers) ? health.requested_providers : [];
	const providers = Array.isArray(health.providers) ? health.providers : [];
	// ORT lists CPU in session providers even in strict mode, so only the requested list must be exclusive.
	if (requested.length !== 1 || requested[0] !== TRT_EP || providers[0] !== TRT_EP || health.fallback_used !== false) {
		throw new Error('EG2_WORKER_TENSORRT_RTX_NOT_ADMITTED');
	}
	if (health.max_tokens !== expectedMaxTokens || !Number.isSafeInteger(health.max_batch) || health.max_batch < 1 ||
		!Number.isSafeInteger(health.max_padded_tokens) || health.max_padded_tokens < 1) throw new Error('EG2_WORKER_LIMITS_UNEXPECTED');
	if (health.ort_version !== recipe.ortVersion) throw new Error('EG2_WORKER_ORT_VERSION_MISMATCH');
	if (typeof health.ep_package_version !== 'string' || !health.ep_package_version ||
		typeof health.trt_rtx_engine_version !== 'string' || !health.trt_rtx_engine_version) {
		throw new Error('EG2_WORKER_RUNTIME_VERSION_IDENTITY_MISSING');
	}
	const artifacts = health.artifacts;
	if (!artifacts) throw new Error('EG2_WORKER_ARTIFACT_HASHES_MISSING set GEMMA2_REPORT_ARTIFACT_HASHES=1');
	if (artifacts.model_file_sha256 !== recipe.contextModelSha256) throw new Error('EG2_WORKER_MODEL_FILE_SHA256_MISMATCH');
	if (artifacts.tokenizer_sha256 !== recipe.tokenizerSha256) throw new Error('EG2_WORKER_TOKENIZER_SHA256_MISMATCH');
	if (artifacts.engines?.length !== 1 || artifacts.engines[0].sha256 !== recipe.engineSha256) {
		throw new Error('EG2_WORKER_ENGINE_SHA256_MISMATCH');
	}
	if (typeof health.instance_id !== 'string' || !health.instance_id) throw new Error('EG2_WORKER_INSTANCE_ID_MISSING');
	if (typeof health.ort_profile_prefix !== 'string' || !health.ort_profile_prefix) {
		throw new Error('EG2_WORKER_PROFILING_NOT_ENABLED');
	}
	return {
		modelId: health.model_id,
		instanceId: health.instance_id,
		sessionId: typeof health.session_id === 'string' && health.session_id ? health.session_id : null,
		ortVersion: health.ort_version,
		epPackageVersion: health.ep_package_version,
		trtRtxEngineVersion: health.trt_rtx_engine_version,
		profilePrefix: health.ort_profile_prefix,
		requestedProviders: requested,
		providers,
		artifacts,
		maxTokens: health.max_tokens,
		maxBatch: health.max_batch,
		maxPaddedTokens: health.max_padded_tokens,
	};
}

/** Validate the current, worker-bound shared GPU lease before any EG2 request. */
export function validateGpuLeaseV1(lease, { expectedOwner, nowMs = Date.now() }) {
	if (lease?.schema !== 'atlas.gpu-vram-lease.v1' || lease.status !== 'GPU_LEASE_GRANTED') {
		throw new Error('EG2_GPU_LEASE_NOT_ACTIVE');
	}
	if (typeof expectedOwner !== 'string' || !expectedOwner.trim() || lease.owner !== expectedOwner.trim()) {
		throw new Error('EG2_GPU_LEASE_OWNER_MISMATCH');
	}
	if (lease.admissionState !== 'VERIFIED_STOPPED') {
		const actualAdmissionState = typeof lease.admissionState === 'string' && lease.admissionState.trim()
			? lease.admissionState.trim()
			: 'MISSING';
		throw new Error(`EG2_GPU_LEASE_ADMISSION_UNVERIFIED: expected VERIFIED_STOPPED, received ${actualAdmissionState}`);
	}
	if (!Number.isFinite(lease.freeMiBAtGrant) || !Number.isFinite(lease.minFreeMiB) ||
		lease.minFreeMiB <= 0 || lease.freeMiBAtGrant < lease.minFreeMiB) {
		throw new Error('EG2_GPU_LEASE_VRAM_FLOOR_NOT_MET');
	}
	if (typeof lease.grantedAt !== 'string' || !Number.isFinite(Date.parse(lease.grantedAt))) {
		throw new Error('EG2_GPU_LEASE_TIMESTAMP_INVALID');
	}
	if (!/^[a-f0-9]{32}$/i.test(String(lease.leaseId ?? ''))) throw new Error('EG2_GPU_LEASE_ID_INVALID');
	if (!Number.isSafeInteger(lease.generation) || lease.generation < 1) throw new Error('EG2_GPU_LEASE_GENERATION_INVALID');
	if (!/^GPU-[A-Za-z0-9-]{8,128}$/.test(String(lease.gpuIdentity ?? ''))) throw new Error('EG2_GPU_LEASE_GPU_IDENTITY_INVALID');
	if (!/^[a-f0-9]{32}$/i.test(String(lease.workerInstanceId ?? ''))) throw new Error('EG2_GPU_LEASE_WORKER_ID_INVALID');
	if (typeof lease.expiresAt !== 'string' || !Number.isFinite(Date.parse(lease.expiresAt))) {
		throw new Error('EG2_GPU_LEASE_EXPIRY_INVALID');
	}
	const grantedAtMs = Date.parse(lease.grantedAt);
	const expiresAtMs = Date.parse(lease.expiresAt);
	if (grantedAtMs > nowMs + 5 * 60_000) throw new Error('EG2_GPU_LEASE_TIMESTAMP_IN_FUTURE');
	if (expiresAtMs <= nowMs) throw new Error('EG2_GPU_LEASE_EXPIRED');
	if (expiresAtMs <= grantedAtMs || expiresAtMs - grantedAtMs > 120 * 60_000) {
		throw new Error('EG2_GPU_LEASE_DURATION_INVALID');
	}
	return {
		owner: lease.owner, grantedAt: lease.grantedAt, expiresAt: lease.expiresAt,
		freeMiBAtGrant: lease.freeMiBAtGrant, leaseId: lease.leaseId,
		generation: lease.generation, gpuIdentity: lease.gpuIdentity,
		workerInstanceId: lease.workerInstanceId,
	};
}

/** ORT uses this name for its startup placeholder and finalized profile. */
export function matchingProfileNamesV1(names, prefixBase) {
	return names.filter((name) => name.startsWith(`${prefixBase}_`) &&
		/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_\d+\.json$/.test(name.slice(prefixBase.length + 1)));
}

/** Accept a run only on the single profile its own worker wrote after the run started. */
export function verifyGpuRunV1(run, profiles) {
	if (run?.schema !== 'atlas.eg2-gpu-run.v1' || !run.workerInstanceId || !run.profilePrefix) {
		throw new Error('EG2_GPU_RUN_RECORD_INVALID');
	}
	if (!Number.isSafeInteger(run.embedRequests) || run.embedRequests < 1) throw new Error('EG2_GPU_RUN_HAS_NO_EMBED_REQUESTS');
	if (profiles.length === 0) throw new Error('EG2_GPU_PROFILE_NOT_FOUND stop the worker so it writes its profile');
	if (profiles.length !== 1) throw new Error(`EG2_GPU_PROFILE_AMBIGUOUS count=${profiles.length}`);
	const [profile] = profiles;
	if (run.profileNameAtAdmission && profile.name !== run.profileNameAtAdmission) {
		throw new Error('EG2_GPU_PROFILE_NAME_MISMATCH');
	}
	if (profile.bytes.length === 0) throw new Error('EG2_GPU_PROFILE_NOT_FINALIZED stop the worker so it writes its profile');
	if (!(profile.mtimeMs >= Date.parse(run.startedAt))) throw new Error('EG2_GPU_PROFILE_OLDER_THAN_RUN');
	const proof = validateExecutionProfileV1(profile.bytes, sha256Hex(profile.bytes));
	if (proof.nodeEvents < run.embedRequests) {
		throw new Error(`EG2_GPU_PROFILE_TOO_FEW_EVENTS events=${proof.nodeEvents} requests=${run.embedRequests}`);
	}
	return { ...proof, profileName: profile.name };
}

export const RUN_GUARD_DEFAULTS_V1 = Object.freeze({
	minFreeMiB: 500,
	vramEveryBatches: 8, // spawning nvidia-smi for every batch would cost a large share of throughput
	parityEveryBatches: 128, // about every 1,024 chunks
	parityMinCosine: 0.995, // allow Q8 reference quantization delta vs FP32/FP16 TRT-RTX
	busyPollMs: 5_000,
	maxBusyWaitMs: 15 * 60_000,
});

export function cosineV1(a, b) {
	let dot = 0, normA = 0, normB = 0;
	for (let i = 0; i < a.length; i += 1) {
		dot += a[i] * b[i];
		normA += a[i] * a[i];
		normB += b[i] * b[i];
	}
	return dot / Math.sqrt(normA * normB);
}

/**
 * Run-time gates for a worker run. Every probe that cannot answer is a failure, never a pass.
 * `beforeBatch` pauses while llama-server is busy and enforces the free-VRAM floor.
 * `checkParity` compares one vector per sampled batch with an independent reference, before any insert.
 */
export function createRunGuardsV1(probes, options = {}) {
	const config = { ...RUN_GUARD_DEFAULTS_V1, ...options };
	const stats = {
		busyPauses: 0,
		busyPausedMs: 0,
		vramChecks: 0,
		minFreeMiBSeen: null,
		parityChecks: 0,
		minParityCosine: null,
		timingsMs: { slotsProbe: 0, vramProbe: 0, parityReference: 0 },
	};
	async function timed(key, fn) {
		const started = Date.now();
		try { return await fn(); }
		finally { stats.timingsMs[key] += Math.max(0, Date.now() - started); }
	}

	async function isBusy() {
		let slots;
		try {
			slots = await timed('slotsProbe', () => probes.getSlots());
		} catch (error) {
			throw new Error(`EG2_LLAMA_SLOTS_UNAVAILABLE ${error.message}`);
		}
		if (!Array.isArray(slots) || slots.length === 0 || slots.some((slot) => typeof slot?.is_processing !== 'boolean')) {
			throw new Error('EG2_LLAMA_SLOTS_UNREADABLE');
		}
		return slots.some((slot) => slot.is_processing);
	}

	return {
		config,
		stats,
		async beforeBatch(index) {
			if (await isBusy()) {
				stats.busyPauses += 1;
				let waited = 0;
				do {
					if (waited >= config.maxBusyWaitMs) throw new Error(`EG2_LLAMA_BUSY_TIMEOUT waitedMs=${waited}`);
					await probes.sleep(config.busyPollMs);
					waited += config.busyPollMs;
					stats.busyPausedMs += config.busyPollMs;
				} while (await isBusy());
			}
			if (index % config.vramEveryBatches === 0) {
				const free = await timed('vramProbe', () => probes.getFreeMiB());
				if (!Number.isFinite(free)) throw new Error('EG2_FREE_VRAM_UNREADABLE');
				stats.vramChecks += 1;
				stats.minFreeMiBSeen = stats.minFreeMiBSeen === null ? free : Math.min(stats.minFreeMiBSeen, free);
				if (free < config.minFreeMiB) throw new Error(`EG2_FREE_VRAM_BELOW_FLOOR free=${free} floor=${config.minFreeMiB}`);
			}
		},
		async checkParity(index, texts, vectors) {
			if (index % config.parityEveryBatches !== 0) return;
			// The longest text in the batch is the likeliest to expose truncation or precision differences.
			const pick = texts.reduce((best, text, i) => (text.length > texts[best].length ? i : best), 0);
			const reference = await timed('parityReference', () => probes.referenceEmbed(texts[pick]));
			if (!Array.isArray(reference) || reference.length !== 768 || reference.some((v) => !Number.isFinite(v))) {
				throw new Error('EG2_PARITY_REFERENCE_INVALID');
			}
			const cosine = cosineV1(vectors[pick], reference);
			stats.parityChecks += 1;
			stats.minParityCosine = stats.minParityCosine === null ? cosine : Math.min(stats.minParityCosine, cosine);
			if (!(cosine >= config.parityMinCosine)) {
				throw new Error(`EG2_PARITY_BELOW_THRESHOLD cosine=${cosine} min=${config.parityMinCosine} batch=${index}`);
			}
		},
	};
}

export function verifyPersistedRecipeRowV1(entry, row, expectedTruncated) {
	if (!row?.target_present) {
		throw new Error(`EG2_ZERO_WORK_ROW_MISSING id=${entry.id}`);
	}
	if (row.input_sha256 !== entry.inputSha256) {
		throw new Error(`EG2_EXISTING_RECIPE_INPUT_DIGEST_MISMATCH id=${entry.id}`);
	}
	if (!['true', 'false'].includes(String(row.input_truncated))) {
		throw new Error(`EG2_EXISTING_RECIPE_TRUNCATION_UNVERIFIED id=${entry.id}`);
	}
	if (typeof expectedTruncated === 'boolean' && String(row.input_truncated) !== String(expectedTruncated)) {
		throw new Error(`EG2_EXISTING_RECIPE_TRUNCATION_MISMATCH id=${entry.id}`);
	}
	if (row.vector_dim !== 768) {
		throw new Error(`EG2_EXISTING_RECIPE_DIMENSION_MISMATCH id=${entry.id}`);
	}
}

export async function verifyZeroWorkResumeV1({ manifestEntries, pendingEntries, verifyExistingBatch, batchSize = 8 }) {
	if (pendingEntries.length > 0) {
		return { zeroWork: false, verifiedExisting: 0, acceptanceStatus: null };
	}
	if (manifestEntries.length === 0) {
		return { zeroWork: true, verifiedExisting: 0, acceptanceStatus: 'EMPTY_MANIFEST_VERIFIED' };
	}
	let verifiedExisting = 0;
	for (let offset = 0; offset < manifestEntries.length; offset += batchSize) {
		const batch = manifestEntries.slice(offset, offset + batchSize);
		const verified = await verifyExistingBatch(batch);
		if (verified !== batch.length) throw new Error('EG2_ZERO_WORK_READBACK_COUNT_MISMATCH');
		verifiedExisting += verified;
	}
	// This readback checks recipe metadata and dimensions only. It cannot prove
	// the stored FP32 output against an immutable inference receipt.
	return { zeroWork: true, verifiedExisting, acceptanceStatus: 'ZERO_WORK_RECIPE_VERIFIED' };
}

export async function persistBatchWithConflictHandlingV1({
	items,
	fetchFreshRows,
	insertRow,
	readbackBatch,
	onVerified,
}) {
	const freshRows = await fetchFreshRows(items);
	let alreadyPresent = 0;
	let inserted = 0;
	const dispositions = new Map();
	const conflictsToReadback = new Set();
	for (const item of items) {
		const current = freshRows.get(item.entry.id);
		if (current?.target_present) {
			dispositions.set(item.entry.id, 'ALREADY_PRESENT_PENDING_READBACK');
			continue;
		}
		const rowCount = await insertRow(item, current);
		if (rowCount === 1) {
			inserted += 1;
			dispositions.set(item.entry.id, current?.row_present ? 'FP32_RECOVERED' : 'INSERTED');
		} else if (rowCount === 0) {
			dispositions.set(item.entry.id, 'CONFLICT_REQUIRES_READBACK');
			conflictsToReadback.add(item.entry.id);
		} else {
			throw new Error(`EG2_INSERT_ROWCOUNT_INVALID id=${item.entry.id} rowCount=${rowCount}`);
		}
	}
	const readback = await readbackBatch(items);
	const verifiedDispositions = [];
	for (const item of items) {
		const readbackValue = readback.get(item.entry.id);
		const verifiedContext = readbackValue?.__eg2VerifiedContextV1 === true ? readbackValue : undefined;
		const row = verifiedContext ? verifiedContext.row : readbackValue;
		if (!row?.target_present && conflictsToReadback.has(item.entry.id)) {
			if (row?.row_present) throw new Error(`EG2_PARITY_REJECTED id=${item.entry.id}`);
			throw new Error(`EG2_CONFLICT_REQUIRES_READBACK id=${item.entry.id}`);
		}
		verifyPersistedRecipeRowV1(item.entry, row, item.expectedTruncated);
		let disposition = dispositions.get(item.entry.id);
		if (disposition === 'ALREADY_PRESENT_PENDING_READBACK' || disposition === 'CONFLICT_REQUIRES_READBACK') {
			alreadyPresent += 1;
			disposition = 'ALREADY_PRESENT_VERIFIED';
		}
		if (!['INSERTED', 'FP32_RECOVERED', 'ALREADY_PRESENT_VERIFIED'].includes(disposition)) {
			throw new Error(`EG2_PERSISTENCE_DISPOSITION_MISSING id=${item.entry.id}`);
		}
		verifiedDispositions.push({ id: item.entry.id, disposition });
		if (onVerified) {
			const { row: _row, ...context } = verifiedContext ?? {};
			await onVerified(item, row, verifiedContext ? context : undefined, disposition);
		}
	}
	return { inserted, alreadyPresent, dispositions: verifiedDispositions };
}

/** Verify exact parent-cohort conservation: N = Nq + Nn + Nu + Nf + Np. */
export function assertEg2ParentConservationV1({
	totalRowsN,
	qualifiedRowsNq,
	missingNotFoundNn = 0,
	unindexedNu = 0,
	refusedNf = 0,
	pendingOrPresentNp = 0,
}) {
	const parts = [totalRowsN, qualifiedRowsNq, missingNotFoundNn, unindexedNu, refusedNf, pendingOrPresentNp];
	if (parts.some((n) => !Number.isSafeInteger(n) || n < 0)) {
		throw new Error('EG2_PARENT_CONSERVATION_NEGATIVE_OR_NON_INTEGER');
	}
	const accounted = qualifiedRowsNq + missingNotFoundNn + unindexedNu + refusedNf + pendingOrPresentNp;
	if (accounted !== totalRowsN) {
		throw new Error(`EG2_PARENT_CONSERVATION_MISMATCH expected=${totalRowsN} accounted=${accounted}`);
	}
	return {
		conserved: true,
		totalRowsN,
		qualifiedRowsNq,
		missingNotFoundNn,
		unindexedNu,
		refusedNf,
		pendingOrPresentNp,
	};
}

export function chunkArrayForTokenizeV1(items, maxBatch) {
	if (!Array.isArray(items)) throw new Error('EG2_TOKENIZE_ITEMS_MUST_BE_ARRAY');
	const size = Number(maxBatch);
	if (!Number.isSafeInteger(size) || size < 1) throw new Error('EG2_TOKENIZE_MAX_BATCH_INVALID');
	const chunks = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}

/**
 * Bounded tokenization fan-out + order-preserving fan-in barrier.
 * Guarantees every /tokenize request respects maxBatch and verifies complete coverage.
 */
export async function tokenizeInBoundedBatchesV1({
	texts,
	maxBatch,
	maxTokens = 512,
	expectedModelId,
	requestSlice,
	onResponse,
}) {
	const chunks = chunkArrayForTokenizeV1(texts, maxBatch);
	const tokenCounts = [];
	const wouldTruncate = [];
	let requestCount = 0;
	for (const slice of chunks) {
		requestCount += 1;
		const payload = await requestSlice(slice, requestCount - 1);
		if (onResponse) await onResponse(payload);
		const info = validateTokenizeResponseV1(payload, slice.length, maxTokens);
		if (expectedModelId && info.modelId !== expectedModelId) {
			throw new Error('EG2_RESPONSE_MODEL_ID_MISMATCH');
		}
		tokenCounts.push(...info.tokenCounts);
		wouldTruncate.push(...info.wouldTruncate);
	}
	if (tokenCounts.length !== texts.length || wouldTruncate.length !== texts.length) {
		throw new Error('EG2_TOKENIZATION_FANIN_INCOMPLETE');
	}
	return {
		modelId: expectedModelId ?? null,
		tokenCounts,
		wouldTruncate,
		requestCount,
	};
}

/**
 * Deterministic parent receipt fan-in reducer enforcing N = Nq + Nn + Nu + Nf + Np
 * with mutually exclusive classification and duplicate/stale child rejection.
 */
export function reduceEg2ParentReceiptsV1({ parentManifestSha256, parentEntryIds, childReceipts }) {
	if (!Array.isArray(parentEntryIds) || parentEntryIds.length === 0) {
		throw new Error('EG2_PARENT_ENTRIES_REQUIRED');
	}
	const expectedIds = new Set(parentEntryIds.map(String));
	if (expectedIds.size !== parentEntryIds.length) {
		throw new Error('EG2_PARENT_ENTRIES_DUPLICATE');
	}
	const seenChildren = new Set();
	const seenIds = new Set();
	let qualifiedPriorNq = 0;
	let qualifiedNewNn = 0;
	let persistedUnqualifiedNu = 0;
	let failedRecoveryNf = 0;
	const expectedParentSha = String(parentManifestSha256 ?? '').replace(/^sha256:/i, '').toLowerCase();

	for (const receipt of childReceipts ?? []) {
		const childIdx = receipt?.childIndex;
		if (!Number.isSafeInteger(childIdx) || childIdx < 0) {
			throw new Error('EG2_CHILD_RECEIPT_INDEX_INVALID');
		}
		if (seenChildren.has(childIdx)) {
			throw new Error(`EG2_DUPLICATE_CHILD_RECEIPT:${childIdx}`);
		}
		seenChildren.add(childIdx);
		const receiptParentSha = String(receipt?.parentManifestSha256 ?? '').replace(/^sha256:/i, '').toLowerCase();
		if (expectedParentSha && receiptParentSha !== expectedParentSha) {
			throw new Error(`EG2_STALE_CHILD_RECEIPT:${childIdx}`);
		}
		for (const row of receipt?.rows ?? []) {
			const id = String(row?.id ?? '');
			if (!expectedIds.has(id)) throw new Error(`EG2_CHILD_ROW_NOT_IN_PARENT:${id}`);
			if (seenIds.has(id)) throw new Error(`EG2_DUPLICATE_PARENT_ROW_CLASSIFICATION:${id}`);
			seenIds.add(id);
			if (row.classification === 'QUALIFIED_PRIOR') qualifiedPriorNq += 1;
			else if (row.classification === 'QUALIFIED_NEW') qualifiedNewNn += 1;
			else if (row.classification === 'PERSISTED_UNQUALIFIED') persistedUnqualifiedNu += 1;
			else if (row.classification === 'FAILED_RECOVERY') failedRecoveryNf += 1;
			else throw new Error(`EG2_UNKNOWN_ROW_CLASSIFICATION:${row.classification}`);
		}
	}

	const pendingNp = parentEntryIds.length - seenIds.size;
	const conservation = assertEg2ParentConservationV1({
		totalRowsN: parentEntryIds.length,
		qualifiedRowsNq: qualifiedPriorNq,
		missingNotFoundNn: qualifiedNewNn,
		unindexedNu: persistedUnqualifiedNu,
		refusedNf: failedRecoveryNf,
		pendingOrPresentNp: pendingNp,
	});
	return {
		...conservation,
		qualifiedPriorNq,
		qualifiedNewNn,
		persistedUnqualifiedNu,
		failedRecoveryNf,
		pendingNp,
		fullyQualified: qualifiedPriorNq + qualifiedNewNn === parentEntryIds.length,
	};
}
