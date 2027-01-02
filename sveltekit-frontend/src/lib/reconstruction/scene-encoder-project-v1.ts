import { z } from 'zod';
import { stableStringifySceneDocumentV1 as canonical } from '../splat/scene-document-v1.js';
import { sha256Hex } from '../splat/spz-loader.js';
import { computeBlockoutMotionClassV1 } from './blockout-postprocess-v1.js';
import { PromptBlockoutPlanV1Schema } from './prompt-blockout-v1.js';
import { sceneCameraTrackV1Schema } from './scene-camera-cue-v1.js';
import { cameraPathSamplerV1, cameraSplinePointV1Schema, type CameraSplinePointV1 } from './scene-camera-spline-v1.js';
import { ENCODER_LAYERS_V1 } from './scene-encoder-scene-three-v1.js';
import { SCENE_MOTION_MAX_V1, sceneMotionBindingV1Schema } from './scene-motion-v1.js';
import { SCENE_ENCODER_PIXEL_FIXTURE_V1 } from './scene-pixel-impostor-v1.js';
import {
	buildKeyframeDocumentV1, ENCODER_DURATION_MS_V1, ENCODER_MAX_DURATION_MS_V1, ENCODER_MAX_KEYS_V1, ENCODER_MIN_KEYS_V1,
	ENCODER_TRACK_V1, ENCODER_FPS_V1, encoderLastFrameV1, encoderPoseAtV1, isEncoderDurationV1, isEncoderFpsV1, isKeyTimeV1
} from './scene-encoder-keyframes-v1.js';

const layerIds = ENCODER_LAYERS_V1.map(l => l.id);
// Outer bounds only. The project's own duration is checked in the refinement below.
const frame = z.number().int().min(0).max(encoderLastFrameV1(ENCODER_MAX_DURATION_MS_V1));
const keyTime = z.number().int().min(0).max(ENCODER_MAX_DURATION_MS_V1)
	.refine((t) => isKeyTimeV1(t, ENCODER_MAX_DURATION_MS_V1), 'Key time is not on a frame');
const coord = z.number().min(-500).max(500);
const size = z.number().min(0.01).max(100);
const objectTrack = z.object({
	id: z.string().max(64),
	keys: z.array(z.object({
		t: keyTime, position: z.tuple([coord, coord, coord]), rotationYDeg: z.number().min(-3600).max(3600),
		scale: z.tuple([size, size, size])
	}).strict()).min(1).max(ENCODER_MAX_KEYS_V1)
}).strict();

