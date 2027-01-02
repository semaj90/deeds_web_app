/**
 * Phase 6 COCO-17 <-> Atlas packed visibility conversion bridge.
 *
 * Explicit visibility code mapping (never conflated silently):
 * - Atlas packed: 0 = unlabeled, 1 = visible,  2 = occluded
 * - COCO-17:      0 = unlabeled, 1 = occluded, 2 = visible
 */
export const COCO_VISIBILITY_BRIDGE_REVISION_V1 = 'atlas-coco17-visibility-bridge-v1' as const;
export const COCO17_KEYPOINT_COUNT_V1 = 17 as const;

export type AtlasPackedVisibilityV1 = 0 | 1 | 2;
export type Coco17VisibilityV1 = 0 | 1 | 2;

export function atlasToCocoVisibilityV1(v: number): Coco17VisibilityV1 {
	if (v === 0) return 0;
	if (v === 1) return 2; // Atlas visible -> COCO visible
	if (v === 2) return 1; // Atlas occluded -> COCO occluded
	throw new RangeError(`ATLAS_VISIBILITY_INVALID:${v}`);
}

export function cocoToAtlasVisibilityV1(v: number): AtlasPackedVisibilityV1 {
	if (v === 0) return 0;
	if (v === 1) return 2; // COCO occluded -> Atlas occluded
	if (v === 2) return 1; // COCO visible -> Atlas visible
	throw new RangeError(`COCO_VISIBILITY_INVALID:${v}`);
}

export function convertAtlasSkeletonVisibilityToCoco17V1(
	atlasVis: ArrayLike<number>
): Uint8Array {
	if (atlasVis.length !== COCO17_KEYPOINT_COUNT_V1) {
		throw new RangeError(`EXPECTED_17_LANDMARKS:${atlasVis.length}`);
	}
	const out = new Uint8Array(COCO17_KEYPOINT_COUNT_V1);
	for (let i = 0; i < COCO17_KEYPOINT_COUNT_V1; i++) {
		out[i] = atlasToCocoVisibilityV1(atlasVis[i]!);
	}
	return out;
}

export function convertCoco17VisibilityToAtlasV1(
	cocoVis: ArrayLike<number>
): Uint8Array {
	if (cocoVis.length !== COCO17_KEYPOINT_COUNT_V1) {
		throw new RangeError(`EXPECTED_17_LANDMARKS:${cocoVis.length}`);
	}
	const out = new Uint8Array(COCO17_KEYPOINT_COUNT_V1);
	for (let i = 0; i < COCO17_KEYPOINT_COUNT_V1; i++) {
		out[i] = cocoToAtlasVisibilityV1(cocoVis[i]!);
	}
	return out;
}
