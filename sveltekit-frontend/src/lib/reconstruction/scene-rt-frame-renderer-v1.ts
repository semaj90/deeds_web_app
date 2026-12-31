/**
 * Renders frames of the synthetic encoder scene with the CPU tracer. Builds its own copy of the scene
 * from a serialisable job, so it runs in a worker and never touches the page's scene.
 * Output is a demonstrative reconstruction, not original footage.
 */
import * as THREE from 'three';
import { createRtScene, RECONSTRUCTION_LABEL, RENDER_LIMITS } from '../webgpu/mbvh4-raytracer-v1.js';
import { haltonJitter2DV1 } from '../webgpu/taau-resolve-v1.js';
import {
	ENCODER_FPS_V1,
	ENCODER_DURATION_MS_V1,
	encoderLastFrameV1,
	isEncoderDurationV1,
	encoderPoseAtV1,
	frameToMsV1,
	vehiclePositionAtV1,
	objectTransformAtV1,
	type EncoderEasingV1,
	type ObjectTransformKeyV1
} from './scene-encoder-keyframes-v1.js';
import {
	buildEncoderSceneV1,
	ENCODER_LAYERS_V1,
	type EncoderLayerIdV1,
	type EncoderMaterialLookV1
} from './scene-encoder-scene-three-v1.js';
import { applySceneCameraPoseV1, type SceneCameraPoseV1, type SceneCameraTrackV1 } from './scene-camera-cue-v1.js';
import type { PromptBlockoutPlanV1 } from './prompt-blockout-v1.js';
import { convertSceneForRtV1, type RtLodReportV1, type RtSurfaceTagV1 } from './scene-rt-convert-v1.js';
import { sceneRayTraceSettingsV1Schema, type SceneRayTraceSettingsV1 } from './scene-rt-settings-v1.js';
import { shadeRtFrameV1, type RtTaauInputsV1 } from './scene-rt-shade-v1.js';
import { rtViewFromCameraV1 } from './scene-rt-view-v1.js';
import { retroPostV1, rtLookSettingsV1, RT_MIN_LABEL_WIDTH_V1, type RtLookV1 } from './scene-rt-retro-post-v1.js';

export { sceneRayTraceSettingsV1Schema, SCENE_RAY_TRACE_DEFAULTS_V1, type SceneRayTraceSettingsV1 } from './scene-rt-settings-v1.js';
export type { RtTaauInputsV1 } from './scene-rt-shade-v1.js';

/** Everything the page changes about the scene, in structured-cloneable form. */
export interface RtExportJobV1 {
	hiddenLayers?: readonly EncoderLayerIdV1[];
	blockoutPlan?: PromptBlockoutPlanV1 | null;
	hiddenBlockoutIds?: readonly string[];
	materialLook?: EncoderMaterialLookV1;
	keyframes?: SceneCameraTrackV1['keyframes'];
	easing?: EncoderEasingV1;
	/** Fixed pose that replaces the keyframe camera, as the page's "Street Angle" does. */
	cameraOverride?: Pick<SceneCameraPoseV1, 'position' | 'lookAt' | 'fov'>;
	/** Parallel projection showing `viewHeight` scene units; the keyframes still place the camera. */
	orthographic?: { viewHeight: number };
	/** Keyed by blockout item id or object name; absolute in the object's parent space. */
	objectTransforms?: Readonly<Record<string, readonly ObjectTransformKeyV1[]>>;
	/** Selected or evidence objects, by blockout item id or object name. */
	priorityIds?: readonly string[];
	/** Output size; both even, as H.264 4:2:0 needs. Default 640x360. */
	width?: number;
	height?: number;
	/** Traced size. Default: output size times `LOOKS[look].scale`, within the tracer caps. */
	traceWidth?: number;
	traceHeight?: number;
	look?: RtLookV1;
	settings?: Partial<SceneRayTraceSettingsV1>;
	maxTriangles?: number;
	maxBytes?: number;
	/** Clip length, 8000..20000 in whole seconds. Default 8000. */
	durationMs?: number;
	/** Output frame rate, 15, 24 or 30. Default 30. */
	fps?: number;
	/** Inclusive frame range at `fps`. Default the whole clip. */
	fromFrame?: number;
	toFrame?: number;
}

