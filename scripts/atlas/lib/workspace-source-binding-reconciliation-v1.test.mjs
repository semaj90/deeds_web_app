import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
	graphifyMembershipRowsForContentReconciliationV1,
	planWorkspaceSourceBindingsV1,
	validateWorkspaceSourceRefScopeV1,
	verifyWorkspaceSourceBindingReadbackV1,
} from './workspace-source-binding-reconciliation-v1.mjs';

const workspaceRevision = `sha256:${'a'.repeat(64)}`;
const sourceRevision = `sha256:${'b'.repeat(64)}`;
const source = (sourceRef, manifestOrdinal = 0) => ({
	repositoryId: 'repo:root',
	sourceRef,
	sourceRevision,
	contentDigest: sourceRevision.slice(7),
	byteLength: 12,
	manifestOrdinal,
});
const graph = (sourceRef) => ({ source_ref: sourceRef, content_hash: sourceRevision.slice(7), byte_length: 12 });
const registry = (sourceRef, overrides = {}) => ({ source_ref_key: sourceRef, source_type: 'code', content_hash: sourceRevision.slice(7), ...overrides });
const base = (overrides = {}) => ({
	snapshotSources: [source('src/a.ts')],
	graphRows: [graph('src/a.ts')],
	registryRows: [registry('src/a.ts')],
	existingBindings: [],
	repoId: 'deeds-web-app',
	workspaceRevision,
	producerRevision: 'workspace-source-binding-test.v1',
	...overrides,
});

test('content reconciliation accepts only exact root membership from a canonical terminal execution', () => {
	const execution = {
		execution_id: '11111111-1111-4111-8111-111111111111',
		workspace_id: 'workspace-1',
		workspace_revision: workspaceRevision,
		canonical_authority: true,
		status: 'COMPLETED',
	};
	const rows = [{
		repository_id: 'repo:root',
		workspace_revision: workspaceRevision,
		source_ref: 'src/a.ts',
		code_source_revision: sourceRevision,
		content_hash: sourceRevision.slice(7),
		byte_length: 12,
	}];
	assert.deepEqual(graphifyMembershipRowsForContentReconciliationV1({ execution, rows, expectedWorkspaceId: 'workspace-1' }), [
		{ source_ref: 'src/a.ts', content_hash: sourceRevision.slice(7), byte_length: 12 },
	]);
	assert.throws(() => graphifyMembershipRowsForContentReconciliationV1({ execution: { ...execution, canonical_authority: false }, rows }), /NOT_CANONICAL_OR_TERMINAL/);
	assert.throws(() => graphifyMembershipRowsForContentReconciliationV1({ execution: { ...execution, status: 'RUNNING' }, rows }), /NOT_CANONICAL_OR_TERMINAL/);
	assert.throws(() => graphifyMembershipRowsForContentReconciliationV1({ execution, rows, expectedWorkspaceId: 'workspace-2' }), /WORKSPACE_ID_MISMATCH/);
	assert.throws(() => graphifyMembershipRowsForContentReconciliationV1({ execution, rows: [{ ...rows[0], workspace_revision: `sha256:${'f'.repeat(64)}` }] }), /ROW_INVALID/);
	assert.throws(() => graphifyMembershipRowsForContentReconciliationV1({ execution, rows: [{ ...rows[0], repository_id: 'repo:submodule' }] }), /ROW_INVALID/);
});

test('plans only exact matches and preserves the source manifest ordinal', () => {
	const result = planWorkspaceSourceBindingsV1(base({
		snapshotSources: [source('src/a.ts', 7), source('src/b.ts', 8)],
		graphRows: [graph('src/a.ts'), { ...graph('src/b.ts'), byte_length: 11 }],
		registryRows: [registry('src/a.ts'), registry('src/b.ts')],
	}));
	assert.equal(result.rows.length, 1);
	assert.equal(result.rows[0].sourceManifestOrdinal, 0);
	assert.equal(result.counts.byteLengthMismatch, 1);
	assert.equal(result.canonicalAuthority, false);
	assert.equal(result.writesPerformed, false);
});

test('excludes registry hash mismatches, unexpected source types, and duplicate graph refs', () => {
	const result = planWorkspaceSourceBindingsV1(base({
		snapshotSources: [source('src/a.ts'), source('src/b.ts'), source('src/c.ts')],
		graphRows: [graph('src/a.ts'), graph('src/b.ts'), graph('src/c.ts'), graph('src/c.ts')],
		registryRows: [registry('src/a.ts', { content_hash: 'c'.repeat(64) }), registry('src/b.ts', { source_type: 'document' }), registry('src/c.ts')],
	}));
	assert.equal(result.rows.length, 0);
	assert.equal(result.counts.registryContentMismatch, 1);
	assert.equal(result.counts.sourceTypeMismatch, 1);
	assert.equal(result.counts.duplicateGraphRows, 1);
});

test('rejects duplicate registry identities rather than choosing one row', () => {
	const result = planWorkspaceSourceBindingsV1(base({
		registryRows: [registry('src/a.ts'), registry('src/a.ts')],
	}));
	assert.equal(result.rows.length, 0);
	assert.equal(result.counts.duplicateRegistryRows, 1);
});

