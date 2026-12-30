import { createHash } from 'node:crypto';

const normalizeDigest = (value) => String(value ?? '').trim().toLowerCase().replace(/^sha256:/, '');
const hashJson = (value) => `sha256:${createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')}`;

export function graphifyMembershipRowsForContentReconciliationV1({ execution, rows, expectedWorkspaceId = null }) {
	if (!execution || !Array.isArray(rows)) throw new Error('GRAPHIFY_EXECUTION_MEMBERSHIP_INPUT_INVALID');
	if (execution.canonical_authority !== true || !['COMPLETED', 'COMPLETED_REUSED'].includes(execution.status)) {
		throw new Error('GRAPHIFY_EXECUTION_MEMBERSHIP_OWNER_NOT_CANONICAL_OR_TERMINAL');
	}
	if (expectedWorkspaceId && execution.workspace_id !== expectedWorkspaceId) {
		throw new Error('GRAPHIFY_EXECUTION_MEMBERSHIP_WORKSPACE_ID_MISMATCH');
	}
	if (!/^sha256:[0-9a-f]{64}$/i.test(String(execution.workspace_revision ?? ''))) {
		throw new Error('GRAPHIFY_EXECUTION_MEMBERSHIP_WORKSPACE_REVISION_INVALID');
	}
	return rows.map((row) => {
		if (row.repository_id !== 'repo:root' || row.workspace_revision !== execution.workspace_revision
			|| typeof row.source_ref !== 'string' || !row.source_ref.trim()
			|| !/^sha256:[0-9a-f]{64}$/i.test(String(row.code_source_revision ?? ''))
			|| !/^(?:sha256:)?[0-9a-f]{64}$/i.test(String(row.content_hash ?? ''))
			|| !Number.isInteger(Number(row.byte_length)) || Number(row.byte_length) < 0) {
			throw new Error('GRAPHIFY_EXECUTION_MEMBERSHIP_ROW_INVALID');
		}
		return { source_ref: row.source_ref, content_hash: row.content_hash, byte_length: Number(row.byte_length) };
	});
}

export function validateWorkspaceSourceRefScopeV1(scope, {
	workspaceRevision,
	snapshotRevision,
	admissionSha256,
	allowedSourceRefs,
}) {
	if (!scope || scope.schema !== 'atlas.workspace-source-ref-scope.v1'
		|| scope.workspaceRevision !== workspaceRevision
		|| scope.snapshotRevision !== snapshotRevision
		|| scope.admissionSha256 !== admissionSha256
		|| !Array.isArray(scope.sourceRefs)
		|| !Array.isArray(allowedSourceRefs)) {
		throw new Error('WORKSPACE_SOURCE_REF_SCOPE_BINDING_INVALID');
	}
	const refs = scope.sourceRefs;
	if (refs.length < 1 || refs.some((ref) => typeof ref !== 'string' || !ref.trim())
		|| refs.some((ref, index) => index > 0 && refs[index - 1].localeCompare(ref) >= 0)) {
		throw new Error('WORKSPACE_SOURCE_REF_SCOPE_ORDER_OR_DUPLICATE_INVALID');
	}
	if (scope.sourceRefsSha256 !== hashJson(refs)) throw new Error('WORKSPACE_SOURCE_REF_SCOPE_SHA256_MISMATCH');
	const allowed = new Set(allowedSourceRefs);
	if (refs.some((ref) => !allowed.has(ref))) throw new Error('WORKSPACE_SOURCE_REF_SCOPE_NOT_IN_SNAPSHOT');
	return { sourceRefs: refs, sourceRefsSha256: scope.sourceRefsSha256 };
}

export const bindingChecksum = (row) => createHash('sha256')
	.update(`${row.repoId}:${row.workspaceRevision}:${row.sourceRef}:${row.sourceRevision}:${row.contentDigest}:${row.byteLength}:${row.producerRevision}`, 'utf8')
	.digest('hex');

const bindingEquals = (actual, expected) => actual
	&& actual.canonical_source_ref === expected.sourceRef
	&& actual.source_revision === expected.sourceRevision
	&& normalizeDigest(actual.content_digest) === normalizeDigest(expected.contentDigest)
	&& Number(actual.byte_length) === expected.byteLength
	&& Number(actual.source_manifest_ordinal) === expected.sourceManifestOrdinal
	&& actual.producer_revision === expected.producerRevision
	&& actual.binding_checksum === expected.bindingChecksum;

