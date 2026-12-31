/**
 * Splat calibration: a similarity transform (uniform scale + rotation + translation)
 * that maps Gaussian-splat coordinates (unitless) into a calibrated scene in meters.
 * V1 calibrations are yaw-only (`calibrate`); V2 calibrations solve full rotation (`calibrateSimilarity3d`).
 *
 * Engine-agnostic. No Three/Babylon/PlayCanvas imports. Adapters live beside this file.
 *
 * Convention: p_world = s * Ry(yaw) * p_splat + t, with Ry matching Three.js Matrix4.makeRotationY.
 */
import { z } from 'zod';

export type Vec3 = readonly [number, number, number];

export interface SimilarityTransform {
	scale: number;
	yawRad: number;
	translation: Vec3;
}

export interface CalibrationAnchor {
	id: string;
	/** Position in splat coordinates (unitless). */
	splat: Vec3;
	/** Measured position in the calibrated scene, meters. */
	worldM: Vec3;
}

const vec3Schema = z
	.tuple([z.number(), z.number(), z.number()])
	.transform((v): Vec3 => [v[0], v[1], v[2]]);

const anchorRequestSchema = z.object({
	id: z.string().min(1).max(100),
	splat: vec3Schema,
	worldM: vec3Schema
});

export const calibrationRequestSchema = z.object({
	splat: z.object({
		format: z.literal('spz'),
		sha256: z.string().regex(/^[a-f0-9]{64}$/, 'sha256 must be 64 lowercase hex chars'),
		uri: z.url().optional()
	}),
	anchors: z.array(anchorRequestSchema).min(2).max(16),
	toleranceM: z.number().positive().max(0.5).default(0.02)
});

export type CalibrationRequest = z.infer<typeof calibrationRequestSchema>;

/** Contract version of the full-rotation calibration. V1 payloads carry no version field. */
export const SPLAT_CALIBRATION_V2 = 'atlas.splat-calibration.v2';

export const calibrationRequestV2Schema = z
	.object({
		contractVersion: z.literal(SPLAT_CALIBRATION_V2),
		splat: calibrationRequestSchema.shape.splat,
		fitAnchors: z.array(anchorRequestSchema).min(3).max(16),
		/** Held out of the fit. With none, the verdict is FAIL. */
		checkAnchors: z.array(anchorRequestSchema).max(16).default([]),
		toleranceM: calibrationRequestSchema.shape.toleranceM
	})
	.strict();

const EPS = 1e-9;

function assertFinitePoints(anchor: CalibrationAnchor): void {
	if (![...anchor.splat, ...anchor.worldM].every((v) => Number.isFinite(v))) {
		throw new Error('CALIBRATION_ANCHOR_NOT_FINITE');
	}
}

function dist3(a: Vec3, b: Vec3): number {
	return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

/** Apply Ry(yaw) to a vector, matching Three.js makeRotationY. */
function rotateY(p: Vec3, yaw: number): Vec3 {
	const c = Math.cos(yaw);
	const s = Math.sin(yaw);
	return [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]];
}

/** Apply the transform to a splat-space point, returning meters. */
export function applyTransform(t: SimilarityTransform, p: Vec3): Vec3 {
	const r = rotateY(p, t.yawRad);
	return [
		t.scale * r[0] + t.translation[0],
		t.scale * r[1] + t.translation[1],
		t.scale * r[2] + t.translation[2]
	];
}

/**
 * Solve the similarity transform from two anchors.
 * Scale comes from the 3D distance ratio. Yaw comes from the XZ direction.
 * Translation places anchor A exactly on its measured position.
 * Throws if the anchors coincide, since the transform is then undefined.
 */
export function solveTwoAnchorTransform(a: CalibrationAnchor, b: CalibrationAnchor): SimilarityTransform {
	assertFinitePoints(a);
	assertFinitePoints(b);
	const splatDist = dist3(a.splat, b.splat);
	const worldDist = dist3(a.worldM, b.worldM);
	if (splatDist < EPS) throw new Error('CALIBRATION_ANCHORS_COINCIDE_IN_SPLAT_SPACE');
	if (worldDist < EPS) throw new Error('CALIBRATION_ANCHORS_COINCIDE_IN_WORLD_SPACE');

	const scale = worldDist / splatDist;

	const sx = b.splat[0] - a.splat[0];
	const sz = b.splat[2] - a.splat[2];
	const tx = b.worldM[0] - a.worldM[0];
	const tz = b.worldM[2] - a.worldM[2];
	const splatXZ = Math.hypot(sx, sz);
	const worldXZ = Math.hypot(tx, tz);
	if (splatXZ < EPS || worldXZ < EPS) {
		throw new Error('CALIBRATION_ANCHORS_VERTICAL_UNSUPPORTED');
	}

	// Rotation about Y that carries the splat XZ direction onto the world XZ direction.
	const yawRad = Math.atan2(sz, sx) - Math.atan2(tz, tx);

	const rotatedA = rotateY(a.splat, yawRad);
	const translation: Vec3 = [
		a.worldM[0] - scale * rotatedA[0],
		a.worldM[1] - scale * rotatedA[1],
		a.worldM[2] - scale * rotatedA[2]
	];

	return { scale, yawRad, translation };
}

