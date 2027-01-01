/**
 * Evidence text -> scene ontology concept alignment (v1). PROPOSAL_ONLY.
 *
 * Pure function: no database, no network, no writes, no filesystem access.
 * Matches transcript / OCR / description text against the labels of the existing
 * `scene-ontology-catalog-v1.json` (pa:* concepts) using exact normalized token
 * sequences only. No fuzzy, substring, stem, or embedding matching. No new concept IDs.
 *
 * Rules:
 * - A label that maps to more than one catalog concept is AMBIGUOUS and yields no candidate.
 * - Unmatched text stays unmatched (listed by observation index, never guessed).
 * - Every candidate carries its exact UTF-16 span in the original observation text.
 * - A missing or malformed sourceRevision blocks the whole call (no candidates).
 */
import catalog from '$lib/splat/scene-ontology/scene-ontology-catalog-v1.json';

export const EVIDENCE_TEXT_ONTOLOGY_ALIGNMENT_SCHEMA_V1 = 'atlas.evidence-text-ontology-alignment.v1' as const;
export const EVIDENCE_TEXT_ONTOLOGY_CATALOG_SCHEMA_V1 = 'parent-atlas.scene-ontology.catalog.v1' as const;
export const EVIDENCE_TEXT_ONTOLOGY_MAX_OBSERVATIONS_V1 = 200;
export const EVIDENCE_TEXT_ONTOLOGY_MAX_TEXT_CHARS_V1 = 50_000;

export type EvidenceTextObservationKindV1 = 'TRANSCRIPT' | 'OCR' | 'DESCRIPTION';

export interface EvidenceTextObservationV1 {
	kind: EvidenceTextObservationKindV1;
	text: string;
}

export interface EvidenceTextAlignmentScopeV1 {
	caseId: string;
	evidenceId: string;
	sourceRevision: string;
}

export interface EvidenceTextSpanV1 {
	observationIndex: number;
	start: number;
	end: number;
}

export interface EvidenceTextConceptCandidateV1 {
	conceptId: string;
	label: string;
	matchKind: 'EXACT_NORMALIZED_LABEL';
	observationKind: EvidenceTextObservationKindV1;
	matchedText: string;
	span: EvidenceTextSpanV1;
	caseId: string;
	evidenceId: string;
	sourceRevision: string;
	status: 'PROPOSAL_ONLY';
	canonicalAuthority: false;
}

export interface EvidenceTextAmbiguousMatchV1 {
	label: string;
	conceptIds: string[];
	span: EvidenceTextSpanV1;
	matchedText: string;
}

export type EvidenceTextAlignmentBlockReasonV1 =
	| 'SCOPE_INVALID'
	| 'SOURCE_REVISION_MISSING'
	| 'SOURCE_REVISION_MALFORMED'
	| 'OBSERVATIONS_INVALID';

export interface EvidenceTextAlignmentResultV1 {
	schema: typeof EVIDENCE_TEXT_ONTOLOGY_ALIGNMENT_SCHEMA_V1;
	status: 'PROPOSAL_ONLY' | 'BLOCKED';
	canonicalAuthority: false;
	writesPerformed: false;
	blockReason: EvidenceTextAlignmentBlockReasonV1 | null;
	scope: EvidenceTextAlignmentScopeV1 | null;
	catalogSchema: typeof EVIDENCE_TEXT_ONTOLOGY_CATALOG_SCHEMA_V1;
	catalogConceptCount: number;
	candidates: EvidenceTextConceptCandidateV1[];
	ambiguousMatches: EvidenceTextAmbiguousMatchV1[];
	unmatchedObservationIndexes: number[];
}

type CatalogConceptLike = { id: string; label: string };
const CATALOG_CONCEPTS = (catalog as { concepts: CatalogConceptLike[] }).concepts;
const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;
const SOURCE_REVISION_PATTERN = /^sha256:[0-9a-f]{64}$/;
const OBSERVATION_KINDS: readonly string[] = ['TRANSCRIPT', 'OCR', 'DESCRIPTION'];

interface TokenV1 {
	norm: string;
	start: number;
	end: number;
}

function tokenize(text: string): TokenV1[] {
	const out: TokenV1[] = [];
	for (const m of text.matchAll(TOKEN_PATTERN)) {
		const start = m.index ?? 0;
		out.push({
			norm: m[0].normalize('NFKC').toLocaleLowerCase('en-US'),
			start,
			end: start + m[0].length
		});
	}
	return out;
}

// Built once from the catalog. Key = normalized token sequence joined by one space.
const LABEL_INDEX: ReadonlyMap<string, { label: string; conceptIds: string[] }> = (() => {
	const index = new Map<string, { label: string; conceptIds: string[] }>();
	for (const concept of CATALOG_CONCEPTS) {
		const key = tokenize(concept.label).map((t) => t.norm).join(' ');
		if (!key) continue;
		const entry = index.get(key);
		if (entry) entry.conceptIds.push(concept.id);
		else index.set(key, { label: concept.label, conceptIds: [concept.id] });
	}
	return index;
})();
const LABEL_TOKEN_LENGTHS: readonly number[] = [
	...new Set([...LABEL_INDEX.keys()].map((k) => k.split(' ').length))
].sort((a, b) => b - a);