export function planWorkspaceSourceBindingsV1({
	snapshotSources,
	graphRows,
	registryRows,
	existingBindings,
	repoId,
	workspaceRevision,
	producerRevision,
}) {
	if (!Array.isArray(snapshotSources) || !Array.isArray(graphRows) || !Array.isArray(registryRows) || !Array.isArray(existingBindings)) {
		throw new Error('WORKSPACE_SOURCE_BINDING_INPUTS_INVALID');
	}
	if (!repoId || !/^sha256:[0-9a-f]{64}$/i.test(workspaceRevision ?? '') || !producerRevision) {
		throw new Error('WORKSPACE_SOURCE_BINDING_IDENTITY_INVALID');
	}

	const group = (rows, keyOf) => {
		const map = new Map();
		for (const row of rows) {
			const key = String(keyOf(row) ?? '');
			if (!key) continue;
			const values = map.get(key) ?? [];
			values.push(row);
			map.set(key, values);
		}
		return map;
	};
	const graphByRef = group(graphRows, (row) => row.source_ref);
	const registryByRef = group(registryRows, (row) => row.source_ref_key);
	const bindingsByRef = group(existingBindings, (row) => row.canonical_source_ref);
	const counts = {
		notInGraph: 0,
		duplicateGraphRows: 0,
		contentMismatch: 0,
		byteLengthMismatch: 0,
		notInRegistry: 0,
		duplicateRegistryRows: 0,
		sourceTypeMismatch: 0,
		registryContentMismatch: 0,
		sourceRevisionMismatch: 0,
		alreadyBound: 0,
		bindingConflict: 0,
		alreadyBoundOtherProducer: 0,
		duplicateExistingBindings: 0,
		candidateBindings: 0,
	};
	const qualified = [];
	const sourceRefDispositions = [];
	const rootSources = snapshotSources
		.map((source, manifestOrdinal) => ({ source, manifestOrdinal }))
		.filter(({ source }) => source.repositoryId === 'repo:root')
		.sort((a, b) => String(a.source.sourceRef).localeCompare(String(b.source.sourceRef)));

	for (const { source, manifestOrdinal } of rootSources) {
		const sourceRef = String(source.sourceRef ?? '');
		const graphMatches = graphByRef.get(sourceRef) ?? [];
		if (graphMatches.length === 0) {
			counts.notInGraph += 1;
			sourceRefDispositions.push({ sourceRef, disposition: 'NOT_IN_GRAPH' });
			continue;
		}
		if (graphMatches.length !== 1) {
			counts.duplicateGraphRows += 1;
			sourceRefDispositions.push({ sourceRef, disposition: 'DUPLICATE_GRAPH_ROWS' });
			continue;
		}
		const graph = graphMatches[0];
		if (normalizeDigest(graph.content_hash) !== normalizeDigest(source.contentDigest)) {
			counts.contentMismatch += 1;
			sourceRefDispositions.push({ sourceRef, disposition: 'CONTENT_MISMATCH' });
			continue;
		}
		if (Number(graph.byte_length) !== Number(source.byteLength)) {
			counts.byteLengthMismatch += 1;
			sourceRefDispositions.push({ sourceRef, disposition: 'BYTE_LENGTH_MISMATCH' });
			continue;
		}
		const registryMatches = registryByRef.get(sourceRef) ?? [];
		if (registryMatches.length === 0) {
			counts.notInRegistry += 1;
			sourceRefDispositions.push({ sourceRef, disposition: 'NOT_IN_REGISTRY' });
			continue;
		}
		if (registryMatches.length !== 1) {
			counts.duplicateRegistryRows += 1;
			sourceRefDispositions.push({ sourceRef, disposition: 'DUPLICATE_REGISTRY_ROWS' });
			continue;
		}
		const registry = registryMatches[0];
		if (registry.source_type !== 'code') {
			counts.sourceTypeMismatch += 1;
			sourceRefDispositions.push({ sourceRef, disposition: 'SOURCE_TYPE_MISMATCH' });
			continue;
		}
		if (normalizeDigest(registry.content_hash) !== normalizeDigest(source.contentDigest)) {
			counts.registryContentMismatch += 1;
			sourceRefDispositions.push({ sourceRef, disposition: 'REGISTRY_CONTENT_MISMATCH' });
			continue;
		}
		if (normalizeDigest(source.sourceRevision) !== normalizeDigest(source.contentDigest)) {
			counts.sourceRevisionMismatch += 1;
			sourceRefDispositions.push({ sourceRef, disposition: 'SOURCE_REVISION_MISMATCH' });
			continue;
		}
		qualified.push({ source, sourceRef, manifestOrdinal, graph });
	}

	const bindingRows = qualified.map(({ source, sourceRef, manifestOrdinal, graph }) => {
		const row = {
			repoId,
			workspaceRevision,
			sourceRef,
			sourceRevision: source.sourceRevision,
			contentDigest: normalizeDigest(source.contentDigest),
			byteLength: Number(graph.byte_length),
			sourceManifestOrdinal: manifestOrdinal,
			producerRevision,
		};
		return { ...row, bindingChecksum: bindingChecksum(row) };
	});

	const candidates = [];
	for (const expected of bindingRows) {
		const actualRows = bindingsByRef.get(expected.sourceRef) ?? [];
		if (actualRows.length > 1) {
			counts.duplicateExistingBindings += 1;
			sourceRefDispositions.push({ sourceRef: expected.sourceRef, disposition: 'DUPLICATE_EXISTING_BINDINGS' });
			continue;
		}
		if (actualRows.length === 1) {
			// Same source bytes bound under an older producer label counts as bound. The row is not rewritten.
			const actual = actualRows[0];
			const relabeled = { ...expected, producerRevision: actual.producer_revision };
			const sameSource = bindingEquals(actual, { ...relabeled, bindingChecksum: bindingChecksum(relabeled) });
			// Only labels from the same reconciliation producer and admitted revision are equivalent.
			const family = (label) => /^(workspace-revision-content-reconciliation\.v1):[0-9a-f]+(-vs-[0-9a-f]+)$/.exec(label)?.slice(1).join('');
			const equivalent = sameSource && family(expected.producerRevision) !== undefined && family(actual.producer_revision) === family(expected.producerRevision);
			if (bindingEquals(actual, expected) || equivalent) {
				counts.alreadyBound += 1;
				if (actual.producer_revision !== expected.producerRevision) counts.alreadyBoundOtherProducer += 1;
				sourceRefDispositions.push({ sourceRef: expected.sourceRef, disposition: actual.producer_revision === expected.producerRevision ? 'ALREADY_BOUND' : 'ALREADY_BOUND_EQUIVALENT_PRODUCER' });
			} else {
				counts.bindingConflict += 1;
				sourceRefDispositions.push({ sourceRef: expected.sourceRef, disposition: 'BINDING_CONFLICT' });
			}
			continue;
		}
		candidates.push(expected);
		sourceRefDispositions.push({ sourceRef: expected.sourceRef, disposition: 'CANDIDATE_BINDING' });
	}
	counts.candidateBindings = candidates.length;
	return {
		rows: candidates,
		sourceRefDispositions: sourceRefDispositions.sort((a, b) => a.sourceRef.localeCompare(b.sourceRef)),
		counts,
		candidateBindingSetSha256: hashJson(candidates),
		canonicalAuthority: false,
		writesPerformed: false,
	};
}

export function verifyWorkspaceSourceBindingReadbackV1(expectedRows, actualRows) {
	if (!Array.isArray(expectedRows) || !Array.isArray(actualRows)) throw new Error('WORKSPACE_SOURCE_BINDING_READBACK_INVALID');
	const actualByRef = groupRows(actualRows, (row) => row.canonical_source_ref);
	const mismatches = [];
	for (const expected of expectedRows) {
		const matches = actualByRef.get(expected.sourceRef) ?? [];
		if (matches.length !== 1 || !bindingEquals(matches[0], expected)) mismatches.push(expected.sourceRef);
	}
	if (actualRows.length !== expectedRows.length || mismatches.length > 0) {
		throw new Error(`WORKSPACE_SOURCE_BINDING_READBACK_MISMATCH:${mismatches.length}`);
	}
	return { verifiedCount: expectedRows.length, mismatches: [] };
}

function groupRows(rows, keyOf) {
	const map = new Map();
	for (const row of rows) {
		const key = String(keyOf(row) ?? '');
		if (!key) continue;
		const values = map.get(key) ?? [];
		values.push(row);
		map.set(key, values);
	}
	return map;
}