export interface RtFrameV1 {
	frame: number;
	width: number;
	height: number;
	rgba: Uint8ClampedArray<ArrayBuffer>;
	traceWidth: number;
	traceHeight: number;
	lod: RtLodReportV1;
	/** Low-resolution inputs for `taau-resolve-v1`; jitter is zero unless `settings.taauUpscale`. */
	taau: RtTaauInputsV1;
	timingsMs: { convert: number; bvh: number; trace: number; post: number };
	label: typeof RECONSTRUCTION_LABEL;
}

export function resolveRtSizeV1(job: RtExportJobV1) {
	const width = job.width ?? 640;
	const height = job.height ?? 360;
	if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n % 2 === 0) || width < RT_MIN_LABEL_WIDTH_V1) {
		throw new RangeError(`RT_INVALID_OUTPUT_SIZE:${width}x${height}`);
	}
	const { scale } = rtLookSettingsV1(job.look ?? 'n64');
	// One factor for both axes, so the tracer caps never change the aspect.
	const fit = Math.min(scale, RENDER_LIMITS.maxWidth / width, RENDER_LIMITS.maxHeight / height);
	return {
		width,
		height,
		traceWidth: job.traceWidth ?? Math.max(1, Math.round(width * fit)),
		traceHeight: job.traceHeight ?? Math.max(1, Math.round(height * fit))
	};
}

function throwIfAborted(signal: AbortSignal | undefined) {
	if (signal?.aborted) throw new DOMException('Render aborted', 'AbortError');
}

