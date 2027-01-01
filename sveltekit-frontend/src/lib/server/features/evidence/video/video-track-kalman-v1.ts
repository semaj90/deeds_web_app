import { z } from 'zod';

const observation = z.object({ trackId: z.string().min(1), frameIndex: z.number().int().nonnegative(), timestampMs: z.number().finite().nonnegative(), centerPx: z.tuple([z.number().finite(), z.number().finite()]) }).strict();
const inputSchema = z.object({ trackScopeId: z.string().min(1).max(128), observations: z.array(observation).max(100_000), measurementNoisePx2: z.number().finite().positive().max(1e6).default(9), accelerationNoisePxPerSec2: z.number().finite().positive().max(1e6).default(25) }).strict();
type AxisState = { p: number; v: number; pp: number; pv: number; vp: number; vv: number };

export function smoothLinkedVideoFramesKalmanV1(input: { trackScopeId: string; frames: ReadonlyArray<{ frameIndex: number; timestampMs: number; objects: ReadonlyArray<{ trackId: string; centerPx: [number, number] }> }> }) {
	const filtered = filterVideoTrackMotionKalmanV1({ trackScopeId: input.trackScopeId, observations: input.frames.flatMap((frame) => frame.objects.map((object) => ({ trackId: object.trackId, frameIndex: frame.frameIndex, timestampMs: frame.timestampMs, centerPx: object.centerPx }))) });
	const byKey = new Map(filtered.observations.map((row) => [`${row.frameIndex}\0${row.trackId}`, row]));
	return { ...filtered, frames: input.frames.map((frame) => ({ ...frame, objects: frame.objects.map((object) => ({ ...object, kalman: byKey.get(`${frame.frameIndex}\0${object.trackId}`)! })) })) };
}

/** Per-track 2D constant-velocity Kalman filter. It estimates image-plane motion only, never identity or world coordinates. */
export function filterVideoTrackMotionKalmanV1(input: unknown) {
	const v = inputSchema.parse(input), noise = v.measurementNoisePx2, accel = v.accelerationNoisePxPerSec2;
	const grouped = new Map<string, z.infer<typeof observation>[]>();
	for (const o of v.observations) grouped.set(o.trackId, [...(grouped.get(o.trackId) ?? []), o]);
	const output: Array<z.infer<typeof observation> & { estimatedCenterPx: [number, number]; estimatedVelocityPxPerSecond: [number, number]; filterState: 'DERIVED_IMAGE_PLANE_ESTIMATE' }> = [];
	for (const [trackId, rows] of grouped) {
		rows.sort((a, b) => a.timestampMs - b.timestampMs || a.frameIndex - b.frameIndex);
		let state: [AxisState, AxisState] | null = null;
		let previousTimestamp = -1;
		let lastFrame = -1;
		for (const row of rows) {
			if (row.frameIndex <= lastFrame || row.timestampMs <= previousTimestamp) throw new Error(`NON_MONOTONIC_TRACK_OBSERVATIONS:${trackId}`);
			lastFrame = row.frameIndex;
			const dt = state ? (row.timestampMs - previousTimestamp) / 1000 : 0;
			const values = [0, 1].map((axis) => {
				const z = row.centerPx[axis] as number;
				if (!state) return { p: z, v: 0, pp: noise, pv: 0, vp: 0, vv: 1e4 };
				const old = state[axis]!, pp = old.pp + dt * (old.pv + old.vp) + dt * dt * old.vv + accel * dt ** 4 / 4;
				const pv = old.pv + dt * old.vv + accel * dt ** 3 / 2, vp = old.vp + dt * old.vv + accel * dt ** 3 / 2;
				const vv = old.vv + accel * dt * dt, predictedP = old.p + dt * old.v, denom = pp + noise;
				const kp = pp / denom, kv = vp / denom, residual = z - predictedP;
				return { p: predictedP + kp * residual, v: old.v + kv * residual, pp: (1 - kp) * pp, pv: (1 - kp) * pv, vp: vp - kv * pp, vv: vv - kv * pv };
			}) as [AxisState, AxisState];
			state = values; previousTimestamp = row.timestampMs;
			output.push({ ...row, estimatedCenterPx: [values[0].p, values[1].p], estimatedVelocityPxPerSecond: [values[0].v, values[1].v], filterState: 'DERIVED_IMAGE_PLANE_ESTIMATE' });
		}
	}
	return { schema: 'atlas.video-track-kalman.v1' as const, authority: 'DERIVED_OBSERVATION_ONLY' as const, trackScopeId: v.trackScopeId, observations: output.sort((a, b) => a.frameIndex - b.frameIndex || a.trackId.localeCompare(b.trackId)) };
}
