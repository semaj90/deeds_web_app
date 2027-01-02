/**
 * Synthetic multi-modal dataset exporter contract (Section 8).
 *
 * Packages synchronized RGB / depth / segmentation mask / optional COCO-17 landmark frames
 * with SHA-256 digests, explicit `SYNTHETIC_DATASET_ONLY` provenance, asset-disjoint
 * train/val/test split validation, and PFB1-compatible LSB0 object visibility bitsets.
 */
import { z } from 'zod';
import {
	COCO17_KEYPOINT_COUNT_V1,
	convertAtlasSkeletonVisibilityToCoco17V1
} from './coco-visibility-bridge-v1.js';
import { selectProjectedScreenLodV1, type ProjectedLodTierV1 } from './scene-object-focus-lod-v1.js';

export const SYNTHETIC_DATASET_FRAME_SCHEMA_V1 = 'atlas.synthetic-dataset-frame.v1' as const;

const sha256Schema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const vec3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);

export const syntheticDatasetObjectSchemaV1 = z
	.object({
		objectId: z.string().min(1).max(128),
		conceptId: z.string().regex(/^pa:[a-z0-9._/-]{1,96}$/),
		maskLabelId: z.number().int().min(1).max(255),
		visible: z.boolean(),
		worldBoundsMin: vec3Schema,
		worldBoundsMax: vec3Schema,
		projectedPixels: z.number().finite().nonnegative(),
		lodTier: z.enum(['lod0_detail', 'lod1_medium', 'lod2_lowpoly', 'lod3_impostor', 'culled']),
		/** COCO-17 flat array [x0, y0, v0, ..., x16, y16, v16] where v in {0=unlabeled, 1=occluded, 2=visible}. */
		coco17Keypoints: z.array(z.number().finite()).length(COCO17_KEYPOINT_COUNT_V1 * 3).optional()
	})
	.strict();

export const syntheticDatasetFrameSchemaV1 = z
	.object({
		schema: z.literal(SYNTHETIC_DATASET_FRAME_SCHEMA_V1),
		sceneId: z.string().min(1).max(128),
		split: z.enum(['train', 'val', 'test']),
		frameIndex: z.number().int().nonnegative(),
		framePtsUs: z.number().int().nonnegative(),
		width: z.number().int().min(1).max(4096),
		height: z.number().int().min(1).max(4096),
		camera: z
			.object({
				fx: z.number().finite().positive(),
				fy: z.number().finite().positive(),
				cx: z.number().finite(),
				cy: z.number().finite(),
				coordinateFrame: z.literal('GLTF_Y_UP_METERS')
			})
			.strict(),
		artifacts: z
			.object({
				rgbSha256: sha256Schema,
				depthSha256: sha256Schema,
				maskSha256: sha256Schema,
				normalSha256: sha256Schema.optional()
			})
			.strict(),
		objects: z.array(syntheticDatasetObjectSchemaV1).min(1).max(255),
		objectVisibilityBitsetHex: z.string().regex(/^[0-9a-f]+$/),
		provenance: z.literal('SYNTHETIC_DATASET_ONLY'),
		canonicalAuthority: z.literal(false)
	})
	.strict();

export type SyntheticDatasetFrameV1 = z.infer<typeof syntheticDatasetFrameSchemaV1>;

/** PFB1-compatible LSB0 bitset packing for per-frame object visibility (zeroed tail bits). */
export function packObjectVisibilityLsb0V1(visibleFlags: readonly boolean[]): Uint8Array {
	const nBytes = Math.max(1, Math.ceil(visibleFlags.length / 8));
	const out = new Uint8Array(nBytes);
	for (let i = 0; i < visibleFlags.length; i++) {
		if (visibleFlags[i]) out[i >>> 3] |= 1 << (i & 7);
	}
	return out;
}

export function unpackObjectVisibilityLsb0V1(packed: Uint8Array, objectCount: number): boolean[] {
	if (!Number.isInteger(objectCount) || objectCount < 0) {
		throw new RangeError('VISIBILITY_BITSET_INVALID_COUNT');
	}
	const expectedBytes = Math.max(1, Math.ceil(objectCount / 8));
	if (packed.byteLength !== expectedBytes) {
		throw new RangeError(`VISIBILITY_BITSET_LENGTH_MISMATCH:${packed.byteLength}!=${expectedBytes}`);
	}
	const rem = objectCount & 7;
	if (objectCount > 0 && rem !== 0) {
		const tailMask = (0xff << rem) & 0xff;
		if ((packed[packed.byteLength - 1]! & tailMask) !== 0) {
			throw new RangeError('VISIBILITY_BITSET_NONZERO_TAIL_BITS');
		}
	}
	const flags: boolean[] = [];
	for (let i = 0; i < objectCount; i++) {
		flags.push(((packed[i >>> 3]! >>> (i & 7)) & 1) === 1);
	}
	return flags;
}