export function createRtFrameRendererV1(job: RtExportJobV1) {
	const size = resolveRtSizeV1(job);
	const look = job.look ?? 'n64';
	const settings = sceneRayTraceSettingsV1Schema.parse(job.settings ?? {});
	const durationMs = job.durationMs ?? ENCODER_DURATION_MS_V1;
	rtFrameRangeV1(job);
	const built = buildEncoderSceneV1();
	if (job.materialLook) built.setMaterialLook(job.materialLook);
	if (job.blockoutPlan) built.applyBlockoutPlan(job.blockoutPlan);
	const hidden = job.hiddenLayers ?? ['tiles'];
	for (const { id } of ENCODER_LAYERS_V1) built.setLayer(id, !hidden.includes(id));
	for (const id of job.hiddenBlockoutIds ?? []) built.setBlockoutItemVisible(id, false);
	// Same lens and depth range as the encoder page's camera.
	const half = (job.orthographic?.viewHeight ?? 0) / 2;
	const aspect = size.width / size.height;
	const camera = job.orthographic
		? new THREE.OrthographicCamera(-half * aspect, half * aspect, half, -half, 0.1, 500)
		: new THREE.PerspectiveCamera(45, aspect, 0.1, 500);
	const target = new THREE.Vector3();
	const byId = new Map<string, THREE.Object3D>();
	built.scene.traverse((object) => {
		for (const id of [object.userData.blockoutId, object.name]) if (id && !byId.has(id)) byId.set(id, object);
	});
	byId.set('vehicle', built.vehicle);
	const transforms = Object.entries(job.objectTransforms ?? {}).map(([id, keys]) => {
		const object = byId.get(id);
		if (!object || !keys.length) throw new Error(`RT_UNKNOWN_TRANSFORM_TARGET:${id}`);
		return { id, keys, object };
	});
	const moving = new Map<THREE.Object3D, string>([[built.vehicle, 'vehicle']]);
	for (const { id, object } of transforms) moving.set(object, id);
	const priority = new Set(job.priorityIds ?? []);
	const isPriority = (object: THREE.Object3D) => {
		for (let node: THREE.Object3D | null = object; node; node = node.parent) {
			if (node.userData.selected || node.userData.evidence) return true;
			if (priority.has(node.userData.blockoutId) || priority.has(node.name)) return true;
		}
		return false;
	};
	// Tiles go on large static surfaces; a tile on a moving one would slide across it.
	const surfaceOf = (object: THREE.Object3D): RtSurfaceTagV1 => {
		for (let node: THREE.Object3D | null = object; node; node = node.parent) {
			const motion = moving.get(node);
			if (motion) return { motion };
		}
		if (object.name === 'synthetic-ground' || object.name === 'prompt-blockout-asphalt-slab') return { tile: 'speckle' };
		if (object.name.includes('wall')) return { tile: 'brick' };
		if ((object as THREE.InstancedMesh).isInstancedMesh) return {};
		const layer = object.parent?.name;
		if (layer === 'buildings') return { tile: 'brick' };
		if (layer === 'roads' || layer === 'roundabout' || layer === 'hills') return { tile: 'speckle' };
		return {};
	};

	/** Moves the camera and every animated object to a frame. */
	const pose = (index: number) => {
		const at = frameToMsV1(index, durationMs, job.fps);
		const next = { ...encoderPoseAtV1(at, job.keyframes, job.easing, durationMs), ...job.cameraOverride };
		if (camera instanceof THREE.PerspectiveCamera) applySceneCameraPoseV1(camera, target, next);
		else {
			const down = Math.hypot(next.lookAt[0] - next.position[0], next.lookAt[2] - next.position[2]) < 1e-6;
			camera.up.set(0, down ? 0 : 1, down ? -1 : 0);
			camera.position.set(...next.position);
			camera.lookAt(...next.lookAt);
		}
		built.vehicle.position.set(...vehiclePositionAtV1(at, durationMs));
		for (const { keys, object } of transforms) {
			const t = objectTransformAtV1(keys, at);
			object.position.set(...t.position);
			object.rotation.y = (t.rotationYDeg * Math.PI) / 180;
			object.scale.set(...t.scale);
		}
		built.scene.updateMatrixWorld(true);
	};

	return {
		async render(frame: number, signal?: AbortSignal): Promise<RtFrameV1> {
			throwIfAborted(signal);
			// The previous frame is derived from time, so any frame range gives the same motion vectors.
			pose(Math.max(0, frame - 1));
			const previousView = rtViewFromCameraV1(camera, size.traceWidth, size.traceHeight);
			const before = [...moving.keys()].map((object) => object.matrixWorld.clone());
			pose(frame);
			const motions = Object.fromEntries(
				[...moving].map(([object, name], i) => [name, before[i]!.multiply(object.matrixWorld.clone().invert()).elements])
			);

			const start = performance.now();
			const converted = convertSceneForRtV1(built.scene, camera, {
				width: size.traceWidth,
				height: size.traceHeight,
				maxTriangles: job.maxTriangles,
				maxBytes: job.maxBytes,
				surfaceOf,
				isPriority,
				keepOffscreen: settings.shadows || settings.bounces > 1 || settings.ambientOcclusion
			});
			const convertedAt = performance.now();
			const scene = createRtScene(converted.triangles, converted.materials);
			const builtAt = performance.now();
			const jitter = settings.taauUpscale ? haltonJitter2DV1(frame) : { jitterX: 0, jitterY: 0 };
			const taau = await shadeRtFrameV1({
				scene,
				materials: converted.materials,
				view: converted.view,
				previousView,
				motions,
				width: size.traceWidth,
				height: size.traceHeight,
				settings,
				sky: converted.sky,
				lightDirection: converted.lightDirection,
				...jitter,
				// Fixed noise, so it does not crawl; TAAU needs it to change to average it out.
				seed: settings.taauUpscale ? frame + 1 : 1,
				signal
			});
			const tracedAt = performance.now();
			const rgba = retroPostV1(taau.color, size.traceWidth, size.traceHeight, size.width, size.height, look);
			return {
				frame,
				...size,
				rgba,
				taau,
				lod: converted.report,
				timingsMs: {
					convert: convertedAt - start,
					bvh: builtAt - convertedAt,
					trace: tracedAt - builtAt,
					post: performance.now() - tracedAt
				},
				label: RECONSTRUCTION_LABEL
			};
		},
		dispose: () => built.dispose()
	};
}

export function rtFrameRangeV1(job: RtExportJobV1): number[] {
	const durationMs = job.durationMs ?? ENCODER_DURATION_MS_V1;
	if (!isEncoderDurationV1(durationMs)) throw new Error(`RT_DURATION_INVALID:${durationMs}`);
	const last = encoderLastFrameV1(durationMs, job.fps);
	const from = job.fromFrame ?? 0;
	const to = job.toFrame ?? last;
	if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > last || to < from) {
		throw new RangeError(`RT_INVALID_FRAME_RANGE:${from}..${to}`);
	}
	return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

export const RT_EXPORT_FPS_V1 = ENCODER_FPS_V1;