export interface CalibrationResult {
	transform: SimilarityTransform;
	residualsM: Array<{ id: string; residualM: number }>;
	maxResidualM: number;
	toleranceM: number;
	/** Anchors beyond the two fitted ones that are distinct from both in splat and world space. */
	independentCheckCount: number;
	pass: boolean;
	failureReason: 'NO_INDEPENDENT_CHECK_ANCHOR' | 'RESIDUAL_EXCEEDS_TOLERANCE' | null;
}

/** Rule name recorded on calibrations that require separated, non-collinear check anchors. */
export const CALIBRATION_CHECK_RULE_V1 = 'SEPARATED_NONCOLLINEAR_V1';
/** A check anchor must be this fraction of the fit baseline away from both fit anchors and their line. */
export const CHECK_ANCHOR_MIN_FRACTION = 0.1;

/** True when `p` is far enough from `a`, `b` and the line through them to test the fit. */
function isSeparatedCheck(a: Vec3, b: Vec3, p: Vec3): boolean {
	const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
	const ap: Vec3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
	const baseline = Math.hypot(...ab);
	const minimum = baseline * CHECK_ANCHOR_MIN_FRACTION;
	const offLine = Math.hypot(
		ab[1] * ap[2] - ab[2] * ap[1],
		ab[2] * ap[0] - ab[0] * ap[2],
		ab[0] * ap[1] - ab[1] * ap[0]
	) / baseline;
	return dist3(a, p) >= minimum && dist3(b, p) >= minimum && offLine >= minimum;
}

/** The inputs a calibration verdict is recomputed from, e.g. the manifest's `calibration` block. */
export interface CalibrationEvidence {
	anchors: readonly CalibrationAnchor[];
	toleranceM: number;
	/** Absent on calibrations saved before the rule existed; they keep the distinct-point check. */
	checkRule?: typeof CALIBRATION_CHECK_RULE_V1;
}

/**
 * Solve from the first two anchors, then measure residuals on every anchor.
 * Anchors 0 and 1 are used by the fit (A is exact; B keeps any scale/height mismatch as residual).
 * PASS needs at least one independent check anchor and every residual within tolerance.
 */
export function calibrate(
	anchors: readonly CalibrationAnchor[],
	toleranceM: number,
	{ requireSeparatedChecks = true }: { requireSeparatedChecks?: boolean } = {}
): CalibrationResult {
	if (anchors.length < 2) throw new Error('CALIBRATION_NEEDS_TWO_ANCHORS');
	if (!Number.isFinite(toleranceM) || toleranceM <= 0) throw new Error('CALIBRATION_TOLERANCE_INVALID');
	anchors.forEach(assertFinitePoints);
	if (new Set(anchors.map((a) => a.id)).size !== anchors.length) {
		throw new Error('CALIBRATION_ANCHOR_IDS_NOT_UNIQUE');
	}
	const transform = solveTwoAnchorTransform(anchors[0], anchors[1]);
	const residualsM = anchors.map((anc) => ({
		id: anc.id,
		residualM: dist3(applyTransform(transform, anc.splat), anc.worldM)
	}));
	const maxResidualM = Math.max(...residualsM.map((r) => r.residualM));
	const fitted = anchors.slice(0, 2);
	const independentCheckCount = anchors
		.slice(2)
		.filter((check) =>
			requireSeparatedChecks
				? isSeparatedCheck(fitted[0].splat, fitted[1].splat, check.splat) &&
					isSeparatedCheck(fitted[0].worldM, fitted[1].worldM, check.worldM)
				: fitted.every(
						(f) => dist3(f.splat, check.splat) >= EPS && dist3(f.worldM, check.worldM) >= EPS
					)
		).length;
	const failureReason = !(maxResidualM <= toleranceM)
		? 'RESIDUAL_EXCEEDS_TOLERANCE'
		: independentCheckCount === 0
			? 'NO_INDEPENDENT_CHECK_ANCHOR'
			: null;
	return {
		transform,
		residualsM,
		maxResidualM,
		toleranceM,
		independentCheckCount,
		pass: failureReason === null,
		failureReason
	};
}

