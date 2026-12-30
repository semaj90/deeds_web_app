/**
 * Camera keyframes for the synthetic scene-encoder demo. Pure and deterministic.
 * The track schema and position interpolation belong to scene-camera-cue-v1; this module only
 * adds cubic in-out easing by warping the time inside each segment. Vehicle motion uses the
 * existing scene action evaluator.
 */
import { evaluateDeterministicSceneStateV1, type TimedSceneAction } from '$lib/splat/scene-action-evaluator-v1.js';
import { sceneCameraPoseAtV1, sceneCameraTrackV1Schema, type SceneCameraPoseV1, type SceneCameraTrackV1 } from './scene-camera-cue-v1.js';

export const ENCODER_FPS_V1 = 30;
export const ENCODER_DURATION_MS_V1 = 8000;
export const ENCODER_LAST_FRAME_V1 = (ENCODER_DURATION_MS_V1 * ENCODER_FPS_V1) / 1000;
export const ENCODER_EASING_V1 = 'cubic-in-out' as const;

export const ENCODER_KEYFRAME_NAMES_V1 = ['Establishing Aerial', 'Roundabout Pan', 'Street Vehicle Track', 'Facade Orbit'] as const;

export const ENCODER_TRACK_V1: SceneCameraTrackV1 = sceneCameraTrackV1Schema.parse({
	beatId: 'scene-encoder-demo-v1',
	keyframes: [
		{ t: 0, position: [18.4, 24, 32.6], lookAt: [0, 2.5, -4], fov: 45 },
		{ t: 2500, position: [-15, 13, 17], lookAt: [0, 0.5, 0], fov: 45 },
		{ t: 5000, position: [6.5, 3.4, 27], lookAt: [1.4, 1, 13], fov: 50 },
		{ t: 8000, position: [-2.5, 8, 5], lookAt: [-15, 4, -13], fov: 45 }
	]
});

export const VEHICLE_ID_V1 = 'vehicle-yellow-01';
const VEHICLE_START: [number, number, number] = [1.8, 0, 20];
const VEHICLE_MOVE: TimedSceneAction = {
	id: 'vehicle-approach', sceneRevisionId: 'scene-encoder-demo-v1', sourceId: 'synthetic',
	startMs: 0, endMs: ENCODER_DURATION_MS_V1, origin: 'simulation',
	effect: { type: 'move_to', targetId: VEHICLE_ID_V1, from: VEHICLE_START, to: [1.8, 0, 12] }
};

export function cubicInOutV1(u: number): number {
	const x = Math.min(1, Math.max(0, u));
	return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

export function clampFrameV1(frame: number): number {
	return Number.isFinite(frame) ? Math.min(ENCODER_LAST_FRAME_V1, Math.max(0, Math.floor(frame))) : 0;
}

export function frameToMsV1(frame: number): number {
	return (clampFrameV1(frame) * 1000) / ENCODER_FPS_V1;
}

export function keyframeFrameV1(index: number): number {
	return Math.round((ENCODER_TRACK_V1.keyframes[index]!.t * ENCODER_FPS_V1) / 1000);
}

/** Index of the last keyframe at or before the frame. */
export function activeKeyframeV1(frame: number): number {
	const ms = frameToMsV1(frame);
	let index = 0;
	ENCODER_TRACK_V1.keyframes.forEach((k, i) => { if (k.t <= ms) index = i; });
	return index;
}

/** Frame of the previous or next keyframe, clamped to the first and last. */
export function stepKeyframeFrameV1(frame: number, direction: -1 | 1): number {
	const frames = ENCODER_TRACK_V1.keyframes.map((_, i) => keyframeFrameV1(i));
	const found = direction === 1
		? frames.find((f) => f > frame)
		: [...frames].reverse().find((f) => f < frame);
	return found ?? (direction === 1 ? frames[frames.length - 1]! : frames[0]!);
}

export type EncoderEasingV1 = 'linear' | 'hold' | 'cubic-in-out';
export function encoderPoseAtV1(ms: number, keys = ENCODER_TRACK_V1.keyframes, easing: EncoderEasingV1 = ENCODER_EASING_V1): SceneCameraPoseV1 {
	const t = Math.min(ENCODER_DURATION_MS_V1, Math.max(0, ms));
	let i = 0;
	while (i < keys.length - 2 && keys[i + 1]!.t <= t) i++;
	const a = keys[i]!;
	const b = keys[i + 1]!;
	if (easing === 'linear') return sceneCameraPoseAtV1([a, b], t);
	if (easing === 'hold') return sceneCameraPoseAtV1([a, b], t < b.t ? a.t : b.t);
	return sceneCameraPoseAtV1([a, b], a.t + cubicInOutV1((t - a.t) / (b.t - a.t)) * (b.t - a.t));
}

export function vehiclePositionAtV1(ms: number): [number, number, number] {
	const [state] = evaluateDeterministicSceneStateV1(
		[{ targetId: VEHICLE_ID_V1, capability: 'prop', visible: true, position: VEHICLE_START, hingeRad: 0, lightIntensity: 0, materialStateId: 'yellow' }],
		[VEHICLE_MOVE], 'synthetic', Math.round(Math.min(ENCODER_DURATION_MS_V1, Math.max(0, ms))), { includeSimulation: true }
	);
	return state!.position;
}

export function formatTimecodeV1(ms: number): string {
	const cs = Math.floor(ms / 10);
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${pad(Math.floor(cs / 6000))}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
}

/** Everything the download contains. No clock or random values, so equal inputs give equal bytes. */
export function buildKeyframeDocumentV1(hiddenLayers: readonly string[] = []) {
	return {
		schema: 'scene-encoder-keyframes-v1',
		synthetic: true,
		notice: 'Demonstrative reconstruction — not original footage',
		units: 'synthetic scene units (not measured)',
		fps: ENCODER_FPS_V1,
		durationMs: ENCODER_DURATION_MS_V1,
		easing: ENCODER_EASING_V1,
		keyframes: ENCODER_TRACK_V1.keyframes.map((k, i) => ({ id: `KF-0${i + 1}`, name: ENCODER_KEYFRAME_NAMES_V1[i], ...k })),
		actions: [VEHICLE_MOVE],
		hiddenLayers: [...hiddenLayers].sort()
	};
}

export async function gzipJsonV1(value: unknown): Promise<{ blob: Blob; rawBytes: number }> {
	const raw = new TextEncoder().encode(JSON.stringify(value));
	const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
	const bytes = await new Response(stream).arrayBuffer();
	return { blob: new Blob([bytes], { type: 'application/gzip' }), rawBytes: raw.byteLength };
}
