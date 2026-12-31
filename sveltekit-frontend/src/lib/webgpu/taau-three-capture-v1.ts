/**
 * Low-res color, depth, motion and jitter from an existing Three.js WebGL2 scene, and a view that
 * feeds them to the TAAU adapter. Uses the page's renderer; creates no second one.
 *
 * Limits: skinned and morphed meshes get no deformation motion; per-instance motion is not tracked;
 * meshes with a custom ShaderMaterial (e.g. splats) keep their color but are treated as background
 * for depth and motion; lines, points and sprites likewise.
 */
import * as THREE from 'three';
import { applyTaauJitterToCameraV1, classifyMeshReactivityV1 } from './taau-mesh-gbuffer-v1.js';
import {
	createTaauUpscalerV1,
	isCameraCutV1,
	TAAU_OFFSCREEN_MOTION_V1,
	type TaauCameraStateV1,
	type TaauFrameV1,
	type TaauUpscalerV1
} from './taau-scene-adapter-v1.js';

const VERTEX = /* glsl */ `
uniform mat4 uCurrViewProj;
uniform mat4 uPrevViewProj;
uniform mat4 uPrevModel;
out vec4 vCurr;
out vec4 vPrev;
void main() {
  vec4 local = vec4(position, 1.0);
  #ifdef USE_INSTANCING
  local = instanceMatrix * local;
  #endif
  vCurr = uCurrViewProj * modelMatrix * local;
  vPrev = uPrevViewProj * uPrevModel * local;
  gl_Position = vCurr;
}
`;

// RG = prevUV - currUV (GL, y up), B = reversed-Z, A = 1 + reactive (0 = background).
const FRAGMENT = /* glsl */ `
uniform float uReactive;
in vec4 vCurr;
in vec4 vPrev;
out vec4 outColor;
void main() {
  vec2 motion = vec2(${TAAU_OFFSCREEN_MOTION_V1}.0);
  if (vPrev.w > 1e-6) motion = (vPrev.xy / vPrev.w - vCurr.xy / vCurr.w) * 0.5;
  float depth = clamp(0.5 - 0.5 * vCurr.z / vCurr.w, 0.0, 1.0);
  outColor = vec4(motion, depth, 1.0 + uReactive);
}
`;

/** Motion (GL UV, y up) of a point at infinity under the camera change, for the pixel at (u, v). */
export function backgroundMotionV1(
	u: number,
	v: number,
	currViewProjInverse: THREE.Matrix4,
	prevViewProj: THREE.Matrix4
): [number, number] {
	const near = new THREE.Vector3(u * 2 - 1, v * 2 - 1, -1).applyMatrix4(currViewProjInverse);
	const far = new THREE.Vector3(u * 2 - 1, v * 2 - 1, 1).applyMatrix4(currViewProjInverse);
	const dir = far.sub(near).normalize();
	const clip = new THREE.Vector4(dir.x, dir.y, dir.z, 0).applyMatrix4(prevViewProj);
	if (clip.w <= 1e-6) return [TAAU_OFFSCREEN_MOTION_V1, TAAU_OFFSCREEN_MOTION_V1];
	return [(clip.x / clip.w) * 0.5 + 0.5 - u, (clip.y / clip.w) * 0.5 + 0.5 - v];
}

const srgb = (v: number) =>
	v <= 0.0031308 ? Math.max(0, v) * 12.92 : Math.min(1, 1.055 * v ** (1 / 2.4) - 0.055);

/**
 * Bottom-up GL readbacks to the adapter's top-down convention: rows, motion.y and jitter.y all flip.
 */
export function glReadbackToTaauFrameV1(input: {
	width: number;
	height: number;
	/** Linear RGBA. */
	color: Float32Array;
	/** RG motion, B depth, A = 1 + reactive or 0. */
	gbuffer: Float32Array;
	jitterX: number;
	jitterY: number;
	background: (u: number, v: number) => [number, number];
}): TaauFrameV1 {
	const { width, height, color, gbuffer } = input;
	const n = width * height;
	const out: TaauFrameV1 = {
		color: new Float32Array(n * 4),
		depth: new Float32Array(n),
		motion: new Float32Array(n * 2),
		reactive: new Float32Array(n),
		jitterX: input.jitterX,
		jitterY: -input.jitterY
	};
	for (let y = 0; y < height; y++) {
		const glY = height - 1 - y;
		for (let x = 0; x < width; x++) {
			const i = y * width + x;
			const s = (glY * width + x) * 4;
			for (let c = 0; c < 3; c++) out.color[i * 4 + c] = srgb(color[s + c]);
			out.color[i * 4 + 3] = 1;
			const covered = gbuffer[s + 3] > 0.5;
			const [mx, my] = covered
				? [gbuffer[s], gbuffer[s + 1]]
				: input.background((x + 0.5) / width, (glY + 0.5) / height);
			out.motion[i * 2] = mx;
			out.motion[i * 2 + 1] = -my;
			out.depth[i] = covered ? gbuffer[s + 2] : 0;
			out.reactive![i] = covered ? gbuffer[s + 3] - 1 : 0;
		}
	}
	return out;
}