const settings = z.object({
	frame,
	streetAngle: z.boolean(),
	hidden: z.array(z.enum(layerIds)).max(layerIds.length),
	hiddenBlockoutIds: z.array(z.string().max(48)).max(48),
	blockoutPlan: PromptBlockoutPlanV1Schema.nullable(),
	materialLook: z.enum(['flat', 'ps1', 'n64', 'preview128']),
	easing: z.enum(['linear', 'hold', 'cubic-in-out']),
	camera: sceneCameraTrackV1Schema,
	criticalFrames: z.array(frame).max(8),
	// No default: an absent field keeps the canonical bytes and hash of earlier projects.
	objectTracks: z.array(objectTrack).max(16).optional(),
	// Spline-driven placeholder actors. No default, for the same reason.
	motions: z.array(sceneMotionBindingV1Schema).max(SCENE_MOTION_MAX_V1).optional(),
	// Absent means 8 s, for the same reason.
	durationMs: z.number().refine(isEncoderDurationV1, 'Duration must be 8 to 20 whole seconds').optional(),
	// When present it is the authoritative camera (roll, orientation, projection) and `camera` is not
	// used for poses. Absent keeps the v1 schema, bytes and hash.
	cameraSpline: z.array(cameraSplinePointV1Schema).min(ENCODER_MIN_KEYS_V1).max(ENCODER_MAX_KEYS_V1).optional(),
	// Absent means 30. `frame` and `criticalFrames` are output frames at this rate.
	fps: z.number().refine(isEncoderFpsV1, 'Frame rate must be 15, 24 or 30').optional(),
	// Optional synthetic display variant. Absent preserves existing project bytes and hashes.
	pixelFixture: z.object({
		objectId: z.literal(SCENE_ENCODER_PIXEL_FIXTURE_V1.objectId),
		sourceSha256: z.literal(SCENE_ENCODER_PIXEL_FIXTURE_V1.glbSha256),
		atlasSha256: z.literal(SCENE_ENCODER_PIXEL_FIXTURE_V1.atlasSha256),
		profile: z.enum(['dawn', 'day', 'night']),
		representation: z.enum(['mesh', 'sprite'])
	}).strict().optional()
}).strict().superRefine((s, ctx) => {
	const durationMs = s.durationMs ?? ENCODER_DURATION_MS_V1;
	const lastFrame = encoderLastFrameV1(durationMs, s.fps);
	if (s.frame > lastFrame || s.criticalFrames.some((f) => f > lastFrame) ||
		s.objectTracks?.some((t) => t.keys.some((k) => k.t > durationMs)) ||
		s.motions?.some((m) => m.path.endMs > durationMs) ||
		s.cameraSpline?.some((p, i, all) => (p.t ?? 0) > durationMs ||
			(p.t === undefined) !== (all[0]!.t === undefined) || (i > 0 && p.t !== undefined && p.t <= all[i - 1]!.t!))) {
		ctx.addIssue({ code: 'custom', message: 'Time is past the end of the clip' });
	}
	const ids = s.blockoutPlan?.items.map(item => item.id) ?? [];
	const duplicate = (rows: readonly unknown[]) => new Set(rows).size !== rows.length;
	if (duplicate(ids) || duplicate(s.hidden) || duplicate(s.hiddenBlockoutIds) || duplicate(s.criticalFrames) ||
		s.hiddenBlockoutIds.some(id => !ids.includes(id))) {
		ctx.addIssue({ code: 'custom', message: 'Duplicate or unresolved scene identity' });
	}
	const movable: string[] = s.blockoutPlan
		? ids.map(id => 'blockout/' + id)
		: layerIds.filter(id => id !== 'fog' && id !== 'tiles').map(id => 'demo/' + id);
	const tracks = s.objectTracks ?? [];
	if (duplicate(tracks.map(t => t.id)) || tracks.some(t => !movable.includes(t.id) ||
		t.keys.some((k, i) => i > 0 && k.t <= t.keys[i - 1]!.t))) {
		ctx.addIssue({ code: 'custom', message: 'Invalid or unresolved object track' });
	}
	if (duplicate(s.motions?.map((m) => m.objectId) ?? [])) ctx.addIssue({ code: 'custom', message: 'Duplicate motion object' });
	const keys = s.camera.keyframes;
	if (s.camera.beatId !== ENCODER_TRACK_V1.beatId || keys.length < ENCODER_MIN_KEYS_V1 || keys.length > ENCODER_MAX_KEYS_V1 ||
		keys.some((k) => k.t > durationMs || !isKeyTimeV1(k.t, durationMs) || k.fov < 10 || k.fov > 120 ||
			([...k.position, ...k.lookAt] as number[]).some(v => Math.abs(v) > 500) ||
			k.position.every((v, axis) => v === k.lookAt[axis]))) {
		ctx.addIssue({ code: 'custom', message: 'Invalid camera pose or unsupported timing' });
	}
});
export type EncoderSettingsV1 = z.infer<typeof settings>;
export const initialEncoderSettingsV1 = (): EncoderSettingsV1 => settings.parse({
	frame: 0, streetAngle: false, hidden: ['tiles'], hiddenBlockoutIds: [], blockoutPlan: null,
	materialLook: 'flat', camera: ENCODER_TRACK_V1, easing: 'cubic-in-out', criticalFrames: []
});