test('existing exact bindings are idempotent; conflicting rows are not overwritten', () => {
	const planned = planWorkspaceSourceBindingsV1(base());
	const expected = planned.rows[0];
	const row = {
		canonical_source_ref: expected.sourceRef,
		source_revision: expected.sourceRevision,
		content_digest: expected.contentDigest,
		byte_length: expected.byteLength,
		source_manifest_ordinal: expected.sourceManifestOrdinal,
		producer_revision: expected.producerRevision,
		binding_checksum: expected.bindingChecksum,
	};
	const exact = planWorkspaceSourceBindingsV1(base({ existingBindings: [row] }));
	assert.equal(exact.counts.alreadyBound, 1);
	assert.deepEqual(exact.sourceRefDispositions, [{ sourceRef: 'src/a.ts', disposition: 'ALREADY_BOUND' }]);
	assert.equal(exact.rows.length, 0);
	const conflicting = planWorkspaceSourceBindingsV1(base({ existingBindings: [{ ...row, content_digest: 'c'.repeat(64) }] }));
	assert.equal(conflicting.counts.bindingConflict, 1);
	assert.equal(conflicting.counts.alreadyBoundOtherProducer, 0);
	const otherProducer = createHash('sha256').update(`${expected.repoId}:${expected.workspaceRevision}:${expected.sourceRef}:${expected.sourceRevision}:${expected.contentDigest}:${expected.byteLength}:older`, 'utf8').digest('hex');
	const relabeled = planWorkspaceSourceBindingsV1(base({ existingBindings: [{ ...row, producer_revision: 'older', binding_checksum: otherProducer }] }));
	assert.equal(relabeled.counts.bindingConflict, 1);
	assert.equal(relabeled.counts.alreadyBoundOtherProducer, 0);
	assert.equal(relabeled.rows.length, 0);
	assert.deepEqual(conflicting.sourceRefDispositions, [{ sourceRef: 'src/a.ts', disposition: 'BINDING_CONFLICT' }]);
	assert.equal(conflicting.rows.length, 0);
});

test('readback requires every exact row and rejects missing, duplicate, or altered rows', () => {
	const expected = planWorkspaceSourceBindingsV1(base()).rows;
	const actual = expected.map((row) => ({
		canonical_source_ref: row.sourceRef,
		source_revision: row.sourceRevision,
		content_digest: row.contentDigest,
		byte_length: row.byteLength,
		source_manifest_ordinal: row.sourceManifestOrdinal,
		producer_revision: row.producerRevision,
		binding_checksum: row.bindingChecksum,
	}));
	assert.deepEqual(verifyWorkspaceSourceBindingReadbackV1(expected, actual), { verifiedCount: 1, mismatches: [] });
	assert.throws(() => verifyWorkspaceSourceBindingReadbackV1(expected, []), /READBACK_MISMATCH/);
	assert.throws(() => verifyWorkspaceSourceBindingReadbackV1(expected, [...actual, ...actual]), /READBACK_MISMATCH/);
	assert.throws(() => verifyWorkspaceSourceBindingReadbackV1(expected, [{ ...actual[0], binding_checksum: 'bad' }]), /READBACK_MISMATCH/);
});

test('source-ref scope is pinned to admission and sorted unique snapshot identities', () => {
	const refs = ['src/a.ts', 'src/b.ts'];
	const scope = {
		schema: 'atlas.workspace-source-ref-scope.v1',
		workspaceRevision,
		snapshotRevision: `sha256:${'c'.repeat(64)}`,
		admissionSha256: `sha256:${'d'.repeat(64)}`,
		sourceRefs: refs,
		sourceRefsSha256: `sha256:${createHash('sha256').update(JSON.stringify(refs), 'utf8').digest('hex')}`,
	};
	const expected = {
		workspaceRevision,
		snapshotRevision: scope.snapshotRevision,
		admissionSha256: scope.admissionSha256,
		allowedSourceRefs: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
	};
	assert.deepEqual(validateWorkspaceSourceRefScopeV1(scope, expected), {
		sourceRefs: refs,
		sourceRefsSha256: scope.sourceRefsSha256,
	});
	assert.throws(() => validateWorkspaceSourceRefScopeV1({ ...scope, admissionSha256: `sha256:${'e'.repeat(64)}` }, expected), /SCOPE_BINDING_INVALID/);
	assert.throws(() => validateWorkspaceSourceRefScopeV1({ ...scope, sourceRefs: ['src/b.ts', 'src/a.ts'] }, expected), /ORDER_OR_DUPLICATE_INVALID/);
	assert.throws(() => validateWorkspaceSourceRefScopeV1({ ...scope, sourceRefs: ['src/a.ts', 'src/a.ts'] }, expected), /ORDER_OR_DUPLICATE_INVALID/);
	assert.throws(() => validateWorkspaceSourceRefScopeV1({ ...scope, sourceRefsSha256: `sha256:${'f'.repeat(64)}` }, expected), /SCOPE_SHA256_MISMATCH/);
	const outsideRefs = ['src/outside.ts'];
	assert.throws(() => validateWorkspaceSourceRefScopeV1({
		...scope,
		sourceRefs: outsideRefs,
		sourceRefsSha256: `sha256:${createHash('sha256').update(JSON.stringify(outsideRefs), 'utf8').digest('hex')}`,
	}, expected), /NOT_IN_SNAPSHOT/);
});
