/**
 * Sizing policy for SPZ viewer markers (SCENE-11 / SCENE-13).
 * Metric size needs both a passing calibration and an entered real-object size.
 * Everything else is a screen-constant UI handle and makes no size claim.
 */
import { markerDiameterM, type AnyCalibrationEvidence } from './calibration.js';

export const SPZ_HANDLE_GLYPH_PX = 28;
export const SPZ_HANDLE_HIT_PX = 44;

export type SpzMarkerSizingV1 =
	| { mode: 'METRIC'; diameterM: number; label: string }
	| { mode: 'HANDLE'; reason: 'UNCALIBRATED' | 'NO_OBJECT_SIZE'; label: string };

/** Pass only a calibration already bound to this splat (`calibrationForEvidenceV1` or `V2`). */
export function resolveSpzMarkerSizingV1(
	calibration: AnyCalibrationEvidence | null | undefined,
	objectSizeM: number | null | undefined,
): SpzMarkerSizingV1 {
	const sized = typeof objectSizeM === 'number' && Number.isFinite(objectSizeM) && objectSizeM > 0;
	try {
		// With no size entered, a placeholder of 1 m only tests the calibration.
		const diameterM = markerDiameterM(sized ? objectSizeM : 1, calibration);
		if (sized) {
			return { mode: 'METRIC', diameterM, label: `Markers drawn ${diameterM} m across in the calibrated frame.` };
		}
		return {
			mode: 'HANDLE',
			reason: 'NO_OBJECT_SIZE',
			label: 'Markers are screen-size handles, not to scale. Enter an object size to draw them in meters.',
		};
	} catch {
		return {
			mode: 'HANDLE',
			reason: 'UNCALIBRATED',
			label: 'Markers are screen-size handles · uncalibrated, no size claim.',
		};
	}
}

/** World length that covers `pixels` CSS pixels at `distance` from a perspective camera. */
export function screenPixelsToWorldV1(
	pixels: number,
	distance: number,
	verticalFovDeg: number,
	viewportHeightPx: number,
): number {
	if (!(distance > 0) || !(viewportHeightPx > 0)) return 0;
	return (2 * distance * Math.tan((verticalFovDeg * Math.PI) / 360) * pixels) / viewportHeightPx;
}

/** World diameters of the drawn glyph and its invisible pick target. */
export function spzMarkerWorldDiametersV1(
	sizing: SpzMarkerSizingV1,
	distance: number,
	verticalFovDeg: number,
	viewportHeightPx: number,
): { glyph: number; hit: number } {
	const hit = screenPixelsToWorldV1(SPZ_HANDLE_HIT_PX, distance, verticalFovDeg, viewportHeightPx);
	if (sizing.mode === 'METRIC') return { glyph: sizing.diameterM, hit: Math.max(sizing.diameterM, hit) };
	return { glyph: screenPixelsToWorldV1(SPZ_HANDLE_GLYPH_PX, distance, verticalFovDeg, viewportHeightPx), hit };
}

export interface SpzMarkerSizeV1 {
	markerId: string;
	evidenceId: string;
	sourceRevision: string;
	sizeMeters: number;
}

/** Saved sizes for one source revision, keyed by marker ID. */
export function spzMarkerSizesForSourceV1(
	sizes: readonly SpzMarkerSizeV1[] | undefined,
	evidenceId: string,
	sourceRevision: string,
): Record<string, number> {
	return Object.fromEntries((sizes ?? [])
		.filter((size) => size.evidenceId === evidenceId && size.sourceRevision === sourceRevision)
		.map((size) => [size.markerId, size.sizeMeters]));
}

/** Replace one marker's saved size; other markers are untouched. */
export function withSpzMarkerSizeV1(
	sizes: readonly SpzMarkerSizeV1[] | undefined,
	next: SpzMarkerSizeV1,
): SpzMarkerSizeV1[] {
	return [...(sizes ?? []).filter((size) => size.markerId !== next.markerId), next];
}