export function projectPoseV1(s: Pick<EncoderSettingsV1, 'streetAngle' | 'camera' | 'easing' | 'durationMs' | 'cameraSpline'>, ms: number) {
	if (!s.streetAngle && s.cameraSpline) return cameraPathSamplerV1(s.cameraSpline as CameraSplinePointV1[], s.durationMs)(ms);
	return s.streetAngle
		? { position: [10.5, 3.2, 13.5] as [number, number, number], lookAt: [0, 1.4, -1] as [number, number, number], fov: 50 }
		: encoderPoseAtV1(ms, s.camera.keyframes, s.easing, s.durationMs);
}

/** Class describes the presentation only. A synthetic actor can never become a measured observation. */
export function sceneManifestV1(input: EncoderSettingsV1) {
	const s = settings.parse(input);
	if (s.durationMs === ENCODER_DURATION_MS_V1) delete s.durationMs;
	if (s.fps === ENCODER_FPS_V1) delete s.fps;
	s.hidden.sort();
	s.hiddenBlockoutIds.sort();
	s.criticalFrames.sort((a, b) => a - b);
	// q and -q are the same orientation; keep one so equal cameras hash equally.
	for (const point of s.cameraSpline ?? []) {
		const quaternion = point.quaternion as [number, number, number, number] | undefined;
		if (quaternion && quaternion[3] < 0) {
			point.quaternion = [-quaternion[0], -quaternion[1], -quaternion[2], -quaternion[3]] as typeof point.quaternion;
		}
	}
	const plan = s.blockoutPlan;
	const layers = ENCODER_LAYERS_V1.filter(l => !plan || l.id === 'fog').map(l => ({
		id: 'demo/' + l.id, tag: l.illustrative ? 'ILLUSTRATIVE' : l.motion, visible: !s.hidden.includes(l.id)
	}));
	const base = buildKeyframeDocumentV1(s.hidden, undefined, s.durationMs, undefined, s.fps);
	return {
		schema: s.cameraSpline ? 'scene-encoder-project-v2' : 'scene-encoder-project-v1', synthetic: true, calibrated: false, authority: 'ILLUSTRATIVE_ONLY',
		notice: 'Synthetic · not original footage', up: 'Y', origin: [0, 0, 0], units: base.units,
		settings: s,
		objects: [
			{ id: 'demo/ground', tag: 'STATIC', visible: true },
			...(plan ? [{ id: 'demo/asphalt', tag: 'STATIC', visible: true }] : []),
			...layers, ...(plan?.items.map(item => ({
				id: 'blockout/' + item.id, tag: computeBlockoutMotionClassV1(item), visible: !s.hiddenBlockoutIds.includes(item.id)
			})) ?? []),
			...(s.motions ?? []).map((m) => ({ id: m.objectId, tag: 'MOVING', visible: true }))
		],
		fps: base.fps, durationMs: base.durationMs, actions: plan ? [] : base.actions,
		actorClock: 'nearest-integer-ms', cameraOverride: s.streetAngle ? projectPoseV1(s, 0) : null
	};
}

export const hashTextV1 = (text: string) => sha256Hex(new TextEncoder().encode(text));
export async function lockSceneV1(s: EncoderSettingsV1) {
	const manifest = sceneManifestV1(s);
	return { manifest, sha256: await hashTextV1(canonical(manifest)) };
}
export type SceneLockV1 = Awaited<ReturnType<typeof lockSceneV1>>;

export async function readSceneV1(text: string): Promise<EncoderSettingsV1> {
	if (new TextEncoder().encode(text).length > 256 * 1024) throw Error('Scene exceeds 256 KiB');
	const raw = JSON.parse(text);
	const verified = await lockSceneV1(settings.parse(raw?.manifest?.settings));
	// Rebuild derived tags, actions and authority. A recomputed hash alone cannot authorize a new claim.
	if (canonical(raw) !== canonical(verified)) throw Error('Scene integrity or provenance mismatch');
	return verified.manifest.settings;
}
