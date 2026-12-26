/**
 * RLM-03 / RLM-04 — deterministic coordinate stages, computed outside the model. Pure.
 *
 *   source pixels -> normalized image position -> image cell
 *                 -> calibrated ground-plane metres -> ground cell -> optional scene transform
 *
 * Only an accepted calibration (reviewed, hash-matched, inside its camera window and region) fills the
 * ground and scene stages. Nothing here produces a height, and depth (relative or otherwise) is never
 * read: it cannot supply metric scale.
 */
import { createHash } from 'node:crypto';
import {
	planarCameraCalibrationV1Schema,
	projectImagePointToPlaneV1,
	type PlanarCameraCalibrationV1,
} from '$lib/splat/planar-camera-calibration-v1.js';
import type { ReviewedCalibrationDecisionV1 } from '$lib/splat/reviewed-ground-plane-track-v1.js';
import type { PointV1, SceneCellObservationV1, SceneCellRequestV1 } from './scene-cell-contract-v1.js';

export type CellV1 = { col: number; row: number };

export type CalibrationResolutionV1 =
	| { status: 'ACCEPTED'; calibration: PlanarCameraCalibrationV1; window: { startPtsUs: number; endPtsUs: number } }
	| { status: 'UNAVAILABLE'; reason: string }
	| { status: 'INVALID'; reason: string };

export type SceneCellCoordinatesV1 = {
	observationId: string;
	sourcePx: { anchor: PointV1; groundContact: PointV1 | null };
	imageNormalized: PointV1;
	imageCell: CellV1 | null;
	gridRevision: string;
	groundPlaneM: PointV1 | null;
	groundCell: CellV1 | null;
	groundGridRevision: string | null;
	scene: { x: number; z: number; transformRevision: string } | null;
	groundUnavailableReason: string | null;
};

/** Same digest the calibration review stores: SHA-256 of the schema-parsed calibration JSON. */
export function calibrationSha256V1(calibration: unknown): string {
	const parsed = planarCameraCalibrationV1Schema.parse(calibration);
	return `sha256:${createHash('sha256').update(JSON.stringify(parsed), 'utf8').digest('hex')}`;
}

/** Missing or unaccepted calibration is UNAVAILABLE; a mismatched or tampered one is INVALID. */
export function resolveSceneCalibrationV1(request: SceneCellRequestV1): CalibrationResolutionV1 {
	const block = request.calibration;
	if (!block) return { status: 'UNAVAILABLE', reason: 'NO_CALIBRATION' };
	const parsed = planarCameraCalibrationV1Schema.safeParse(block.calibration);
	if (!parsed.success) return { status: 'INVALID', reason: 'CALIBRATION_SCHEMA_INVALID' };
	const calibration = parsed.data as unknown as PlanarCameraCalibrationV1;
	if (calibration.evidenceId !== request.evidenceId) return { status: 'INVALID', reason: 'CALIBRATION_EVIDENCE_MISMATCH' };
	if (calibration.sourceRevision !== request.sourceRevision || calibration.analysisRevision !== request.analysisRevision) {
		return { status: 'INVALID', reason: 'CALIBRATION_REVISION_STALE' };
	}
	if (calibration.frameWidth !== request.frame.widthPx || calibration.frameHeight !== request.frame.heightPx) {
		return { status: 'INVALID', reason: 'CALIBRATION_FRAME_SIZE_MISMATCH' };
	}
	const decision = block.decision as Partial<ReviewedCalibrationDecisionV1> | null | undefined;
	if (
		!decision || decision.schema !== 'atlas.planar-camera-calibration-review.v1' ||
		decision.decision !== 'ACCEPTED_FOR_SCENE_PROPOSAL' || decision.sceneAdmission !== 'APPROVED_FOR_SCENE_PROPOSAL'
	) return { status: 'UNAVAILABLE', reason: 'CALIBRATION_NOT_ACCEPTED' };
	if (
		decision.caseId !== request.caseId || decision.evidenceId !== calibration.evidenceId ||
		decision.sourceSha256 !== calibration.sourceRevision || decision.analysisRevision !== calibration.analysisRevision ||
		decision.annotationRevisionId !== block.calibrationRevisionId || decision.canonicalAuthority !== false ||
		decision.calibrationSha256 !== calibrationSha256V1(calibration)
	) return { status: 'INVALID', reason: 'CALIBRATION_REVIEW_MISMATCH' };
	if (calibration.validationStatus !== 'CHECKS_PASSED') return { status: 'UNAVAILABLE', reason: 'CALIBRATION_CHECKS_NOT_PASSED' };
	if (!calibration.calibratedRegionPx) return { status: 'UNAVAILABLE', reason: 'CALIBRATED_REGION_MISSING' };
	const window = decision.cameraFixedWindow;
	if (!window || window.startPtsUs > window.endPtsUs) return { status: 'UNAVAILABLE', reason: 'CAMERA_WINDOW_UNCONFIRMED' };
	return { status: 'ACCEPTED', calibration, window };
}

