/**
 * CASE-02/03 — authority candidates for one authorized case, from the existing case-linked search and
 * the library citation verifier. Read-only.
 *
 * Currentness is UNKNOWN on purpose: no owner records verified subsequent history yet, so the ranker
 * labels every hit SUPERSEDED_OR_UNCERTAIN or NOT_VERIFIED instead of calling it controlling law.
 */
import { createHash } from 'node:crypto';
import { createLibraryCitationContextManifestV1 } from '../../library/library-citation-provenance-v1.js';
import { searchCaseLinkedAuthorityChunksV1, type StatuteQueryable } from '../../legal/statute-search-v1.js';
import type { AuthorityCandidateV1, JurisdictionLevelV1 } from './authority-ranking-v1.js';
import type { CaseResearchScopeV1 } from './case-research-access-v1.js';
import type { CaseFactV1 } from './case-research-draft-v1.js';

export const CASE_AUTHORITY_RETRIEVAL_REVISION_V1 = 'atlas.case-linked-authority-search.v1' as const;
const LEVELS: readonly string[] = ['federal', 'state', 'county', 'city', 'tribal'];

export async function loadCaseAuthorityCandidatesV1(
	db: StatuteQueryable,
	scope: CaseResearchScopeV1,
	input: { question: string; jurisdiction: string },
): Promise<{ facts: CaseFactV1[]; candidates: AuthorityCandidateV1[] }> {
	const { caseId, actorId, tenantId } = scope;
	const hits = await searchCaseLinkedAuthorityChunksV1(db, { caseId, actorId, ...input });
	const manifest = hits.length
		? await createLibraryCitationContextManifestV1({
			caseId, actorId, authorityJurisdiction: input.jurisdiction,
			candidates: hits.map(({ chunkId }, index) => ({ chunkId, ordinal: index + 1 })),
		})
		: null;
	const entries = [...(manifest?.entries.values() ?? [])].filter((entry) => entry.authority);
	const documentIds = [...new Set(entries.map((entry) => entry.documentId))];
	const { rows } = documentIds.length
		? await db.query(
			`SELECT ld.id::text AS id, to_char(ld.effective_date, 'YYYY-MM-DD') AS effective_date, j.level
			FROM library_documents ld LEFT JOIN jurisdictions j ON j.id = ld.jurisdiction_id
			WHERE ld.id = ANY($1::uuid[])`,
			[documentIds],
		)
		: { rows: [] };
	const documents = new Map(rows.map((row) => [String(row.id), row]));
	const scores = new Map(hits.map((hit) => [hit.chunkId, hit.score]));
	const owned = { tenantId, caseId };

	return {
		facts: [{
			...owned,
			factId: 'research-question',
			text: `Research question (not a case fact): ${input.question}`,
			sourceRevision: `sha256:${createHash('sha256').update(input.question, 'utf8').digest('hex')}`,
		}],
		candidates: entries.flatMap((entry) => {
			const document = documents.get(entry.documentId);
			const level = document?.level;
			// An unknown jurisdiction level cannot be ordered, so the source is left out.
			if (typeof level !== 'string' || !LEVELS.includes(level)) return [];
			const score = scores.get(entry.chunkId);
			return [{
				...owned,
				sourceRef: `library:${entry.documentId}:${entry.documentRevision}:${entry.chunkId}`,
				citation: entry,
				jurisdictionLevel: level as JurisdictionLevelV1,
				issuingBodyId: null,
				effectiveDate: typeof document?.effective_date === 'string' ? document.effective_date : null,
				currentness: 'UNKNOWN' as const,
				directCitationVerified: true,
				similarity: typeof score === 'number' && Number.isFinite(score) ? score : null,
			}];
		}),
	};
}
