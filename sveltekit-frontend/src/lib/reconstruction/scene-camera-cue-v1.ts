import { z } from 'zod';

export const sceneCameraPresetV1Schema = z.enum(['top-down', 'isometric', 'perspective']);
export type SceneCameraPresetV1 = z.infer<typeof sceneCameraPresetV1Schema>;

export const sceneCameraPresetLabelsV1: Record<SceneCameraPresetV1, string> = {
	'top-down': 'Top down', isometric: 'Isometric', perspective: 'Perspective'
};

const vec3V1Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);

/** Camera moves are data in the manifest. The renderer only interpolates these keyframes. */
export const sceneCameraTrackV1Schema = z
	.object({
		beatId: z.string().min(1),
		keyframes: z
			.array(z.object({ t: z.number().int().nonnegative(), position: vec3V1Schema, lookAt: vec3V1Schema, fov: z.number().gt(0).lt(180) }).strict())
			.min(1)
			.max(512)
	})
	.strict()
	.refine((track) => track.keyframes.every((k, i) => i === 0 || k.t > track.keyframes[i - 1]!.t), {
		message: 'CAMERA_KEYFRAMES_NOT_STRICTLY_INCREASING'
	});
export type SceneCameraTrackV1 = z.infer<typeof sceneCameraTrackV1Schema>;

export type SceneCameraPoseV1 = { position: [number, number, number]; lookAt: [number, number, number]; fov: number };

/** Linear pose at `t` ms from the beat start, held before the first and after the last keyframe. */
export function sceneCameraPoseAtV1(keyframes: SceneCameraTrackV1['keyframes'], t: number): SceneCameraPoseV1 {
	let next = 0;
	while (next < keyframes.length && keyframes[next]!.t <= t) next++;
	const a = keyframes[Math.max(0, next - 1)]!;
	const b = keyframes[Math.min(keyframes.length - 1, next)]!;
	const u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
	const mix = (x: number, y: number) => x + (y - x) * u;
	const mix3 = (x: z.infer<typeof vec3V1Schema>, y: z.infer<typeof vec3V1Schema>) =>
		[mix(x[0]!, y[0]!), mix(x[1]!, y[1]!), mix(x[2]!, y[2]!)] as [number, number, number];
	return { position: mix3(a.position, b.position), lookAt: mix3(a.lookAt, b.lookAt), fov: mix(a.fov, b.fov) };
}

/**
 * Select only from the caller's already selected source clock lane. A track wins over the preset on
 * its own event; two active cues from different events that disagree are a conflict.
 */
export function resolveSceneCameraCueV1(
	events: readonly { startMs: number; endMs: number; cameraPreset?: SceneCameraPresetV1; cameraTrack?: SceneCameraTrackV1 }[],
	timeMs: number
): { preset: SceneCameraPresetV1 | null; conflict: boolean; pose?: SceneCameraPoseV1 } {
	const presets = new Set<SceneCameraPresetV1>();
	const tracked: { startMs: number; track: SceneCameraTrackV1 }[] = [];
	for (const event of events) {
		if (timeMs < event.startMs || timeMs >= event.endMs) continue;
		if (event.cameraTrack) tracked.push({ startMs: event.startMs, track: event.cameraTrack });
		else if (event.cameraPreset) presets.add(event.cameraPreset);
	}
	const conflict = presets.size > 1 || tracked.length > 1 || (tracked.length === 1 && presets.size > 0);
	if (conflict) return { preset: null, conflict };
	const [active] = tracked;
	if (active) return { preset: null, conflict, pose: sceneCameraPoseAtV1(active.track.keyframes, timeMs - active.startMs) };
	return { preset: presets.size === 1 ? [...presets][0]! : null, conflict };
}

/** Apply a track pose to a three.js style camera and its orbit target. */
export function applySceneCameraPoseV1(
	camera: {
		up: { set(x: number, y: number, z: number): unknown };
		position: { set(x: number, y: number, z: number): unknown };
		fov: number;
		updateProjectionMatrix(): void;
		lookAt(x: number, y: number, z: number): void;
	},
	target: { set(x: number, y: number, z: number): unknown },
	{ position, lookAt, fov }: SceneCameraPoseV1
) {
	const straightDown = Math.hypot(lookAt[0] - position[0], lookAt[2] - position[2]) < 1e-6;
	camera.up.set(0, straightDown ? 0 : 1, straightDown ? -1 : 0);
	camera.position.set(...position);
	target.set(...lookAt);
	camera.lookAt(...lookAt);
	if (camera.fov !== fov) {
		camera.fov = fov;
		camera.updateProjectionMatrix();
	}
}

/**
 * Sample a track at a fixed frame rate. `t` and `durationMs` are milliseconds from the beat start.
 * Frame i is at i*1000/fps, so 20 s at 30 fps gives 600 frames. Poses are held before the first and
 * after the last keyframe, and interpolated linearly between keyframes.
 */
export function sampleSceneCameraTrackV1(track: SceneCameraTrackV1, durationMs: number, fps = 30) {
	const { keyframes } = sceneCameraTrackV1Schema.parse(track);
	if (!Number.isInteger(fps) || fps < 1 || fps > 120) throw new Error('CAMERA_FPS_INVALID');
	if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 600_000) throw new Error('CAMERA_DURATION_INVALID');
	return Array.from({ length: Math.ceil((durationMs * fps) / 1000) }, (_, frame) => ({
		frame,
		...sceneCameraPoseAtV1(keyframes, (frame * 1000) / fps)
	}));
}
