/**
 * Section 5: Pure pinhole camera projection, reprojection error, and
 * uncertainty-aware pairwise Euclidean distance matrix (v1).
 *
 * Forensic rule: every measurement carries `coordinateFrameId`, `uncertaintyM`,
 * and `sourceClass`; reprojection consistency never proves metric scale accuracy.
 */
import type { WorldSourceClassV1 } from './chr3d-world-tile-codec-v1.js';

export type Vec3 = readonly [number, number, number];
export type Mat3 = readonly [
	number, number, number,
	number, number, number,
	number, number, number,
];

export interface CameraIntrinsicsV1 {
	fx: number;
	fy: number;
	cx: number;
	cy: number;
}

export interface CameraPoseV1 {
	/** Row-major 3x3 rotation matrix (world -> camera). */
	R: Mat3;
	/** Translation vector (world -> camera). */
	t: Vec3;
}

/** Project world 3D point X via `s * [u, v, 1]^T = K [R | t] [X, 1]^T`. */
export function projectPoint3dV1(
	K: CameraIntrinsicsV1,
	pose: CameraPoseV1,
	X: Vec3,
): { u: number; v: number; depthZ: number } {
	const { R, t } = pose;
	const xc = R[0] * X[0] + R[1] * X[1] + R[2] * X[2] + t[0];
	const yc = R[3] * X[0] + R[4] * X[1] + R[5] * X[2] + t[1];
	const zc = R[6] * X[0] + R[7] * X[1] + R[8] * X[2] + t[2];
	if (zc <= 1e-8) {
		throw new RangeError(`POINT_BEHIND_CAMERA:depthZ=${zc}`);
	}
	return {
		u: K.fx * (xc / zc) + K.cx,
		v: K.fy * (yc / zc) + K.cy,
		depthZ: zc,
	};
}

/** Compute squared L2 reprojection error `||u_obs - pi(K, R, t, X)||^2` and mean pixel error. */
export function computeReprojectionErrorV1(
	observations: ReadonlyArray<{
		K: CameraIntrinsicsV1;
		pose: CameraPoseV1;
		worldPoint: Vec3;
		observedPx: readonly [number, number];
	}>,
): { count: number; sumSquaredPx: number; rmsePx: number } {
	if (observations.length === 0) return { count: 0, sumSquaredPx: 0, rmsePx: 0 };
	let sumSq = 0;
	for (const obs of observations) {
		const proj = projectPoint3dV1(obs.K, obs.pose, obs.worldPoint);
		const du = obs.observedPx[0] - proj.u;
		const dv = obs.observedPx[1] - proj.v;
		sumSq += du * du + dv * dv;
	}
	return {
		count: observations.length,
		sumSquaredPx: sumSq,
		rmsePx: Math.sqrt(sumSq / observations.length),
	};
}

export interface SpatialPointRefV1 {
	id: string;
	positionM: Vec3;
	uncertaintyM: number;
	coordinateFrameId: string;
	calibrationRevision: string;
	sourceClass: WorldSourceClassV1;
}

/** Compute pairwise Euclidean distance matrix `D_ij = ||p_i - p_j||_2` with propagated uncertainty. */
export function computePairwiseDistancesV1(points: readonly SpatialPointRefV1[]) {
	if (points.length === 0) {
		return { coordinateFrameId: '', distancesM: new Float64Array(0), uncertaintiesM: new Float64Array(0), count: 0 };
	}
	const frameId = points[0].coordinateFrameId;
	const n = points.length;
	const distancesM = new Float64Array(n * n);
	const uncertaintiesM = new Float64Array(n * n);
	for (let i = 0; i < n; i++) {
		const pi = points[i];
		if (pi.coordinateFrameId !== frameId) {
			throw new Error(`COORDINATE_FRAME_MISMATCH:${pi.id}:${pi.coordinateFrameId}!=${frameId}`);
		}
		for (let j = 0; j < n; j++) {
			const pj = points[j];
			const dx = pi.positionM[0] - pj.positionM[0];
			const dy = pi.positionM[1] - pj.positionM[1];
			const dz = pi.positionM[2] - pj.positionM[2];
			distancesM[i * n + j] = Math.hypot(dx, dy, dz);
			uncertaintiesM[i * n + j] = i === j ? 0 : Math.hypot(pi.uncertaintyM, pj.uncertaintyM);
		}
	}
	return {
		schema: 'atlas.spatial-pairwise-distances.v1' as const,
		coordinateFrameId: frameId,
		count: n,
		distancesM,
		uncertaintiesM,
		canonicalAuthority: false as const,
	};
}