function cellOf(point: PointV1, origin: PointV1, size: number): CellV1 | null {
	const col = Math.floor((point[0] - origin[0]) / size);
	const row = Math.floor((point[1] - origin[1]) / size);
	return Number.isSafeInteger(col) && Number.isSafeInteger(row) ? { col: col + 0, row: row + 0 } : null;
}

const round6 = (value: number): number => Math.round(value * 1e6) / 1e6 + 0;

export function mapSceneCellV1(
	request: SceneCellRequestV1,
	observation: SceneCellObservationV1,
	calibration: CalibrationResolutionV1 = resolveSceneCalibrationV1(request),
): SceneCellCoordinatesV1 {
	const [x0, y0, x1, y1] = observation.bboxXYXY;
	const anchor: PointV1 = [(x0 + x1) / 2, (y0 + y1) / 2];
	const imageCell = cellOf(anchor, request.grid.originPx, request.grid.cellSizePx);
	const base: SceneCellCoordinatesV1 = {
		observationId: observation.observationId,
		sourcePx: { anchor, groundContact: observation.groundContactPx },
		imageNormalized: [round6(anchor[0] / request.frame.widthPx), round6(anchor[1] / request.frame.heightPx)],
		// Cells left of or above the accepted grid origin are outside the grid.
		imageCell: imageCell && imageCell.col >= 0 && imageCell.row >= 0 ? imageCell : null,
		gridRevision: request.grid.revision,
		groundPlaneM: null,
		groundCell: null,
		groundGridRevision: null,
		scene: null,
		groundUnavailableReason: null,
	};
	const without = (reason: string): SceneCellCoordinatesV1 => ({ ...base, groundUnavailableReason: reason });

	if (calibration.status !== 'ACCEPTED') return without(calibration.reason);
	const contact = observation.groundContactPx;
	if (!contact) return without('NO_GROUND_CONTACT_POINT');
	const { window, calibration: accepted } = calibration;
	if (observation.framePtsUs < window.startPtsUs || observation.framePtsUs > window.endPtsUs) {
		return without('OUTSIDE_CAMERA_WINDOW');
	}
	const region = accepted.calibratedRegionPx!;
	if (contact[0] < region.minX || contact[0] > region.maxX || contact[1] < region.minY || contact[1] > region.maxY) {
		return without('OUTSIDE_CALIBRATED_REGION');
	}
	let projected: readonly [number, number];
	try {
		projected = projectImagePointToPlaneV1(accepted, {
			evidenceId: observation.evidenceId,
			sourceRevision: observation.sourceRevision,
			analysisRevision: observation.analysisRevision,
			frameWidth: observation.imageWidth,
			frameHeight: observation.imageHeight,
			imagePx: contact,
		}).planeM;
	} catch (error) {
		return without(error instanceof Error ? error.message : 'PROJECTION_FAILED');
	}
	const groundPlaneM: PointV1 = [round6(projected[0]), round6(projected[1])];
	const groundGrid = request.calibration!.groundGrid;
	const transform = request.sceneTransform;
	let scene: SceneCellCoordinatesV1['scene'] = null;
	if (transform) {
		const dx = (groundPlaneM[0] - transform.originM[0]) * transform.unitsPerMetre;
		const dz = (groundPlaneM[1] - transform.originM[1]) * transform.unitsPerMetre;
		const cos = Math.cos(transform.yawRadians);
		const sin = Math.sin(transform.yawRadians);
		scene = { x: round6(dx * cos - dz * sin), z: round6(dx * sin + dz * cos), transformRevision: transform.revision };
	}
	return {
		...base,
		groundPlaneM,
		groundCell: cellOf(groundPlaneM, groundGrid.originM, groundGrid.cellSizeM),
		groundGridRevision: groundGrid.revision,
		scene,
	};
}
