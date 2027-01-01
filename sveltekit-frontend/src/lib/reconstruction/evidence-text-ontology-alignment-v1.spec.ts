import { describe, expect, it } from 'vitest';
import catalog from '$lib/splat/scene-ontology/scene-ontology-catalog-v1.json';
import {
	alignEvidenceTextToOntologyConceptsV1,
	type EvidenceTextAlignmentScopeV1
} from './evidence-text-ontology-alignment-v1.js';

const REV = `sha256:${'a'.repeat(64)}`;
const scope: EvidenceTextAlignmentScopeV1 = { caseId: 'case-1', evidenceId: 'ev-1', sourceRevision: REV };
const CATALOG_IDS = new Set((catalog as { concepts: { id: string }[] }).concepts.map((c) => c.id));

describe('evidence text -> pa:* concept alignment (proposal only)', () => {
	it('matches an exact catalog label and reports its source span', () => {
		const text = 'The witness described a Studio and nothing else.';
		const r = alignEvidenceTextToOntologyConceptsV1(scope, [{ kind: 'TRANSCRIPT', text }]);
		expect(r.status).toBe('PROPOSAL_ONLY');
		expect(r.canonicalAuthority).toBe(false);
		expect(r.writesPerformed).toBe(false);
		expect(r.candidates).toHaveLength(1);
		const c = r.candidates[0];
		expect(c.conceptId).toBe('pa:space.building.studio');
		expect(c.matchKind).toBe('EXACT_NORMALIZED_LABEL');
		expect(c.span).toEqual({ observationIndex: 0, start: text.indexOf('Studio'), end: text.indexOf('Studio') + 6 });
		expect(text.slice(c.span.start, c.span.end)).toBe(c.matchedText);
		expect(c.status).toBe('PROPOSAL_ONLY');
		expect(c.canonicalAuthority).toBe(false);
		expect(c.sourceRevision).toBe(REV);
		expect(c.caseId).toBe('case-1');
		expect(c.evidenceId).toBe('ev-1');
	});

	it('normalizes case, punctuation and whitespace but nothing else', () => {
		const r = alignEvidenceTextToOntologyConceptsV1(scope, [
			{ kind: 'OCR', text: '  STAIRCASE!!  ' },
			{ kind: 'DESCRIPTION', text: 'the   Hallway!   was empty' }
		]);
		const ids = r.candidates.map((c) => c.conceptId);
		expect(ids).toContain('pa:geometry.composite.staircase');
		expect(ids).toContain('pa:space.room.hallway');
	});

	it('does no fuzzy, plural, stem or typo matching', () => {
		const r = alignEvidenceTextToOntologyConceptsV1(scope, [
			{ kind: 'TRANSCRIPT', text: 'studios, staircases, kitchenn, hallways, stud io' }
		]);
		expect(r.candidates).toEqual([]);
		expect(r.unmatchedObservationIndexes).toEqual([0]);
	});

	it('keeps unmatched text unmatched and never invents a concept', () => {
		const r = alignEvidenceTextToOntologyConceptsV1(scope, [
			{ kind: 'TRANSCRIPT', text: 'nothing relevant here at all' },
			{ kind: 'TRANSCRIPT', text: 'a Kitchen and a Bathroom' }
		]);
		expect(r.unmatchedObservationIndexes).toEqual([0]);
		expect(r.candidates.map((c) => c.conceptId).sort()).toEqual(
			['pa:space.room.bathroom', 'pa:space.room.kitchen'].sort()
		);
		for (const c of r.candidates) expect(CATALOG_IDS.has(c.conceptId)).toBe(true);
	});

	it('reports labels shared by several concepts as ambiguous with no candidate', () => {
		const r = alignEvidenceTextToOntologyConceptsV1(scope, [{ kind: 'TRANSCRIPT', text: 'a dining table' }]);
		expect(r.candidates).toEqual([]);
		expect(r.ambiguousMatches).toHaveLength(1);
		expect(r.ambiguousMatches[0].label).toBe('Table');
		expect(r.ambiguousMatches[0].conceptIds.length).toBeGreaterThan(1);
		expect(r.unmatchedObservationIndexes).toEqual([]);
	});

	it('prefers the longest exact label and does not double-count tokens inside it', () => {
		// "Studio" is unique; a multi-token catalog label must win over any shorter label inside it.
		const r = alignEvidenceTextToOntologyConceptsV1(scope, [{ kind: 'TRANSCRIPT', text: 'Studio Kitchen' }]);
		expect(r.candidates.map((c) => c.matchedText)).toEqual(['Studio', 'Kitchen']);
	});

	it('returns no candidates and no unmatched noise for empty text', () => {
		const r = alignEvidenceTextToOntologyConceptsV1(scope, [{ kind: 'TRANSCRIPT', text: '' }]);
		expect(r.candidates).toEqual([]);
		expect(r.unmatchedObservationIndexes).toEqual([0]);
		expect(r.status).toBe('PROPOSAL_ONLY');
	});

	it('blocks when sourceRevision is missing', () => {
		const obs = [{ kind: 'TRANSCRIPT' as const, text: 'Studio' }];
		for (const bad of [undefined, null, '']) {
			const r = alignEvidenceTextToOntologyConceptsV1(
				{ ...scope, sourceRevision: bad as unknown as string },
				obs
			);
			expect(r.status).toBe('BLOCKED');
			expect(r.blockReason).toBe('SOURCE_REVISION_MISSING');
			expect(r.candidates).toEqual([]);
		}
	});

	it('blocks when sourceRevision is malformed', () => {
		const obs = [{ kind: 'TRANSCRIPT' as const, text: 'Studio' }];
		for (const bad of [
			'sha256:' + 'A'.repeat(64),
			'sha256:' + 'a'.repeat(63),
			'md5:' + 'a'.repeat(32),
			'a'.repeat(64),
			`sha256:${'a'.repeat(64)}\n`
		]) {
			const r = alignEvidenceTextToOntologyConceptsV1({ ...scope, sourceRevision: bad }, obs);
			expect(r.status).toBe('BLOCKED');
			expect(r.blockReason).toBe('SOURCE_REVISION_MALFORMED');
			expect(r.candidates).toEqual([]);
		}
	});

	it('blocks on invalid scope and malformed observations', () => {
		expect(alignEvidenceTextToOntologyConceptsV1({ ...scope, caseId: '' }, []).blockReason).toBe('SCOPE_INVALID');
		expect(alignEvidenceTextToOntologyConceptsV1({ ...scope, evidenceId: '  ' }, []).blockReason).toBe('SCOPE_INVALID');
		expect(
			alignEvidenceTextToOntologyConceptsV1(scope, [{ kind: 'VIDEO' as never, text: 'Studio' }]).blockReason
		).toBe('OBSERVATIONS_INVALID');
		expect(
			alignEvidenceTextToOntologyConceptsV1(scope, [{ kind: 'OCR', text: 'x'.repeat(50_001) }]).blockReason
		).toBe('OBSERVATIONS_INVALID');
	});

	it('reports the catalog size it matched against', () => {
		const r = alignEvidenceTextToOntologyConceptsV1(scope, []);
		expect(r.catalogConceptCount).toBe(CATALOG_IDS.size);
		expect(r.catalogSchema).toBe('parent-atlas.scene-ontology.catalog.v1');
	});
});