// ── Full-rotation fit ────────────────────────────────────────────────────────
// The yaw-only fit above assumes the splat is already level. A reconstructed cloud can also be
// pitched or rolled; this least-squares fit solves all three rotation axes.

/** p_world = s * R(rotation) * p_splat + t. */
export interface Similarity3dTransform {
	scale: number;
	/** Unit quaternion [x, y, z, w] with w >= 0 (Three.js component order). */
	rotation: readonly [number, number, number, number];
	translation: Vec3;
}

export interface Similarity3dResult {
	transform: Similarity3dTransform;
	residualsM: Array<{ id: string; role: 'fit' | 'check'; residualM: number }>;
	maxResidualM: number;
	rmsResidualM: number;
	toleranceM: number;
	independentCheckCount: number;
	pass: boolean;
	failureReason: CalibrationResult['failureReason'];
}

/** Fit anchors whose second-widest spread is below this fraction of the widest count as collinear. */
export const FIT_ANCHOR_MIN_SPREAD_RATIO = 0.05;

/** Jacobi eigen-decomposition of a small symmetric matrix, sorted by descending eigenvalue. */
function symmetricEigen(input: number[][]): Array<{ value: number; vector: number[] }> {
	const n = input.length;
	const a = input.map((row) => [...row]);
	const v = a.map((_, i) => a.map((__, j) => (i === j ? 1 : 0)));
	for (let sweep = 0; sweep < 50; sweep++) {
		for (let p = 0; p < n - 1; p++) {
			for (let q = p + 1; q < n; q++) {
				if (a[p][q] === 0) continue;
				const angle = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
				const c = Math.cos(angle);
				const s = Math.sin(angle);
				for (const row of [...a, ...v]) {
					const [left, right] = [row[p], row[q]];
					row[p] = c * left - s * right;
					row[q] = s * left + c * right;
				}
				const [rowP, rowQ] = [[...a[p]], [...a[q]]];
				a[p] = rowP.map((value, k) => c * value - s * rowQ[k]);
				a[q] = rowP.map((value, k) => s * value + c * rowQ[k]);
			}
		}
	}
	return a.map((row, i) => ({ value: row[i], vector: v.map((r) => r[i]) })).sort((x, y) => y.value - x.value);
}

function centroid(points: readonly Vec3[]): Vec3 {
	const sum = [0, 0, 0];
	for (const p of points) for (let k = 0; k < 3; k++) sum[k] += p[k];
	return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length];
}

/** True when centred points are coincident or close to a single line, leaving a rotation axis free. */
function isCollinearCloud(centred: readonly Vec3[]): boolean {
	const scatter = [0, 1, 2].map((i) => [0, 1, 2].map((j) => centred.reduce((sum, p) => sum + p[i] * p[j], 0)));
	const [widest, second] = symmetricEigen(scatter);
	return !(widest.value > EPS * EPS && second.value >= widest.value * FIT_ANCHOR_MIN_SPREAD_RATIO ** 2);
}

function rotateByQuaternion(p: Vec3, [x, y, z, w]: Similarity3dTransform['rotation']): Vec3 {
	const tx = 2 * (y * p[2] - z * p[1]);
	const ty = 2 * (z * p[0] - x * p[2]);
	const tz = 2 * (x * p[1] - y * p[0]);
	return [p[0] + w * tx + y * tz - z * ty, p[1] + w * ty + z * tx - x * tz, p[2] + w * tz + x * ty - y * tx];
}

/** Apply a full-rotation transform to a splat-space point, returning meters. */
export function applySimilarity3d(t: Similarity3dTransform, p: Vec3): Vec3 {
	const r = rotateByQuaternion(p, t.rotation);
	return [
		t.scale * r[0] + t.translation[0],
		t.scale * r[1] + t.translation[1],
		t.scale * r[2] + t.translation[2]
	];
}

/**
 * Least-squares similarity transform over three or more correspondences (Horn's quaternion
 * rotation, Umeyama's scale). Always a proper rotation: mirrored input shows up as residual,
 * except when every anchor lies in one plane, where a mirrored frame cannot be detected.
 */
