import { describe, expect, it } from 'vitest';
import {
	SYNTHETIC_DATASET_FRAME_SCHEMA_V1,
	assertAssetDisjointSplitsV1,
	buildSyntheticDatasetFrameV1,
	packObjectVisibilityLsb0V1,
	unpackObjectVisibilityLsb0V1
} from './synthetic-dataset-exporter-v1.js';

const sha = (ch: string) => `sha256:${ch.repeat(64)}`;

describe('synthetic-dataset-exporter-v1', () => {
	it('builds a synchronized frame with COCO-17 visibility conversion, LOD tiering, and PFB1 LSB0 visibility bitset', () => {
		const xy17 = Array.from({ length: 17 }, (_, i) => [100 + i * 2, 200 + i] as const);
		// Atlas packed: 1=visible -> COCO 2, 2=occluded -> COCO 1, 0=unlabeled -> COCO 0
		const atlasVis = Uint8Array.of(1, 2, 0, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1);

		const frame = buildSyntheticDatasetFrameV1({
			sceneId: 'classroom-synth-01',
			split: 'train',
			frameIndex: 12,
			framePtsUs: 400_000,
			width: 640,
			height: 480,
			camera: { fx: 800, fy: 800, cx: 319.5, cy: 239.5 },
			artifacts: { rgbSha256: sha('a'), depthSha256: sha('b'), maskSha256: sha('c') },
			objects: [
				{
					objectId: 'classroom/teacher-desk',
					conceptId: 'pa:furniture.desk',
					maskLabelId: 1,
					visible: true,
					worldBoundsMin: [-1, 0, -1],
					worldBoundsMax: [1, 0.8, 1],
					projectedPixels: 280
				},
				{
					objectId: 'classroom/human-01',
					conceptId: 'pa:actor.human',
					maskLabelId: 2,
					visible: false,
					worldBoundsMin: [-0.4, 0, -0.4],
					worldBoundsMax: [0.4, 1.75, 0.4],
					projectedPixels: 440,
					atlasSkeletonXY: xy17,
					atlasSkeletonVisibility: atlasVis
				}
			]
		});

		expect(frame.schema).toBe(SYNTHETIC_DATASET_FRAME_SCHEMA_V1);
		expect(frame.provenance).toBe('SYNTHETIC_DATASET_ONLY');
		expect(frame.canonicalAuthority).toBe(false);
		expect(frame.objects[0]?.lodTier).toBe('lod1_medium');
		expect(frame.objects[1]?.lodTier).toBe('lod0_detail');
		// First 3 keypoints converted: Atlas (1, 2, 0) -> COCO (2, 1, 0)
		expect(frame.objects[1]?.coco17Keypoints?.[2]).toBe(2);
		expect(frame.objects[1]?.coco17Keypoints?.[5]).toBe(1);
		expect(frame.objects[1]?.coco17Keypoints?.[8]).toBe(0);
		// Visibility bitset: obj 0 visible (bit 0 = 1), obj 1 hidden (bit 1 = 0) -> 0x01
		expect(frame.objectVisibilityBitsetHex).toBe('01');
	});

	it('enforces asset-disjoint train/val/test splits and PFB1 LSB0 zeroed tail bits', () => {
		expect(() =>
			assertAssetDisjointSplitsV1([
				{ sceneId: 'scene-a', split: 'train' },
				{ sceneId: 'scene-b', split: 'val' },
				{ sceneId: 'scene-a', split: 'train' }
			])
		).not.toThrow();

		expect(() =>
			assertAssetDisjointSplitsV1([
				{ sceneId: 'scene-a', split: 'train' },
				{ sceneId: 'scene-a', split: 'test' }
			])
		).toThrow('SYNTHETIC_SPLIT_LEAKAGE:scene-a:train!=test');

		const packed = packObjectVisibilityLsb0V1([true, false, true]);
		expect(unpackObjectVisibilityLsb0V1(packed, 3)).toEqual([true, false, true]);
		packed[0] |= 0x80;
		expect(() => unpackObjectVisibilityLsb0V1(packed, 3)).toThrow('VISIBILITY_BITSET_NONZERO_TAIL_BITS');
	});
});
