/**
 * CASE-03 — label and order legal authorities. Pure.
 *
 * Source spans reuse the existing library citation owner's `VerifiedLibraryCitationV1`. Court
 * hierarchy, currentness and subsequent history are caller-supplied, verified metadata: nothing is
 * inferred from text, and similarity only breaks ties (it never changes a label).
 */
import type { VerifiedLibraryCitationV1 } from '../../library/library-citation-provenance-v1.js';
import type { ScopedSourceV1 } from './case-research-access-v1.js';

export const AUTHORITY_LABELS_V1 = [
	'POTENTIALLY_CONTROLLING',
	'PERSUASIVE',
	'OUT_OF_JURISDICTION',
	'SUPERSEDED_OR_UNCERTAIN',
	'NOT_VERIFIED',
] as const;
export type AuthorityLabelV1 = (typeof AUTHORITY_LABELS_V1)[number];

export type JurisdictionLevelV1 = 'federal' | 'state' | 'county' | 'city' | 'tribal';

export type AuthorityCandidateV1 = ScopedSourceV1 & {
	sourceRef: string;
	citation: VerifiedLibraryCitationV1;
	jurisdictionLevel: JurisdictionLevelV1;
	/** Issuing court or body identifier; matched against the matter's binding list. */
	issuingBodyId: string | null;
	/** ISO date (YYYY-MM-DD) of effect or decision. */
	effectiveDate: string | null;
	currentness: 'CURRENT_VERIFIED' | 'SUPERSEDED' | 'OVERRULED' | 'UNKNOWN';
	/** True only when the cited text was read back from the current source revision. */
	directCitationVerified: boolean;
	similarity: number | null;
	conflictsWithChunkIds?: string[];
};

export type AuthorityMatterV1 = {
	/** Jurisdiction codes whose law can apply to this matter, as determined by a reviewer. */
	applicableJurisdictions: string[];
	/** Courts whose decisions bind this matter. */
	bindingBodyIds: string[];
	/** ISO date the research is evaluated at. */
	asOfDate: string;
};

export type RankedAuthorityV1 = AuthorityCandidateV1 & { rank: number; label: AuthorityLabelV1; reasons: string[] };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const LEVEL_ORDER: Record<JurisdictionLevelV1, number> = { federal: 0, state: 1, county: 2, city: 3, tribal: 4 };

export function labelAuthorityV1(candidate: AuthorityCandidateV1, matter: AuthorityMatterV1): { label: AuthorityLabelV1; reasons: string[] } {
	const authority = candidate.citation.authority;
	const unverified: string[] = [];
	if (!candidate.directCitationVerified) unverified.push('DIRECT_CITATION_NOT_VERIFIED');
	if (!authority?.citation) unverified.push('NO_AUTHORITY_CITATION');
	if (!candidate.effectiveDate || !ISO_DATE.test(candidate.effectiveDate)) unverified.push('DATE_UNKNOWN');
	if (!ISO_DATE.test(matter.asOfDate)) unverified.push('AS_OF_DATE_UNKNOWN');
	if (unverified.length) return { label: 'NOT_VERIFIED', reasons: unverified };

	if (candidate.currentness !== 'CURRENT_VERIFIED') return { label: 'SUPERSEDED_OR_UNCERTAIN', reasons: [`CURRENTNESS_${candidate.currentness}`] };
	if (candidate.effectiveDate! > matter.asOfDate) return { label: 'SUPERSEDED_OR_UNCERTAIN', reasons: ['NOT_YET_EFFECTIVE_AS_OF_DATE'] };
	if (!matter.applicableJurisdictions.includes(authority!.jurisdiction)) {
		return { label: 'OUT_OF_JURISDICTION', reasons: [`JURISDICTION_${authority!.jurisdiction}_NOT_APPLICABLE`] };
	}
	if (authority!.kind === 'case') {
		return candidate.issuingBodyId && matter.bindingBodyIds.includes(candidate.issuingBodyId)
			? { label: 'POTENTIALLY_CONTROLLING', reasons: ['BINDING_COURT', 'CURRENT_VERIFIED'] }
			: { label: 'PERSUASIVE', reasons: ['COURT_NOT_IN_BINDING_LIST', 'CURRENT_VERIFIED'] };
	}
	return { label: 'POTENTIALLY_CONTROLLING', reasons: ['APPLICABLE_ENACTED_LAW', 'CURRENT_VERIFIED'] };
}

export function rankAuthoritiesV1(
	candidates: readonly AuthorityCandidateV1[],
	matter: AuthorityMatterV1,
): { ranked: RankedAuthorityV1[]; conflicts: Array<{ chunkIds: [string, string] }> } {
	const ranked = candidates
		.map((candidate) => ({ ...candidate, ...labelAuthorityV1(candidate, matter) }))
		.sort((a, b) =>
			AUTHORITY_LABELS_V1.indexOf(a.label) - AUTHORITY_LABELS_V1.indexOf(b.label) ||
			LEVEL_ORDER[a.jurisdictionLevel] - LEVEL_ORDER[b.jurisdictionLevel] ||
			(b.effectiveDate ?? '').localeCompare(a.effectiveDate ?? '') ||
			(b.similarity ?? -Infinity) - (a.similarity ?? -Infinity) ||
			a.citation.chunkId.localeCompare(b.citation.chunkId))
		.map((candidate, index) => ({ ...candidate, rank: index + 1 }));
	const present = new Set(ranked.map((entry) => entry.citation.chunkId));
	const pairs = new Map<string, [string, string]>();
	for (const entry of ranked) {
		for (const other of entry.conflictsWithChunkIds ?? []) {
			if (!present.has(other) || other === entry.citation.chunkId) continue;
			const pair = [entry.citation.chunkId, other].sort() as [string, string];
			pairs.set(pair.join('|'), pair);
		}
	}
	return { ranked, conflicts: [...pairs.keys()].sort().map((key) => ({ chunkIds: pairs.get(key)! })) };
}