export function solveSimilarity3d(anchors: readonly CalibrationAnchor[]): Similarity3dTransform {
	if (anchors.length < 3) throw new Error('CALIBRATION_NEEDS_THREE_FIT_ANCHORS');
	anchors.forEach(assertFinitePoints);
	const splatMean = centroid(anchors.map((a) => a.splat));
	const worldMean = centroid(anchors.map((a) => a.worldM));
	const sub = (p: Vec3, m: Vec3): Vec3 => [p[0] - m[0], p[1] - m[1], p[2] - m[2]];
	const splat = anchors.map((a) => sub(a.splat, splatMean));
	const world = anchors.map((a) => sub(a.worldM, worldMean));
	if (isCollinearCloud(splat)) throw new Error('CALIBRATION_FIT_ANCHORS_DEGENERATE_IN_SPLAT_SPACE');
	if (isCollinearCloud(world)) throw new Error('CALIBRATION_FIT_ANCHORS_DEGENERATE_IN_WORLD_SPACE');

	const m = [0, 1, 2].map((i) => [0, 1, 2].map((j) => splat.reduce((sum, p, n) => sum + p[i] * world[n][j], 0)));
	const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = m;
	const [best, next] = symmetricEigen([
		[xx + yy + zz, yz - zy, zx - xz, xy - yx],
		[yz - zy, xx - yy - zz, xy + yx, zx + xz],
		[zx - xz, xy + yx, -xx + yy - zz, yz + zy],
		[xy - yx, zx + xz, yz + zy, -xx - yy + zz]
	]);
	if (!(best.value - next.value > Math.abs(best.value) * 1e-9)) {
		throw new Error('CALIBRATION_ROTATION_AMBIGUOUS');
	}
	const sign = best.vector[0] < 0 ? -1 : 1;
	const [w, x, y, z] = best.vector.map((value) => sign * value);
	const rotation = [x, y, z, w] as const;

	let cross = 0;
	let spread = 0;
	splat.forEach((p, n) => {
		const r = rotateByQuaternion(p, rotation);
		cross += r[0] * world[n][0] + r[1] * world[n][1] + r[2] * world[n][2];
		spread += p[0] ** 2 + p[1] ** 2 + p[2] ** 2;
	});
	const scale = cross / spread;
	if (!Number.isFinite(scale) || scale <= 0) throw new Error('CALIBRATION_SCALE_NOT_POSITIVE');

	const rotatedMean = rotateByQuaternion(splatMean, rotation);
	const translation: Vec3 = [
		worldMean[0] - scale * rotatedMean[0],
		worldMean[1] - scale * rotatedMean[1],
		worldMean[2] - scale * rotatedMean[2]
	];
	return { scale, rotation, translation };
}

/**
 * Fit on `fitAnchors` only, then measure residuals on those and on the held-out `checkAnchors`.
 * PASS needs a check anchor separated from every fit anchor and every line between two of them,
 * and every residual within tolerance. The result is derived; no input or splat byte changes.
 */
export function calibrateSimilarity3d(
	fitAnchors: readonly CalibrationAnchor[],
	checkAnchors: readonly CalibrationAnchor[],
	toleranceM: number
): Similarity3dResult {
	if (!Number.isFinite(toleranceM) || toleranceM <= 0) throw new Error('CALIBRATION_TOLERANCE_INVALID');
	const all = [...fitAnchors, ...checkAnchors];
	all.forEach(assertFinitePoints);
	if (new Set(all.map((a) => a.id)).size !== all.length) {
		throw new Error('CALIBRATION_ANCHOR_IDS_NOT_UNIQUE');
	}
	const transform = solveSimilarity3d(fitAnchors);
	const residualsM = all.map((anc, index) => ({
		id: anc.id,
		role: index < fitAnchors.length ? ('fit' as const) : ('check' as const),
		residualM: dist3(applySimilarity3d(transform, anc.splat), anc.worldM)
	}));
	const maxResidualM = Math.max(...residualsM.map((r) => r.residualM));
	const rmsResidualM = Math.sqrt(residualsM.reduce((sum, r) => sum + r.residualM ** 2, 0) / residualsM.length);
	const independentCheckCount = checkAnchors.filter((check) =>
		fitAnchors.every((a, i) =>
			fitAnchors.slice(i + 1).every(
				(b) =>
					isSeparatedCheck(a.splat, b.splat, check.splat) &&
					isSeparatedCheck(a.worldM, b.worldM, check.worldM)
			)
		)
	).length;
	const failureReason = !(maxResidualM <= toleranceM)
		? 'RESIDUAL_EXCEEDS_TOLERANCE'
		: independentCheckCount === 0
			? 'NO_INDEPENDENT_CHECK_ANCHOR'
			: null;
	return {
		transform,
		residualsM,
		maxResidualM,
		rmsResidualM,
		toleranceM,
		independentCheckCount,
		pass: failureReason === null,
		failureReason
	};
}

