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
export const ENCODER_LAST_FRAME_V1 = (ENCODER_DURATION_MS_V1 * ENCODER_FPS_V1) / 1000 - 1;
/** A clip is 8 to 20 whole seconds. Every function below defaults to 8 s. */
export const ENCODER_MAX_DURATION_MS_V1 = 20000;
export const ENCODER_DURATION_STEP_MS_V1 = 1000;

export function isEncoderDurationV1(durationMs: number): boolean {
	return Number.isInteger(durationMs / ENCODER_DURATION_STEP_MS_V1) &&
		durationMs >= ENCODER_DURATION_MS_V1 && durationMs <= ENCODER_MAX_DURATION_MS_V1;
}

/**
 * Output frame rates. Key times stay on the 30 fps timeline grid; another rate only changes
 * which instants of the clip are rendered.
 */
export const ENCODER_FPS_OPTIONS_V1 = [15, 24, 30] as const;
export type EncoderFpsV1 = (typeof ENCODER_FPS_OPTIONS_V1)[number];

export function isEncoderFpsV1(fps: number): fps is EncoderFpsV1 {
	return (ENCODER_FPS_OPTIONS_V1 as readonly number[]).includes(fps);
}

/** A clip holds exactly duration x fps frames; frame f is shown at f / fps seconds. */
export function encoderFrameCountV1(durationMs = ENCODER_DURATION_MS_V1, fps: number = ENCODER_FPS_V1): number {
	return (durationMs * fps) / 1000;
}

export function encoderLastFrameV1(durationMs = ENCODER_DURATION_MS_V1, fps: number = ENCODER_FPS_V1): number {
	return encoderFrameCountV1(durationMs, fps) - 1;
}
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

export function clampFrameV1(frame: number, durationMs = ENCODER_DURATION_MS_V1, fps: number = ENCODER_FPS_V1): number {
	return Number.isFinite(frame) ? Math.min(encoderLastFrameV1(durationMs, fps), Math.max(0, Math.floor(frame))) : 0;
}

export function frameToMsV1(frame: number, durationMs = ENCODER_DURATION_MS_V1, fps: number = ENCODER_FPS_V1): number {
	return (clampFrameV1(frame, durationMs, fps) * 1000) / fps;
}

type Keyed = { t: number };
export const ENCODER_MIN_KEYS_V1 = 2;
export const ENCODER_MAX_KEYS_V1 = 16;

/**
 * Canonical key time of a point on the 30 fps key grid, floored. The grid runs from 0 to the
 * duration inclusive, so a key may sit one step past the last rendered frame.
 */
export function frameKeyTimeV1(frame: number, durationMs = ENCODER_DURATION_MS_V1): number {
	const end = encoderFrameCountV1(durationMs);
	const step = Number.isFinite(frame) ? Math.min(end, Math.max(0, Math.floor(frame))) : 0;
	return Math.floor((step * 1000) / ENCODER_FPS_V1);
}

export function isKeyTimeV1(t: number, durationMs = ENCODER_DURATION_MS_V1): boolean {
	return t === frameKeyTimeV1(Math.round((t * ENCODER_FPS_V1) / 1000), durationMs);
}

function sortedKeys<T extends Keyed>(keys: T[]): T[] {
	keys.sort((a, b) => a.t - b.t);
	if (keys.some((k, i) => i > 0 && k.t === keys[i - 1]!.t)) throw Error('A key already exists on that frame');
	return keys;
}

/** Add, move and remove return a new array and never mutate. Times snap to the nearest frame. */
export function addKeyV1<T extends Keyed>(keys: readonly T[], key: T, durationMs = ENCODER_DURATION_MS_V1): T[] {
	if (keys.length >= ENCODER_MAX_KEYS_V1) throw Error(`At most ${ENCODER_MAX_KEYS_V1} keys`);
	return sortedKeys([...keys, { ...key, t: frameKeyTimeV1(Math.round((key.t * ENCODER_FPS_V1) / 1000), durationMs) }]);
}

export function moveKeyV1<T extends Keyed>(keys: readonly T[], index: number, t: number, durationMs = ENCODER_DURATION_MS_V1): T[] {
	if (!keys[index] || !Number.isFinite(t)) throw Error('No such key or time');
	const moved = frameKeyTimeV1(Math.round((t * ENCODER_FPS_V1) / 1000), durationMs);
	return sortedKeys(keys.map((k, i) => (i === index ? { ...k, t: moved } : k)));
}

export function removeKeyV1<T extends Keyed>(keys: readonly T[], index: number): T[] {
	if (!keys[index]) throw Error('No such key');
	if (keys.length <= ENCODER_MIN_KEYS_V1) throw Error(`At least ${ENCODER_MIN_KEYS_V1} keys`);
	return keys.filter((_, i) => i !== index);
}

/** Stretches or squeezes keys to a new duration. Throws if two keys would share a frame. */
export function retimeKeysV1<T extends Keyed>(keys: readonly T[], fromMs: number, toMs: number): T[] {
	if (!isEncoderDurationV1(fromMs) || !isEncoderDurationV1(toMs)) throw Error('Duration must be 8 to 20 whole seconds');
	return sortedKeys(keys.map((k) => ({
		...k, t: frameKeyTimeV1(Math.round((k.t * toMs * ENCODER_FPS_V1) / (fromMs * 1000)), toMs)
	})));
}

/** Array.map passes an index as the second argument, so anything but an array means the default. */
const keysOrDefault = (keys: readonly Keyed[]) => (Array.isArray(keys) ? (keys as readonly Keyed[]) : ENCODER_TRACK_V1.keyframes);

