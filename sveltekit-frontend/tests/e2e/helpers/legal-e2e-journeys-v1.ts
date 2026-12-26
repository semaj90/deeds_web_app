/**
 * LEGAL-E2E-01: Three golden legal-analysis journeys over existing routes
 * (`/cases`, `/evidence`, `/analysis-center`, `/api/evidence/analyze`).
 * Strictly synthetic fixtures only (`containsRealClientData: false`).
 */

export interface LegalE2eJourneyV1 {
	readonly id: string;
	readonly title: string;
	readonly testNamespace: string;
	readonly syntheticCaseTitle: string;
	readonly syntheticEvidenceFile: string;
	readonly containsRealClientData: false;
	readonly routes: ReadonlyArray<{
		readonly path: string;
		readonly ownerFile: string;
		readonly stage: 'case' | 'evidence_upload' | 'analysis' | 'cited_answer';
	}>;
	readonly expectedCurrentOutcome: 'TYPED_REJECTION_AT_NATIVE_AST_SPAN' | 'DIAGNOSTIC_ONLY_CITED_ANSWER';
}

export const LEGAL_E2E_GOLDEN_JOURNEYS_V1: readonly LegalE2eJourneyV1[] = Object.freeze([
	{
		id: 'J1-CONTRACT-BREACH-SYNTHETIC',
		title: 'Synthetic commercial lease breach: intake -> upload -> analyze -> cited answer',
		testNamespace: 'e2e_legal_j1_synthetic',
		syntheticCaseTitle: '[SYNTHETIC] Northgate Plaza Lease Dispute',
		syntheticEvidenceFile: 'synthetic-lease-amendment-01.txt',
		containsRealClientData: false,
		routes: [
			{ path: '/cases', ownerFile: 'sveltekit-frontend/src/routes/(app)/cases/+page.svelte', stage: 'case' },
			{ path: '/evidence', ownerFile: 'sveltekit-frontend/src/routes/(app)/evidence/+page.svelte', stage: 'evidence_upload' },
			{ path: '/api/evidence/analyze', ownerFile: 'sveltekit-frontend/src/routes/api/evidence/analyze/+server.ts', stage: 'analysis' },
			{ path: '/analysis-center', ownerFile: 'sveltekit-frontend/src/routes/(app)/analysis-center/+page.svelte', stage: 'cited_answer' },
		],
		expectedCurrentOutcome: 'TYPED_REJECTION_AT_NATIVE_AST_SPAN',
	},
	{
		id: 'J2-CHAIN-OF-CUSTODY-SYNTHETIC',
		title: 'Synthetic chain-of-custody gap: intake -> upload -> analyze -> cited answer',
		testNamespace: 'e2e_legal_j2_synthetic',
		syntheticCaseTitle: '[SYNTHETIC] Harbor Storage Log Audit',
		syntheticEvidenceFile: 'synthetic-custody-log-02.txt',
		containsRealClientData: false,
		routes: [
			{ path: '/cases', ownerFile: 'sveltekit-frontend/src/routes/(app)/cases/+page.svelte', stage: 'case' },
			{ path: '/evidence', ownerFile: 'sveltekit-frontend/src/routes/(app)/evidence/+page.svelte', stage: 'evidence_upload' },
			{ path: '/api/evidence/analyze', ownerFile: 'sveltekit-frontend/src/routes/api/evidence/analyze/+server.ts', stage: 'analysis' },
			{ path: '/analysis-center', ownerFile: 'sveltekit-frontend/src/routes/(app)/analysis-center/+page.svelte', stage: 'cited_answer' },
		],
		expectedCurrentOutcome: 'TYPED_REJECTION_AT_NATIVE_AST_SPAN',
	},
	{
		id: 'J3-UNADMITTED-CITATION-ABSTAIN-SYNTHETIC',
		title: 'Synthetic conflicting exhibit dates: verify DIAGNOSTIC_ONLY / abstention without invented spans',
		testNamespace: 'e2e_legal_j3_synthetic',
		syntheticCaseTitle: '[SYNTHETIC] Oakridge Delivery Variance',
		syntheticEvidenceFile: 'synthetic-invoice-pair-03.txt',
		containsRealClientData: false,
		routes: [
			{ path: '/cases', ownerFile: 'sveltekit-frontend/src/routes/(app)/cases/+page.svelte', stage: 'case' },
			{ path: '/evidence', ownerFile: 'sveltekit-frontend/src/routes/(app)/evidence/+page.svelte', stage: 'evidence_upload' },
			{ path: '/api/evidence/analyze', ownerFile: 'sveltekit-frontend/src/routes/api/evidence/analyze/+server.ts', stage: 'analysis' },
			{ path: '/analysis-center', ownerFile: 'sveltekit-frontend/src/routes/(app)/analysis-center/+page.svelte', stage: 'cited_answer' },
		],
		expectedCurrentOutcome: 'DIAGNOSTIC_ONLY_CITED_ANSWER',
	},
]);