function blocked(reason: EvidenceTextAlignmentBlockReasonV1): EvidenceTextAlignmentResultV1 {
	return {
		schema: EVIDENCE_TEXT_ONTOLOGY_ALIGNMENT_SCHEMA_V1,
		status: 'BLOCKED',
		canonicalAuthority: false,
		writesPerformed: false,
		blockReason: reason,
		scope: null,
		catalogSchema: EVIDENCE_TEXT_ONTOLOGY_CATALOG_SCHEMA_V1,
		catalogConceptCount: CATALOG_CONCEPTS.length,
		candidates: [],
		ambiguousMatches: [],
		unmatchedObservationIndexes: []
	};
}

function isNonEmptyBoundedString(value: unknown, max = 200): value is string {
	return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

/**
 * Align evidence text observations to existing pa:* catalog concepts.
 * Returns PROPOSAL_ONLY candidates; never authorizes, persists, or links anything.
 */
export function alignEvidenceTextToOntologyConceptsV1(
	scope: EvidenceTextAlignmentScopeV1,
	observations: readonly EvidenceTextObservationV1[]
): EvidenceTextAlignmentResultV1 {
	const raw = scope as Partial<EvidenceTextAlignmentScopeV1> | null | undefined;
	if (!raw || typeof raw !== 'object') return blocked('SCOPE_INVALID');
	if (!isNonEmptyBoundedString(raw.caseId) || !isNonEmptyBoundedString(raw.evidenceId)) return blocked('SCOPE_INVALID');
	if (raw.sourceRevision === undefined || raw.sourceRevision === null || raw.sourceRevision === '') {
		return blocked('SOURCE_REVISION_MISSING');
	}
	if (typeof raw.sourceRevision !== 'string' || !SOURCE_REVISION_PATTERN.test(raw.sourceRevision)) {
		return blocked('SOURCE_REVISION_MALFORMED');
	}
	if (!Array.isArray(observations) || observations.length > EVIDENCE_TEXT_ONTOLOGY_MAX_OBSERVATIONS_V1) {
		return blocked('OBSERVATIONS_INVALID');
	}
	for (const obs of observations) {
		if (!obs || typeof obs !== 'object') return blocked('OBSERVATIONS_INVALID');
		if (!OBSERVATION_KINDS.includes(obs.kind)) return blocked('OBSERVATIONS_INVALID');
		if (typeof obs.text !== 'string' || obs.text.length > EVIDENCE_TEXT_ONTOLOGY_MAX_TEXT_CHARS_V1) {
			return blocked('OBSERVATIONS_INVALID');
		}
	}

	const scopeOut: EvidenceTextAlignmentScopeV1 = {
		caseId: raw.caseId as string,
		evidenceId: raw.evidenceId as string,
		sourceRevision: raw.sourceRevision
	};
	const candidates: EvidenceTextConceptCandidateV1[] = [];
	const ambiguousMatches: EvidenceTextAmbiguousMatchV1[] = [];
	const unmatchedObservationIndexes: number[] = [];

	observations.forEach((obs, observationIndex) => {
		const tokens = tokenize(obs.text);
		const claimed = new Uint8Array(tokens.length);
		let matchedInObservation = 0;

		// Longest exact label first, so "dining table" is not also reported as a shorter label inside it.
		for (const len of LABEL_TOKEN_LENGTHS) {
			for (let i = 0; i + len <= tokens.length; i++) {
				let overlaps = false;
				for (let k = i; k < i + len; k++) if (claimed[k]) { overlaps = true; break; }
				if (overlaps) continue;
				const key = tokens.slice(i, i + len).map((t) => t.norm).join(' ');
				const entry = LABEL_INDEX.get(key);
				if (!entry) continue;
				for (let k = i; k < i + len; k++) claimed[k] = 1;
				const span: EvidenceTextSpanV1 = {
					observationIndex,
					start: tokens[i].start,
					end: tokens[i + len - 1].end
				};
				const matchedText = obs.text.slice(span.start, span.end);
				matchedInObservation++;
				if (entry.conceptIds.length !== 1) {
					ambiguousMatches.push({
						label: entry.label,
						conceptIds: [...entry.conceptIds],
						span,
						matchedText
					});
					continue;
				}
				candidates.push({
					conceptId: entry.conceptIds[0],
					label: entry.label,
					matchKind: 'EXACT_NORMALIZED_LABEL',
					observationKind: obs.kind,
					matchedText,
					span,
					caseId: scopeOut.caseId,
					evidenceId: scopeOut.evidenceId,
					sourceRevision: scopeOut.sourceRevision,
					status: 'PROPOSAL_ONLY',
					canonicalAuthority: false
				});
			}
		}
		if (matchedInObservation === 0) unmatchedObservationIndexes.push(observationIndex);
	});

	candidates.sort((a, b) => a.span.observationIndex - b.span.observationIndex || a.span.start - b.span.start);
	ambiguousMatches.sort((a, b) => a.span.observationIndex - b.span.observationIndex || a.span.start - b.span.start);

	return {
		schema: EVIDENCE_TEXT_ONTOLOGY_ALIGNMENT_SCHEMA_V1,
		status: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		writesPerformed: false,
		blockReason: null,
		scope: scopeOut,
		catalogSchema: EVIDENCE_TEXT_ONTOLOGY_CATALOG_SCHEMA_V1,
		catalogConceptCount: CATALOG_CONCEPTS.length,
		candidates,
		ambiguousMatches,
		unmatchedObservationIndexes
	};
}
