/**
 * LEGAL-E2E-02: Test namespace isolation, teardown zero-row verification,
 * and canonical `atlas_*` write prohibition for legal E2E specs.
 *
 * Recorded policy decision (2026-12-25):
 *   - Golden E2E journeys MUST run either against a disposable database OR inside
 *     an isolated `e2e_legal_*_synthetic` namespace with zero-row teardown proof.
 *   - Direct writes to any canonical `atlas_*` table are forbidden from E2E specs.
 */

export const LEGAL_E2E_ISOLATION_POLICY_V1 = Object.freeze({
	schema: 'atlas.legal-e2e-02-isolation-policy.v1',
	preferredTarget: 'DISPOSABLE_DATABASE_OR_SYNTHETIC_NAMESPACE',
	liveDbRequiresExplicitOperatorApproval: true,
	allowedNamespacePattern: '^e2e_legal_[a-z0-9_]+_synthetic$',
	forbiddenTablePrefix: 'atlas_',
	teardownRequirement: 'ZERO_ROWS_VERIFIED',
});

const NAMESPACE_RE = /^e2e_legal_[a-z0-9_]+_synthetic$/;

export function assertValidSyntheticNamespaceV1(namespace: string): string {
	const ns = String(namespace ?? '').trim();
	if (!NAMESPACE_RE.test(ns)) {
		throw new Error(`LEGAL_E2E_INVALID_TEST_NAMESPACE:${ns}`);
	}
	return ns;
}

export function assertNonCanonicalWriteTargetV1(tableName: string): void {
	const tbl = String(tableName ?? '').trim().toLowerCase().replace(/^public\./, '');
	if (!tbl) throw new Error('LEGAL_E2E_EMPTY_TABLE_NAME');
	if (tbl.startsWith(LEGAL_E2E_ISOLATION_POLICY_V1.forbiddenTablePrefix)) {
		throw new Error(`LEGAL_E2E_CANONICAL_ATLAS_WRITE_FORBIDDEN:${tbl}`);
	}
}

export function assertSqlForbidsCanonicalAtlasWritesV1(sqlStatement: string): void {
	const text = String(sqlStatement ?? '');
	const match = text.match(/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE\s+(?:TABLE\s+)?)\s+(?:public\.)?(atlas_[a-z0-9_]+)/i);
	if (match) {
		throw new Error(`LEGAL_E2E_CANONICAL_ATLAS_WRITE_FORBIDDEN:${match[1].toLowerCase()}`);
	}
}

export async function verifyNamespaceTeardownZeroRowsV1(
	namespace: string,
	countRowsFn: (ns: string) => Promise<number>,
): Promise<{
	namespace: string;
	remainingRows: number;
	teardownVerified: true;
}> {
	const ns = assertValidSyntheticNamespaceV1(namespace);
	const remainingRows = await countRowsFn(ns);
	if (!Number.isInteger(remainingRows) || remainingRows !== 0) {
		throw new Error(`LEGAL_E2E_TEARDOWN_RESIDUAL_ROWS:${ns}:${remainingRows}`);
	}
	return { namespace: ns, remainingRows: 0, teardownVerified: true };
}