export function createTaauSceneCaptureV1(
	renderer: THREE.WebGLRenderer,
	width: number,
	height: number
) {
	const options = {
		type: THREE.FloatType,
		minFilter: THREE.NearestFilter,
		magFilter: THREE.NearestFilter
	};
	const colorTarget = new THREE.WebGLRenderTarget(width, height, options);
	const gTarget = new THREE.WebGLRenderTarget(width, height, options);
	const colorPixels = new Float32Array(width * height * 4);
	const gPixels = new Float32Array(width * height * 4);
	const materials = new Map<THREE.Mesh, THREE.ShaderMaterial>();
	let prevModels = new WeakMap<THREE.Object3D, THREE.Matrix4>();
	let prevViewProj: THREE.Matrix4 | null = null;
	let prevCamera: TaauCameraStateV1 | null = null;
	let index = 0;

	function gMaterial(mesh: THREE.Mesh, currViewProj: THREE.Matrix4) {
		let material = materials.get(mesh);
		if (!material) {
			material = new THREE.ShaderMaterial({
				glslVersion: THREE.GLSL3,
				vertexShader: VERTEX,
				fragmentShader: FRAGMENT,
				uniforms: {
					uCurrViewProj: { value: new THREE.Matrix4() },
					uPrevViewProj: { value: new THREE.Matrix4() },
					uPrevModel: { value: new THREE.Matrix4() },
					uReactive: { value: 0 }
				}
			});
			materials.set(mesh, material);
		}
		const original = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
		material.side = original.side;
		material.uniforms.uCurrViewProj.value.copy(currViewProj);
		material.uniforms.uPrevViewProj.value.copy(prevViewProj ?? currViewProj);
		material.uniforms.uPrevModel.value.copy(prevModels.get(mesh) ?? mesh.matrixWorld);
		material.uniforms.uReactive.value = classifyMeshReactivityV1(mesh.material as THREE.Material);
		return material;
	}

	/** Renders one jittered low-res frame. `cut` means history must be dropped. */
	function capture(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
		scene.updateMatrixWorld();
		camera.updateMatrixWorld();
		const forward = camera.getWorldDirection(new THREE.Vector3()).toArray();
		const state: TaauCameraStateV1 = {
			position: camera.getWorldPosition(new THREE.Vector3()).toArray(),
			forward,
			fovDeg: camera.fov
		};
		const cut = isCameraCutV1(prevCamera, state);
		if (cut) {
			prevViewProj = null;
			prevModels = new WeakMap();
		}
		const currViewProj = new THREE.Matrix4().multiplyMatrices(
			camera.projectionMatrix,
			camera.matrixWorldInverse
		);

		const oldTarget = renderer.getRenderTarget();
		const oldClear = renderer.getClearColor(new THREE.Color());
		const oldAlpha = renderer.getClearAlpha();
		const background = scene.background;
		const projection = camera.projectionMatrix.clone();
		const inverse = camera.projectionMatrixInverse.clone();
		const swapped: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = [];
		const hidden: THREE.Object3D[] = [];
		let jitter: { jitterX: number; jitterY: number };
		try {
			jitter = applyTaauJitterToCameraV1(camera, projection.elements, index++, width, height);
			camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
			renderer.setRenderTarget(colorTarget);
			renderer.render(scene, camera);
			renderer.readRenderTargetPixels(colorTarget, 0, 0, width, height, colorPixels);

			camera.projectionMatrix.copy(projection);
			camera.projectionMatrixInverse.copy(inverse);
			scene.traverseVisible((object) => {
				const mesh = object as THREE.Mesh;
				const drawable = object as THREE.Line & THREE.Points & THREE.Sprite;
				if (mesh.isMesh) {
					const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
					if (list.some((m) => (m as THREE.ShaderMaterial).isShaderMaterial)) hidden.push(mesh);
					else swapped.push({ mesh, material: mesh.material });
				} else if (drawable.isLine || drawable.isPoints || drawable.isSprite) {
					hidden.push(object);
				}
			});
			for (const { mesh } of swapped) mesh.material = gMaterial(mesh, currViewProj);
			for (const object of hidden) object.visible = false;
			scene.background = null;
			renderer.setClearColor(0x000000, 0);
			renderer.setRenderTarget(gTarget);
			renderer.render(scene, camera);
			renderer.readRenderTargetPixels(gTarget, 0, 0, width, height, gPixels);
			for (const { mesh } of swapped) {
				const stored = prevModels.get(mesh);
				if (stored) stored.copy(mesh.matrixWorld);
				else prevModels.set(mesh, mesh.matrixWorld.clone());
			}
		} finally {
			for (const { mesh, material } of swapped) mesh.material = material;
			for (const object of hidden) object.visible = true;
			scene.background = background;
			camera.projectionMatrix.copy(projection);
			camera.projectionMatrixInverse.copy(inverse);
			renderer.setClearColor(oldClear, oldAlpha);
			renderer.setRenderTarget(oldTarget);
		}

		const currInverse = currViewProj.clone().invert();
		const previous = prevViewProj ?? currViewProj;
		const frame = glReadbackToTaauFrameV1({
			width,
			height,
			color: colorPixels,
			gbuffer: gPixels,
			...jitter,
			background: (u, v) => backgroundMotionV1(u, v, currInverse, previous)
		});
		prevViewProj = currViewProj;
		prevCamera = state;
		return { frame, cut };
	}

	return {
		capture,
		reset() {
			prevCamera = null;
		},
		dispose() {
			colorTarget.dispose();
			gTarget.dispose();
			for (const material of materials.values()) material.dispose();
			materials.clear();
		}
	};
}

