/**
 * Evidence checklist for the case AI analysis: which checks the stored records still need.
 * It names no suspects and scores no people. The caller must authorize the case first.
 * A stored field shows that something was recorded, not that it is true.
 */
import { and, eq, isNull } from 'drizzle-orm';

export type EvidenceStatusV1 = 'MISSING' | 'UPLOADED' | 'VALIDATED' | 'CONTRADICTED' | 'REVIEW_REQUIRED';

export type EvidenceRowV1 = {
	id: string;
	hash: string | null;
	verified: boolean | null;
	collectedAt: Date | null;
	collectedBy: string | null;
	type: string | null;
};

export type EvidenceCheckV1 = {
	checkId: string;
	label: string;
	status: EvidenceStatusV1;
	/** Null once the check is satisfied. */
	action: string | null;
	/** Records that still fail the check. */
	evidenceIds: string[];
};

/** A stored `contradicts` link between two evidence records. */
export type EvidenceContradictionV1 = { fromEvidenceId: string; toEvidenceId: string };

export function buildCaseEvidenceChecklistV1(rows: EvidenceRowV1[], links: EvidenceContradictionV1[] = []) {
	const check = (checkId: string, label: string, failing: EvidenceRowV1[], action: string, passed: EvidenceStatusV1 = 'UPLOADED'): EvidenceCheckV1 => {
		const missing = !rows.length || failing.length > 0;
		return { checkId, label, status: missing ? 'MISSING' : passed, action: missing ? action : null, evidenceIds: failing.map((r) => r.id) };
	};
	const statements = rows.filter((r) => ['testimonial', 'audio', 'video'].includes(r.type ?? ''));
	// Only links between records that are still in the case count.
	const present = new Set(rows.map((r) => r.id));
	const contradicted = [...new Set(links.filter((l) => present.has(l.fromEvidenceId) && present.has(l.toEvidenceId))
		.flatMap((l) => [l.fromEvidenceId, l.toEvidenceId]))];
	const checks: EvidenceCheckV1[] = [
		check('upload', 'Evidence uploaded', [], 'Request evidence upload'),
		check('hash', 'Original hash recorded', rows.filter((r) => !r.hash), 'Record the original file hash'),
		check('integrity', 'Integrity verified', rows.filter((r) => !r.verified), 'Verify evidence integrity', 'VALIDATED'),
		check('collection-time', 'Collection time recorded', rows.filter((r) => !r.collectedAt), 'Request timeline verification'),
		check('collector', 'Collector recorded', rows.filter((r) => !r.collectedBy), 'Request chain-of-custody documentation'),
		{
			checkId: 'statement',
			label: 'Recorded statement on file',
			status: statements.length ? 'REVIEW_REQUIRED' : 'MISSING',
			action: statements.length ? 'Check the recording is authenticated and independently corroborated' : 'Request an authenticated recording',
			evidenceIds: statements.map((r) => r.id)
		},
		{
			checkId: 'contradictions',
			label: 'Contradictory evidence',
			status: contradicted.length ? 'CONTRADICTED' : 'REVIEW_REQUIRED',
			// No recorded link is not the same as no contradiction, so this stays open either way.
			action: contradicted.length ? 'Resolve the linked contradictions' : 'None linked; compare the accounts manually',
			evidenceIds: contradicted
		},
		{ checkId: 'alternatives', label: 'Alternative explanations', status: 'REVIEW_REQUIRED', action: 'Request additional corroboration', evidenceIds: [] }
	];
	return {
		schema: 'atlas.case-evidence-checklist.v1' as const,
		authority: 'PROPOSAL_ONLY' as const,
		notice: 'Checklist completion only. It is not a probability of guilt or a measure of accuracy.',
		completed: checks.filter((c) => !c.action).length,
		total: checks.length,
		checks
	};
}

export async function loadCaseEvidenceChecklistV1(caseId: string) {
	const { db } = await import('$lib/server/db/client');
	const { evidence, evidenceRelationships } = await import('$lib/server/db/schema-postgres.js');
	const rows: EvidenceRowV1[] = await db
		.select({ id: evidence.id, hash: evidence.hash, verified: evidence.verified, collectedAt: evidence.collectedAt, collectedBy: evidence.collectedBy, type: evidence.type })
		.from(evidence)
		.where(and(eq(evidence.caseId, caseId), isNull(evidence.deletedAt)));
	const links: EvidenceContradictionV1[] = await db
		.select({ fromEvidenceId: evidenceRelationships.fromEvidenceId, toEvidenceId: evidenceRelationships.toEvidenceId })
		.from(evidenceRelationships)
		.where(and(eq(evidenceRelationships.caseId, caseId), eq(evidenceRelationships.relationshipType, 'contradicts')));
	return buildCaseEvidenceChecklistV1(rows, links);
}
