// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { heatDiffusionV1, searchPoiLeadsV1 } from './poi-lead-search-v1.js';

const base = { candidates: [{ poiId: 'a' }, { poiId: 'b' }, { poiId: 'c' }], findings: [], seed: 3, trials: 200 };

describe('poi lead search v1', () => {
	it('conserves diffusion mass and gives closer nodes more heat', () => {
		const heat = heatDiffusionV1([{ a: 'scene', b: 'a' }, { a: 'a', b: 'b' }], ['scene']);
		expect([...heat.values()].reduce((x, y) => x + y, 0)).toBeCloseTo(1, 6);
		expect(heat.get('a')!).toBeGreaterThan(heat.get('b')!);
	});

	it('lets the graph move the prior only a little and flags graph-only rows', () => {
		const result = searchPoiLeadsV1({ ...base, edges: [{ a: 'scene', b: 'a' }], seedNodes: ['scene'] });
		const [first] = result.ranked.filter((r) => r.poiId !== 'UNKNOWN_PERSON');
		expect(first!.poiId).toBe('a');
		expect(first!.graphOnly).toBe(true);
		expect(first!.posterior).toBeLessThan(0.35);
	});

	it('keeps a person with evidence outside the PageRank shortlist', () => {
		const result = searchPoiLeadsV1({
			...base, pagerank: { a: 3, b: 2, c: 1 }, topK: 1,
			findings: [{ evidenceId: 'e1', poiId: 'c', pIfInvolved: 0.9, pIfNotInvolved: 0.1 }]
		});
		expect(result.ranked.map((r) => r.poiId).sort()).toEqual(['UNKNOWN_PERSON', 'a', 'c']);
	});

	it('searches for the most informative check first and replays', () => {
		const input = {
			...base,
			checks: [
				{ checkId: 'useless', poiId: 'a', pIfInvolved: 0.5, pIfNotInvolved: 0.5 },
				{ checkId: 'sharp', poiId: 'a', pIfInvolved: 0.99, pIfNotInvolved: 0.01 }
			]
		};
		const result = searchPoiLeadsV1(input);
		expect(result.nextChecks[0]!.checkId).toBe('sharp');
		expect(searchPoiLeadsV1(input)).toEqual(result);
	});
});