/** Build a validated synthetic dataset frame record with automatic COCO-17 visibility conversion & LOD tiering. */
export function buildSyntheticDatasetFrameV1(input: {
	sceneId: string;
	split: 'train' | 'val' | 'test';
	frameIndex: number;
	framePtsUs: number;
	width: number;
	height: number;
	camera: { fx: number; fy: number; cx: number; cy: number };
	artifacts: { rgbSha256: string; depthSha256: string; maskSha256: string; normalSha256?: string };
	objects: ReadonlyArray<{
		objectId: string;
		conceptId: string;
		maskLabelId: number;
		visible: boolean;
		worldBoundsMin: readonly [number, number, number];
		worldBoundsMax: readonly [number, number, number];
		projectedPixels: number;
		atlasSkeletonXY?: ReadonlyArray<readonly [number, number]>;
		atlasSkeletonVisibility?: ArrayLike<number>;
	}>;
}): SyntheticDatasetFrameV1 {
	const seenMaskIds = new Set<number>();
	const builtObjects = input.objects.map((obj) => {
		if (seenMaskIds.has(obj.maskLabelId)) {
			throw new RangeError(`DUPLICATE_MASK_LABEL_ID:${obj.maskLabelId}`);
		}
		seenMaskIds.add(obj.maskLabelId);
		const lodTier: ProjectedLodTierV1 = selectProjectedScreenLodV1(obj.projectedPixels);
		let coco17Keypoints: number[] | undefined;
		if (obj.atlasSkeletonXY && obj.atlasSkeletonVisibility) {
			if (obj.atlasSkeletonXY.length !== COCO17_KEYPOINT_COUNT_V1) {
				throw new RangeError(`EXPECTED_17_KEYPOINT_COORDS:${obj.atlasSkeletonXY.length}`);
			}
			const cocoVis = convertAtlasSkeletonVisibilityToCoco17V1(obj.atlasSkeletonVisibility);
			coco17Keypoints = [];
			for (let i = 0; i < COCO17_KEYPOINT_COUNT_V1; i++) {
				const [x, y] = obj.atlasSkeletonXY[i]!;
				coco17Keypoints.push(x, y, cocoVis[i]!);
			}
		}
		return {
			objectId: obj.objectId,
			conceptId: obj.conceptId,
			maskLabelId: obj.maskLabelId,
			visible: obj.visible,
			worldBoundsMin: [obj.worldBoundsMin[0], obj.worldBoundsMin[1], obj.worldBoundsMin[2]] as [number, number, number],
			worldBoundsMax: [obj.worldBoundsMax[0], obj.worldBoundsMax[1], obj.worldBoundsMax[2]] as [number, number, number],
			projectedPixels: obj.projectedPixels,
			lodTier,
			...(coco17Keypoints ? { coco17Keypoints } : {})
		};
	});

	const bitset = packObjectVisibilityLsb0V1(builtObjects.map((o) => o.visible));
	const hex = Array.from(bitset, (b) => b.toString(16).padStart(2, '0')).join('');

	return syntheticDatasetFrameSchemaV1.parse({
		schema: SYNTHETIC_DATASET_FRAME_SCHEMA_V1,
		sceneId: input.sceneId,
		split: input.split,
		frameIndex: input.frameIndex,
		framePtsUs: input.framePtsUs,
		width: input.width,
		height: input.height,
		camera: { ...input.camera, coordinateFrame: 'GLTF_Y_UP_METERS' },
		artifacts: input.artifacts,
		objects: builtObjects,
		objectVisibilityBitsetHex: hex,
		provenance: 'SYNTHETIC_DATASET_ONLY',
		canonicalAuthority: false
	});
}

/** Fail closed if any sceneId appears in more than one split (prevents frame-leakage across train/val/test). */
export function assertAssetDisjointSplitsV1(frames: readonly Pick<SyntheticDatasetFrameV1, 'sceneId' | 'split'>[]): void {
	const sceneToSplit = new Map<string, string>();
	for (const frame of frames) {
		const prev = sceneToSplit.get(frame.sceneId);
		if (prev && prev !== frame.split) {
			throw new Error(`SYNTHETIC_SPLIT_LEAKAGE:${frame.sceneId}:${prev}!=${frame.split}`);
		}
		sceneToSplit.set(frame.sceneId, frame.split);
	}
}
