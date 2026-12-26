import assert from 'node:assert/strict';
import test from 'node:test';
import {
	LEGAL_E2E_ISOLATION_POLICY_V1,
	assertNonCanonicalWriteTargetV1,
	assertSqlForbidsCanonicalAtlasWritesV1,
	assertValidSyntheticNamespaceV1,
	verifyNamespaceTeardownZeroRowsV1,
} from './legal-e2e-isolation-v1.ts';

test('LEGAL-E2E-02 enforces synthetic namespace, blocks canonical atlas_* writes, and verifies zero-row teardown', async () => {
	assert.equal(LEGAL_E2E_ISOLATION_POLICY_V1.liveDbRequiresExplicitOperatorApproval, true);
	assert.equal(assertValidSyntheticNamespaceV1('e2e_legal_j1_synthetic'), 'e2e_legal_j1_synthetic');
	assert.throws(() => assertValidSyntheticNamespaceV1('production'), /LEGAL_E2E_INVALID_TEST_NAMESPACE/);

	assertNonCanonicalWriteTargetV1('e2e_legal_tmp_rows');
	assert.throws(() => assertNonCanonicalWriteTargetV1('atlas_packets'), /LEGAL_E2E_CANONICAL_ATLAS_WRITE_FORBIDDEN/);
	assert.throws(() => assertNonCanonicalWriteTargetV1('public.atlas_ontology_concepts'), /LEGAL_E2E_CANONICAL_ATLAS_WRITE_FORBIDDEN/);

	assertSqlForbidsCanonicalAtlasWritesV1('SELECT * FROM atlas_packets LIMIT 1');
	assert.throws(
		() => assertSqlForbidsCanonicalAtlasWritesV1('INSERT INTO atlas_packets (packet_id) VALUES (1)'),
		/LEGAL_E2E_CANONICAL_ATLAS_WRITE_FORBIDDEN/,
	);
	assert.throws(
		() => assertSqlForbidsCanonicalAtlasWritesV1('DELETE FROM public.atlas_hyperedges WHERE true'),
		/LEGAL_E2E_CANONICAL_ATLAS_WRITE_FORBIDDEN/,
	);

	const ok = await verifyNamespaceTeardownZeroRowsV1('e2e_legal_j1_synthetic', async () => 0);
	assert.equal(ok.teardownVerified, true);
	assert.equal(ok.remainingRows, 0);

	await assert.rejects(
		() => verifyNamespaceTeardownZeroRowsV1('e2e_legal_j1_synthetic', async () => 2),
		/LEGAL_E2E_TEARDOWN_RESIDUAL_ROWS/,
	);
});
