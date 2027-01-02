import * as THREE from 'three';
import type { SceneRendererHandleV1 } from './scene-browser-runtime-v1.js';
import { generateHalton23JitterSequenceV1 } from '../spatial/taau-presets-v1.js';
import { sha256Hex } from '../splat/spz-loader.js';
import { applySceneCameraPoseV1 } from './scene-camera-cue-v1.js';
import { ENCODER_DURATION_MS_V1, ENCODER_FPS_V1, formatTimecodeV1, vehiclePositionAtV1 } from './scene-encoder-keyframes-v1.js';
import { buildEncoderSceneV1, ENCODER_LAYERS_V1 } from './scene-encoder-scene-three-v1.js';
import { projectPoseV1, type EncoderSettingsV1, type SceneLockV1 } from './scene-encoder-project-v1.js';

export function configureEncoderV1(built: ReturnType<typeof buildEncoderSceneV1>, s: EncoderSettingsV1, stripped = false) {
	for (const l of ENCODER_LAYERS_V1) built.setLayer(l.id, !s.hidden.includes(l.id) && !(stripped && l.illustrative));
	built.applyBlockoutPlan(s.blockoutPlan);
	for (const item of s.blockoutPlan?.items ?? []) {
		built.setBlockoutItemVisible(item.id, !s.hiddenBlockoutIds.includes(item.id) && !(stripped && item.illustrative));
	}
	return built.setMaterialLook(s.materialLook);
}

const linear = Float64Array.from({ length: 256 }, (_, i) =>
	i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4);
const srgb = (x: number) => 255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
const phases = generateHalton23JitterSequenceV1(8);

/** Reuse the preview context. Each sample is read synchronously, before WebGL discards its drawing buffer. */
export function captureSceneFrameV1(renderer: SceneRendererHandleV1['renderer'], built: ReturnType<typeof buildEncoderSceneV1>,
	s: EncoderSettingsV1, frame: number, stripped: boolean, still: boolean) {
	const ms = frame * 1000 / (s.fps ?? ENCODER_FPS_V1);
	const pose = projectPoseV1(s, ms);
	const width = renderer.domElement.width, height = renderer.domElement.height;
	const camera = new THREE.PerspectiveCamera(pose.fov, width / height, 0.1, 500);
	applySceneCameraPoseV1(camera, new THREE.Vector3(), pose);
	built.vehicle.position.set(...vehiclePositionAtV1(ms, s.durationMs));
	const output = document.createElement('canvas');
	output.width = width;
	output.height = height;
	const ctx = output.getContext('2d', { willReadFrequently: true })!;
	const mean = still ? new Float64Array(width * height * 3) : null;
	let count = 0;
	for (const [x, y] of still ? phases : [[0, 0] as const]) {
		camera.setViewOffset(width, height, x, y, width, height);
		renderer.render(built.scene, camera);
		const context = (renderer as unknown as { getContext?: () => WebGLRenderingContext | WebGL2RenderingContext }).getContext?.();
		if (context?.isContextLost()) throw Error('Context lost during export');
		ctx.drawImage(renderer.domElement, 0, 0);
		if (!mean) break;
		const sample = ctx.getImageData(0, 0, width, height);
		count++;
		for (let i = 0, j = 0; i < sample.data.length; i += 4) {
			for (let c = 0; c < 3; c++, j++) {
				mean[j] += (linear[sample.data[i + c]!]! - mean[j]!) / count;
				if (count === phases.length) sample.data[i + c] = srgb(mean[j]!);
			}
		}
		if (count === phases.length) ctx.putImageData(sample, 0, 0);
	}
	ctx.fillStyle = '#141312';
	ctx.fillRect(0, height - 34, width, 34);
	ctx.fillStyle = '#ffe59a';
	ctx.font = 'bold 14px monospace';
	const xyz = pose.position.map(v => v.toFixed(2)).join(', ');
	ctx.fillText('Synthetic · not original footage  |  ' + formatTimecodeV1(ms) + '  |  XYZ ' + xyz +
		'  |  ' + (stripped ? 'Scenery hidden' : 'As authored'), 14, height - 12, width - 28);
	return output;
}

async function glb(built: ReturnType<typeof buildEncoderSceneV1>, s: EncoderSettingsV1) {
	const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
	const animations: THREE.AnimationClip[] = [];
	if (!s.blockoutPlan && built.vehicle.visible) {
		const seconds = (s.durationMs ?? ENCODER_DURATION_MS_V1) / 1000;
		const times = [0, seconds];
		animations.push(new THREE.AnimationClip('Synthetic approach', seconds, [
			new THREE.VectorKeyframeTrack(built.vehicle.name + '.position', times,
				times.flatMap(t => vehiclePositionAtV1(t * 1000, s.durationMs)))
		]));
	}
	built.vehicle.position.set(...vehiclePositionAtV1(0));
	built.scene.userData = { synthetic: true, calibrated: false, notice: 'Synthetic · not original footage' };
	const binary = await new GLTFExporter().parseAsync(built.scene, {
		binary: true, trs: true, onlyVisible: true, includeCustomExtensions: true, animations
	});
	if (!(binary instanceof ArrayBuffer)) throw Error('Expected binary GLB');
	return new Uint8Array(binary);
}

export function referenceFramesV1(s: EncoderSettingsV1) {
	return [...new Set([...s.camera.keyframes.map(k => Math.round(k.t * (s.fps ?? ENCODER_FPS_V1) / 1000)), ...s.criticalFrames])].sort((a,b) => a-b);
}

export async function reviewBundleV1(renderer: SceneRendererHandleV1['renderer'], lock: SceneLockV1, progress: (message: string) => void) {
	const { zipSync } = await import('three/addons/libs/fflate.module.js');
	const s = lock.manifest.settings;
	const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 2));
	const files: Record<string, Uint8Array> = { 'scene.json': bytes(lock) };
	const built = buildEncoderSceneV1();
	const size = renderer.getSize(new THREE.Vector2());
	const ratio = renderer.getPixelRatio();
	try {
		renderer.setPixelRatio(1);
		renderer.setSize(960, 540, false);
		for (const stripped of [false, true]) {
			configureEncoderV1(built, s, stripped);
			if (!stripped) files['scene.glb'] = await glb(built, s);
			for (const frame of referenceFramesV1(s)) {
				const name = (stripped ? 'scenery-hidden/' : 'authored/') + 'frame-' + frame + '.png';
				progress('Rendering ' + name);
				const canvas = captureSceneFrameV1(renderer, built, s, frame, stripped, true);
				const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
					b => b ? resolve(b) : reject(Error('PNG capture failed')), 'image/png'));
				files[name] = new Uint8Array(await png.arrayBuffer());
			}
		}
	} finally {
		built.dispose();
		renderer.setPixelRatio(ratio);
		renderer.setSize(size.x, size.y, false);
	}
	const hashes: Record<string, string> = {};
	for (const [path, file] of Object.entries(files)) hashes[path] = await sha256Hex(file);
	files['review.json'] = bytes({ schema: 'scene-encoder-review-v1', sceneSha256: lock.sha256, hashes,
		width: 960, height: 540, samples: 8, jitter: 'Halton 2,3', averaging: 'linear-sRGB', three: THREE.REVISION,
		authority: 'ILLUSTRATIVE_ONLY', review: 'PENDING', motionApproved: false });
	return new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: 'application/zip' });
}
