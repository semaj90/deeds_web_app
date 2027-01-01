// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { scenePathKeyframeV1Schema } from './scene-keyframe-annotation-v1.js';

const evidence = '11111111-1111-4111-8111-111111111111';
const unknown = { status: 'unknown' };
const base = {
	id: '22222222-2222-4222-8222-222222222222', framePtsUs: 5_000_000, pathObjectId: 'motion/sedan-01', actorId: null,
	point: [1, 0, 9], who: unknown, what: unknown, why: unknown, how: unknown, status: 'LOCAL_DRAFT_ONLY'
};

describe('scene path keyframe v1', () => {
	it('accepts all-unknown claims and evidenced claims', () => {
		expect(scenePathKeyframeV1Schema.safeParse(base).success).toBe(true);
		const claimed = {
			...base,
			what: { status: 'disputed', text: 'Car turns', evidenceIds: [evidence] },
			how: { status: 'hypothesis', description: 'Left turn', evidenceIds: [evidence] }
		};
		expect(scenePathKeyframeV1Schema.safeParse(claimed).success).toBe(true);
	});

	it('rejects text on unknown claims and claims without evidence', () => {
		for (const patch of [
			{ who: { status: 'unknown', text: 'Driver' } },
			{ what: { status: 'hypothesis', text: 'Car turns' } },
			{ why: { status: 'unknown', text: 'Fleeing' } },
			{ how: { status: 'hypothesis', description: 'Left turn' } }
		]) expect(scenePathKeyframeV1Schema.safeParse({ ...base, ...patch }).success).toBe(false);
	});
});