export type TaauViewResultV1 =
	| {
			ok: true;
			/**
			 * Draws the current scene into `output`. `samples` > 1 accumulates a still frame
			 * (use for paused views and export frames).
			 */
			render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, samples?: number): Promise<void>;
			/** Call after anything appears or vanishes (layers, blockout, material look). */
			reset(): void;
			dispose(): void;
	  }
	| { ok: false; reason: string };

/** `output` is a 2D canvas laid over the WebGL canvas; its size becomes the upscaled size. */
export async function createTaauViewV1(
	renderer: THREE.WebGLRenderer,
	output: HTMLCanvasElement,
	{ width, height, scale = 2 }: { width: number; height: number; scale?: number }
): Promise<TaauViewResultV1> {
	if (!renderer.extensions.has('EXT_color_buffer_float')) {
		return { ok: false, reason: 'TAAU unavailable: WebGL2 cannot render to float targets' };
	}
	const context = output.getContext('2d');
	if (!context) return { ok: false, reason: 'TAAU unavailable: no 2D context on the output canvas' };
	const renderWidth = Math.max(1, Math.round(width / Math.max(1, scale)));
	const renderHeight = Math.max(1, Math.round(height / Math.max(1, scale)));
	const made = await createTaauUpscalerV1({
		renderWidth,
		renderHeight,
		displayWidth: width,
		displayHeight: height
	});
	if (made.ok === false) return { ok: false, reason: made.reason };
	const upscaler: TaauUpscalerV1 = made.upscaler;
	const capture = createTaauSceneCaptureV1(renderer, renderWidth, renderHeight);
	output.width = width;
	output.height = height;
	let queue: Promise<unknown> = Promise.resolve();
	let disposed = false;

	return {
		ok: true,
		render(scene, camera, samples = 1) {
			const next = queue.then(async () => {
				for (let i = 0; i < samples && !disposed; i++) {
					// Reads the scene and camera when this queued job runs, not when render() was called.
					const { frame, cut } = capture.capture(scene, camera);
					if (cut) upscaler.reset();
					const rgba = await upscaler.resolve(frame);
					if (!disposed && i === samples - 1) context.putImageData(new ImageData(rgba, width, height), 0, 0);
				}
			});
			queue = next.catch(() => {});
			return next;
		},
		reset() {
			capture.reset();
		},
		dispose() {
			disposed = true;
			capture.dispose();
			upscaler.dispose();
		}
	};
}
