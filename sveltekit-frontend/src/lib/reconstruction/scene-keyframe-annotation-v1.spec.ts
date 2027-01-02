// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	detectAffectedPathKeyframesV1,
	frameIndexToPtsUsV1,
	ptsUsToFrameIndexV1,
	scenePathKeyframeV1Schema,
	validatePathKeyframesAgainstSceneV1
} from './scene-keyframe-annotation-v1.js';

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

	it('accepts an optional revision-bound BVH surface anchor (SCENE-11) and exact-frame PTS conversion', () => {
		expect(ptsUsToFrameIndexV1(5_033_333, 30)).toBe(151);
		expect(frameIndexToPtsUsV1(151, 30)).toBe(5_033_333);

		const anchored = scenePathKeyframeV1Schema.parse({
			...base,
			framePtsUs: 5_033_333,
			actorId: 'ACTOR-DRIVER-1',
			surfaceAnchor: {
				schema: 'atlas.barycentric-evidence-anchor.v1',
				anchorId: 'anchor-hood-01',
				meshAssetId: 'mesh-sedan-01',
				assetRevisionSha256: `sha256:${'a'.repeat(64)}`,
				coordinateFrame: 'GLTF_Y_UP_METERS',
				unit: 'meters',
				triangleIndex: 42,
				vertexIndices: [10, 11, 12],
				barycentric: [0.25, 0.5, 0.25],
				localPosition: [0.1, 0.8, 1.2],
				canonicalAuthority: false
			}
		});
		expect(anchored.surfaceAnchor?.triangleIndex).toBe(42);
	});

	it('validates cross-document path existence, PTS bounds, actor/evidence authorization, and path-edit drift (KF4W-03/04)', () => {
		const validKf = scenePathKeyframeV1Schema.parse({
			...base,
			actorId: 'ACTOR-DRIVER-1',
			what: { status: 'hypothesis', text: 'Enters lane', evidenceIds: [evidence] }
		});
		const ok = validatePathKeyframesAgainstSceneV1([validKf], {
			motionPaths: [{ objectId: 'motion/sedan-01', startUs: 0, endUs: 10_000_000, samplePointAtUs: () => [1, 0, 9] }],
			authorizedActorIds: ['ACTOR-DRIVER-1'],
			authorizedEvidenceIds: [evidence]
		});
		expect(ok).toEqual({ valid: true, issues: [] });

		const bad = validatePathKeyframesAgainstSceneV1([validKf], {
			motionPaths: [{ objectId: 'motion/sedan-01', startUs: 0, endUs: 4_000_000, samplePointAtUs: () => [3, 0, 9] }],
			authorizedActorIds: [],
			authorizedEvidenceIds: []
		});
		expect(bad.valid).toBe(false);
		expect(bad.issues.map((i) => i.code)).toEqual([
			'TIMESTAMP_OUT_OF_PATH_INTERVAL',
			'ACTOR_NOT_AUTHORIZED',
			'EVIDENCE_NOT_AUTHORIZED'
		]);

		const drift = detectAffectedPathKeyframesV1([validKf], 'motion/sedan-01', () => [2.5, 0, 9], 0.05);
		expect(drift).toEqual({ affectedIds: [validKf.id], unaffectedIds: [] });
	});
});
