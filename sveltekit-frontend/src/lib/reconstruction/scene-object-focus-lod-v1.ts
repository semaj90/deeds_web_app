/**
 * Automatic camera framing & projected screen-space LOD with hysteresis.
 *
 * Reuses existing `frameBoundingBoxV1` from `scene-camera-spline-v1.ts` + `THREE.Box3.setFromObject`.
 * Enforces reconstruction policy: `focus-object`, `orbit-object`, and `evidence-inspection`
 * move the CAMERA only — never mutating the recorded evidence object's world transform.
 */
import * as THREE from 'three';
import {
	frameBoundingBoxV1,
	type CameraProjectionV1,
	type CameraSplinePointV1,
	type SuggestedViewV1
} from './scene-camera-spline-v1.js';

export const SCENE_OBJECT_FOCUS_LOD_REVISION_V1 = 'atlas-scene-object-focus-lod-v1' as const;

export type ObjectInspectionModeV1 =
	| 'focus-object'
	| 'orbit-object'
	| 'inspect-asset'
	| 'edit-object'
	| 'dialogue'
	| 'evidence-inspection';

export interface ObjectFocusShotV1 {
	readonly revision: typeof SCENE_OBJECT_FOCUS_LOD_REVISION_V1;
	readonly mode: ObjectInspectionModeV1;
	readonly movesTarget: 'camera' | 'presentation-copy' | 'draft-object';
	readonly mutatesRecordedScene: boolean;
	readonly shot: CameraSplinePointV1;
	readonly boundsMin: readonly [number, number, number];
	readonly boundsMax: readonly [number, number, number];
}

export function resolveInspectionMovementPolicyV1(mode: ObjectInspectionModeV1): {
	movesTarget: 'camera' | 'presentation-copy' | 'draft-object';
	mutatesRecordedScene: boolean;
} {
	if (mode === 'inspect-asset') {
		return { movesTarget: 'presentation-copy', mutatesRecordedScene: false };
	}
	if (mode === 'edit-object') {
		return { movesTarget: 'draft-object', mutatesRecordedScene: true };
	}
	return { movesTarget: 'camera', mutatesRecordedScene: false };
}

/** Frame a Three.js Object3D using its world-space Box3 and existing `frameBoundingBoxV1`. */
export function focusSceneObjectV1(
	object: THREE.Object3D,
	options: {
		mode?: ObjectInspectionModeV1;
		view?: SuggestedViewV1;
		projection?: CameraProjectionV1;
		fov?: number;
		aspect?: number;
		margin?: number;
	} = {}
): ObjectFocusShotV1 {
	const mode = options.mode ?? 'focus-object';
	object.updateWorldMatrix(true, true);
	const bounds = new THREE.Box3().setFromObject(object);
	if (bounds.isEmpty()) {
		throw new RangeError('SCENE_OBJECT_BOUNDS_EMPTY');
	}
	const shot = frameBoundingBoxV1(bounds, options.view ?? 'front', {
		projection: options.projection ?? 'perspective',
		fov: options.fov ?? 45,
		aspect: options.aspect ?? 16 / 9,
		margin: options.margin ?? 1.15
	});
	const policy = resolveInspectionMovementPolicyV1(mode);
	return {
		revision: SCENE_OBJECT_FOCUS_LOD_REVISION_V1,
		mode,
		...policy,
		shot,
		boundsMin: [bounds.min.x, bounds.min.y, bounds.min.z],
		boundsMax: [bounds.max.x, bounds.max.y, bounds.max.z]
	};
}

export type ProjectedLodTierV1 =
	| 'lod0_detail'
	| 'lod1_medium'
	| 'lod2_lowpoly'
	| 'lod3_impostor'
	| 'culled';

/**
 * Select representation tier from projected screen size (px) with hysteresis to avoid
 * LOD thrashing near threshold boundaries:
 *   > 400 px   -> lod0_detail (detailed GLB + high-res textures)
 *   128..400   -> lod1_medium
 *   32..127    -> lod2_lowpoly
 *   4..31      -> lod3_impostor (billboard / UV card)
 *   < 4 px     -> culled
 */
export function selectProjectedScreenLodV1(
	projectedPixels: number,
	previousTier: ProjectedLodTierV1 | null = null,
	hysteresisFraction = 0.1
): ProjectedLodTierV1 {
	if (!Number.isFinite(projectedPixels) || projectedPixels < 0) {
		throw new RangeError(`INVALID_PROJECTED_PIXELS:${projectedPixels}`);
	}
	if (!Number.isFinite(hysteresisFraction) || hysteresisFraction < 0 || hysteresisFraction > 0.35) {
		throw new RangeError(`INVALID_HYSTERESIS:${hysteresisFraction}`);
	}
	const lo = (threshold: number) => threshold * (1 - hysteresisFraction);
	const hi = (threshold: number) => threshold * (1 + hysteresisFraction);

	if (previousTier === 'lod0_detail' && projectedPixels >= lo(400)) return 'lod0_detail';
	if (previousTier === 'lod1_medium' && projectedPixels >= lo(128) && projectedPixels <= hi(400)) return 'lod1_medium';
	if (previousTier === 'lod2_lowpoly' && projectedPixels >= lo(32) && projectedPixels < hi(128)) return 'lod2_lowpoly';
	if (previousTier === 'lod3_impostor' && projectedPixels >= lo(4) && projectedPixels < hi(32)) return 'lod3_impostor';
	if (previousTier === 'culled' && projectedPixels < hi(4)) return 'culled';

	if (projectedPixels > 400) return 'lod0_detail';
	if (projectedPixels >= 128) return 'lod1_medium';
	if (projectedPixels >= 32) return 'lod2_lowpoly';
	if (projectedPixels >= 4) return 'lod3_impostor';
	return 'culled';
}

/** Estimate vertical projected pixel height of an object of `heightMeters` at `distanceMeters`. */
export function estimateProjectedHeightPixelsV1(
	heightMeters: number,
	distanceMeters: number,
	fovDeg: number,
	viewportHeightPx: number
): number {
	if (
		!Number.isFinite(heightMeters) ||
		heightMeters <= 0 ||
		!Number.isFinite(distanceMeters) ||
		distanceMeters <= 0 ||
		!Number.isFinite(fovDeg) ||
		fovDeg <= 0 ||
		fovDeg >= 179 ||
		!Number.isFinite(viewportHeightPx) ||
		viewportHeightPx <= 0
	) {
		throw new RangeError('INVALID_PROJECTION_PARAMETERS');
	}
	const visibleHeightMeters = 2 * distanceMeters * Math.tan((fovDeg * Math.PI) / 360);
	return (heightMeters / visibleHeightMeters) * viewportHeightPx;
}
