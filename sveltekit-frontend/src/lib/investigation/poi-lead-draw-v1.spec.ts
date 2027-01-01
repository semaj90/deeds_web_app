// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { drawPoiLeadV1, UNKNOWN_PERSON_V1, type PoiLeadRequestV1 } from './poi-lead-draw-v1.js';

const finding = (evidenceId: string, poiId: string, pIfInvolved: number, pIfNotInvolved: number, dependencyGroup?: string) =>
	({ evidenceId, poiId, pIfInvolved, pIfNotInvolved, dependencyGroup });
const request: PoiLeadRequestV1 = {
	candidates: [{ poiId: 'a' }, { poiId: 'b' }, { poiId: 'c', cleared: true }],
	findings: [finding('e1', 'a', 0.9, 0.1)],
	seed: 7
};
const of = (r: ReturnType<typeof drawPoiLeadV1>, id: string) => r.ranked.find((row) => row.poiId === id)!;

describe('poi lead draw v1', () => {
	it('applies Bayes over candidates and the unknown person', () => {
		const result = drawPoiLeadV1(request);
		// weights: a 0.25 * 9, b 0.25, unknown 0.5
		expect(of(result, 'a').posterior).toBeCloseTo(0.75, 10);
		expect(of(result, UNKNOWN_PERSON_V1).posterior).toBeCloseTo(1 / 6, 10);
		expect(of(result, 'a').withoutStrongest).toBeCloseTo(0.25, 10);
		expect(result.excludedCleared).toEqual(['c']);
		expect(result.authority).toBe('PROPOSAL_ONLY');
	});

	it('counts one source once and replays with the same seed', () => {
		const doubled = { ...request, findings: [finding('e1', 'a', 0.9, 0.1, 'cam'), finding('e2', 'a', 0.8, 0.1, 'cam')] };
		expect(of(drawPoiLeadV1(doubled), 'a').posterior).toBeCloseTo(0.75, 10);
		expect(drawPoiLeadV1(request)).toEqual(drawPoiLeadV1(request));
	});

	it('draws in proportion to the posterior', () => {
		const counts: Record<string, number> = {};
		for (let seed = 0; seed < 4000; seed++) {
			const { drawn } = drawPoiLeadV1({ ...request, seed });
			counts[drawn] = (counts[drawn] ?? 0) + 1;
		}
		expect(counts.a! / 4000).toBeCloseTo(0.75, 1);
		expect(counts.c).toBeUndefined();
	});

	it('rejects findings about people who are not candidates', () => {
		expect(() => drawPoiLeadV1({ ...request, findings: [finding('e9', 'z', 0.5, 0.5)] })).toThrow();
	});
});