/** The inputs a V2 verdict is recomputed from, e.g. the manifest's `calibrationV2` block. */
export interface CalibrationEvidenceV2 {
	contractVersion: typeof SPLAT_CALIBRATION_V2;
	fitAnchors: readonly CalibrationAnchor[];
	checkAnchors: readonly CalibrationAnchor[];
	toleranceM: number;
}

export type AnyCalibrationEvidence = CalibrationEvidence | CalibrationEvidenceV2;

function calibrationPasses(calibration: AnyCalibrationEvidence): boolean {
	if ('contractVersion' in calibration) {
		return (
			calibration.contractVersion === SPLAT_CALIBRATION_V2 &&
			calibrateSimilarity3d(calibration.fitAnchors, calibration.checkAnchors, calibration.toleranceM).pass
		);
	}
	const requireSeparatedChecks = calibration.checkRule === CALIBRATION_CHECK_RULE_V1;
	return calibrate(calibration.anchors, calibration.toleranceM, { requireSeparatedChecks }).pass;
}

/**
 * Marker size is a real-world quantity. Diameter is in meters of the physical object.
 * Do not derive it from screen pixels. Screen-constant size is only for UI handles.
 *
 * An uncalibrated splat has no metric claims, so the calibration is recomputed here from its
 * anchors. Binding it to a particular splat is the caller's job (`calibrationForEvidenceV1`).
 */
export function markerDiameterM(
	realObjectSizeM: number,
	calibration: AnyCalibrationEvidence | null | undefined
): number {
	if (!calibration || !calibrationPasses(calibration)) {
		throw new Error('SPLAT_UNCALIBRATED_NO_METRIC_SIZE');
	}
	if (!Number.isFinite(realObjectSizeM) || realObjectSizeM <= 0) {
		throw new Error('MARKER_SIZE_MUST_BE_POSITIVE_METERS');
	}
	return realObjectSizeM;
}

// ── Several splat assets, one scene frame ────────────────────────────────────

export interface SplatAssetAlignmentInput {
	assetId: string;
	/**
	 * Absent: anchors' `worldM` are scene metres. Set: anchors' `worldM` are points in that asset's
	 * splat coordinates, for overlapping captures where only one of them was surveyed.
	 */
	relativeTo?: string;
	fitAnchors: readonly CalibrationAnchor[];
	checkAnchors: readonly CalibrationAnchor[];
}

/**
 * Fit every asset straight into the scene frame (metres), so residuals and tolerance stay metric along a
 * chain. A linked asset inherits its reference's error and never passes when the reference fails.
 */
export function alignSplatAssets(
	assets: readonly SplatAssetAlignmentInput[],
	toleranceM: number
): Map<string, Similarity3dResult & { pass: boolean; referencePass: boolean }> {
	const byId = new Map(assets.map((a) => [a.assetId, a]));
	if (byId.size !== assets.length) throw new Error('CALIBRATION_ASSET_IDS_NOT_UNIQUE');
	const solved = new Map<string, Similarity3dResult & { referencePass: boolean }>();
	const visiting = new Set<string>();

	const solve = (assetId: string): Similarity3dResult & { referencePass: boolean } => {
		const done = solved.get(assetId);
		if (done) return done;
		const asset = byId.get(assetId);
		if (!asset) throw new Error('CALIBRATION_REFERENCE_ASSET_UNKNOWN');
		if (visiting.has(assetId)) throw new Error('CALIBRATION_REFERENCE_CYCLE');
		visiting.add(assetId);
		const reference = asset.relativeTo === undefined ? null : solve(asset.relativeTo);
		const toScene = (anchors: readonly CalibrationAnchor[]) =>
			reference
				? anchors.map((a) => ({ ...a, worldM: applySimilarity3d(reference.transform, a.worldM) }))
				: anchors;
		const fit = calibrateSimilarity3d(toScene(asset.fitAnchors), toScene(asset.checkAnchors), toleranceM);
		const referencePass = reference?.pass ?? true;
		const result = { ...fit, referencePass, pass: fit.pass && referencePass };
		solved.set(assetId, result);
		return result;
	};

	for (const asset of assets) solve(asset.assetId);
	return solved;
}