export function keyframeFrameV1(index: number, keys: readonly Keyed[] = ENCODER_TRACK_V1.keyframes): number {
	return Math.round((keysOrDefault(keys)[index]!.t * ENCODER_FPS_V1) / 1000);
}

/** Index of the last keyframe at or before the frame. */
export function activeKeyframeV1(frame: number, keys: readonly Keyed[] = ENCODER_TRACK_V1.keyframes, durationMs = ENCODER_DURATION_MS_V1): number {
	const shown = clampFrameV1(frame, durationMs);
	let index = 0;
	// A key at the very end of the clip is shown by the last frame.
	keysOrDefault(keys).forEach((k, i) => { if (clampFrameV1(Math.round((k.t * ENCODER_FPS_V1) / 1000), durationMs) <= shown) index = i; });
	return index;
}

/** Frame of the previous or next keyframe, clamped to the first and last. */
export function stepKeyframeFrameV1(frame: number, direction: -1 | 1, keys: readonly Keyed[] = ENCODER_TRACK_V1.keyframes): number {
	const frames = keys.map((_, i) => keyframeFrameV1(i, keys));
	const found = direction === 1
		? frames.find((f) => f > frame)
		: [...frames].reverse().find((f) => f < frame);
	return found ?? (direction === 1 ? frames[frames.length - 1]! : frames[0]!);
}

export type EncoderEasingV1 = 'linear' | 'hold' | 'cubic-in-out';
export function encoderPoseAtV1(ms: number, keys = ENCODER_TRACK_V1.keyframes, easing: EncoderEasingV1 = ENCODER_EASING_V1, durationMs = ENCODER_DURATION_MS_V1): SceneCameraPoseV1 {
	const t = Math.min(durationMs, Math.max(0, ms));
	let i = 0;
	while (i < keys.length - 2 && keys[i + 1]!.t <= t) i++;
	const a = keys[i]!;
	const b = keys[i + 1]!;
	if (easing === 'linear') return sceneCameraPoseAtV1([a, b], t);
	if (easing === 'hold') return sceneCameraPoseAtV1([a, b], t < b.t ? a.t : b.t);
	return sceneCameraPoseAtV1([a, b], a.t + cubicInOutV1((t - a.t) / (b.t - a.t)) * (b.t - a.t));
}

export type ObjectTransformKeyV1 = {
	t: number; position: [number, number, number]; rotationYDeg: number; scale: [number, number, number];
};

/** Absolute transform in the object's parent space, linear between keys and held outside them. */
export function objectTransformAtV1(keys: readonly ObjectTransformKeyV1[], ms: number): Omit<ObjectTransformKeyV1, 't'> {
	let i = 0;
	while (i < keys.length - 2 && keys[i + 1]!.t <= ms) i++;
	const a = keys[i]!;
	const b = keys[i + 1] ?? a;
	const u = b.t > a.t ? Math.min(1, Math.max(0, (ms - a.t) / (b.t - a.t))) : 0;
	const mix = (x: number, y: number) => x + (y - x) * u;
	const mix3 = (x: [number, number, number], y: [number, number, number]) =>
		[mix(x[0], y[0]), mix(x[1], y[1]), mix(x[2], y[2])] as [number, number, number];
	return { position: mix3(a.position, b.position), rotationYDeg: mix(a.rotationYDeg, b.rotationYDeg), scale: mix3(a.scale, b.scale) };
}

/** The vehicle covers the same distance over the whole clip, so a longer clip drives slower. */
const vehicleMoveV1 = (durationMs: number): TimedSceneAction => ({ ...VEHICLE_MOVE, endMs: durationMs });

export function vehiclePositionAtV1(ms: number, durationMs = ENCODER_DURATION_MS_V1): [number, number, number] {
	const [state] = evaluateDeterministicSceneStateV1(
		[{ targetId: VEHICLE_ID_V1, capability: 'prop', visible: true, position: VEHICLE_START, hingeRad: 0, lightIntensity: 0, materialStateId: 'yellow' }],
		[vehicleMoveV1(durationMs)], 'synthetic', Math.round(Math.min(durationMs, Math.max(0, ms))), { includeSimulation: true }
	);
	return state!.position;
}

export function formatTimecodeV1(ms: number): string {
	const cs = Math.floor(ms / 10);
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${pad(Math.floor(cs / 6000))}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
}

/** Everything the download contains. No clock or random values, so equal inputs give equal bytes. */
export function buildKeyframeDocumentV1(
	hiddenLayers: readonly string[] = [], keys = ENCODER_TRACK_V1.keyframes,
	durationMs = ENCODER_DURATION_MS_V1, easing: EncoderEasingV1 = ENCODER_EASING_V1, fps: number = ENCODER_FPS_V1
) {
	return {
		schema: 'scene-encoder-keyframes-v1',
		synthetic: true,
		notice: 'Demonstrative reconstruction — not original footage',
		units: 'synthetic scene units (not measured)',
		fps,
		durationMs,
		easing,
		keyframes: keys.map((k, i) => ({
			id: `KF-${String(i + 1).padStart(2, '0')}`,
			name: ENCODER_KEYFRAME_NAMES_V1[ENCODER_TRACK_V1.keyframes.findIndex((d) => d.t === k.t)] ?? `Keyframe ${i + 1}`,
			...k
		})),
		actions: [vehicleMoveV1(durationMs)],
		hiddenLayers: [...hiddenLayers].sort()
	};
}

export async function gzipJsonV1(value: unknown): Promise<{ blob: Blob; rawBytes: number }> {
	const raw = new TextEncoder().encode(JSON.stringify(value));
	const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
	const bytes = await new Response(stream).arrayBuffer();
	return { blob: new Blob([bytes], { type: 'application/gzip' }), rawBytes: raw.byteLength };
}
