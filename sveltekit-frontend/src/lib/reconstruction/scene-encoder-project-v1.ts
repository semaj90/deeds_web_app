import { z } from 'zod';
import { stableStringifySceneDocumentV1 as canonical } from '../splat/scene-document-v1.js';
import { sha256Hex } from '../splat/spz-loader.js';
import { computeBlockoutMotionClassV1 } from './blockout-postprocess-v1.js';
import { PromptBlockoutPlanV1Schema } from './prompt-blockout-v1.js';
import { sceneCameraTrackV1Schema } from './scene-camera-cue-v1.js';
import { ENCODER_LAYERS_V1 } from './scene-encoder-scene-three-v1.js';
import { buildKeyframeDocumentV1, ENCODER_LAST_FRAME_V1, ENCODER_TRACK_V1, encoderPoseAtV1 } from './scene-encoder-keyframes-v1.js';

const layerIds = ENCODER_LAYERS_V1.map(l => l.id);
const frame = z.number().int().min(0).max(ENCODER_LAST_FRAME_V1);
const settings = z.object({
	frame,
	streetAngle: z.boolean(),
	hidden: z.array(z.enum(layerIds)).max(layerIds.length),
	hiddenBlockoutIds: z.array(z.string().max(48)).max(48),
	blockoutPlan: PromptBlockoutPlanV1Schema.nullable(),
	materialLook: z.enum(['flat', 'ps1', 'n64', 'preview128']),
	easing: z.enum(['linear', 'hold', 'cubic-in-out']),
	camera: sceneCameraTrackV1Schema,
	criticalFrames: z.array(frame).max(8)
}).strict().superRefine((s, ctx) => {
	const ids = s.blockoutPlan?.items.map(item => item.id) ?? [];
	const duplicate = (rows: readonly unknown[]) => new Set(rows).size !== rows.length;
	if (duplicate(ids) || duplicate(s.hidden) || duplicate(s.hiddenBlockoutIds) || duplicate(s.criticalFrames) ||
		s.hiddenBlockoutIds.some(id => !ids.includes(id))) {
		ctx.addIssue({ code: 'custom', message: 'Duplicate or unresolved scene identity' });
	}
	const keys = s.camera.keyframes;
	if (s.camera.beatId !== ENCODER_TRACK_V1.beatId || keys.length !== ENCODER_TRACK_V1.keyframes.length ||
		keys.some((k, i) => k.t !== ENCODER_TRACK_V1.keyframes[i]?.t || k.fov < 10 || k.fov > 120 ||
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

export function projectPoseV1(s: Pick<EncoderSettingsV1, 'streetAngle' | 'camera' | 'easing'>, ms: number) {
	return s.streetAngle
		? { position: [10.5, 3.2, 13.5] as [number, number, number], lookAt: [0, 1.4, -1] as [number, number, number], fov: 50 }
		: encoderPoseAtV1(ms, s.camera.keyframes, s.easing);
}

/** Class describes the presentation only. A synthetic actor can never become a measured observation. */
export function sceneManifestV1(input: EncoderSettingsV1) {
	const s = settings.parse(input);
	s.hidden.sort();
	s.hiddenBlockoutIds.sort();
	s.criticalFrames.sort((a, b) => a - b);
	const plan = s.blockoutPlan;
	const layers = ENCODER_LAYERS_V1.filter(l => !plan || l.id === 'fog').map(l => ({
		id: 'demo/' + l.id, tag: l.illustrative ? 'ILLUSTRATIVE' : l.motion, visible: !s.hidden.includes(l.id)
	}));
	const base = buildKeyframeDocumentV1(s.hidden);
	return {
		schema: 'scene-encoder-project-v1', synthetic: true, calibrated: false, authority: 'ILLUSTRATIVE_ONLY',
		notice: 'Synthetic · not original footage', up: 'Y', origin: [0, 0, 0], units: base.units,
		settings: s,
		objects: [
			{ id: 'demo/ground', tag: 'STATIC', visible: true },
			...(plan ? [{ id: 'demo/asphalt', tag: 'STATIC', visible: true }] : []),
			...layers, ...(plan?.items.map(item => ({
				id: 'blockout/' + item.id, tag: computeBlockoutMotionClassV1(item), visible: !s.hiddenBlockoutIds.includes(item.id)
			})) ?? [])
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
