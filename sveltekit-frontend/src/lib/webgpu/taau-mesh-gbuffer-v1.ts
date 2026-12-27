/**
 * TAAU Mesh G-Buffer Shader & Tracker (v1)
 *
 * Works uniformly on any Three.js `Object3D` hierarchy loaded from `.obj`, `.fbx`, or `.glb`
 * (`OBJLoader`, `FBXLoader`, `GLTFLoader`). Generates the 3 analytical inputs required by
 * `taau-resolve-v1.wgsl`:
 *   - Motion vectors (`prevUV - currUV`, unjittered — static pixels emit exact `(0, 0)`)
 *   - Reversed-Z depth / disparity (`1.0` near -> `0.0` far)
 *   - Reactive mask (`0.0` opaque, clamped up to `0.9` on glass/particles/alpha-blended meshes)
 */

import { haltonJitter2DV1 } from './taau-resolve-v1.js';

export const TAAU_DEFAULT_REACTIVE_OPAQUE = 0.0;
export const TAAU_DEFAULT_REACTIVE_TRANSPARENT = 0.9;

/** GLSL vertex shader outputting unjittered current & previous clip-space positions + reversed-Z depth. */
export const TAAU_GBUFFER_VERTEX_GLSL_V1 = /* glsl */ `
uniform mat4 uCurrViewProj;
uniform mat4 uPrevViewProj;
uniform mat4 uCurrModel;
uniform mat4 uPrevModel;

varying vec4 vCurrClip;
varying vec4 vPrevClip;

void main() {
  vec4 localPos = vec4(position, 1.0);
  vCurrClip = uCurrViewProj * (uCurrModel * localPos);
  vPrevClip = uPrevViewProj * (uPrevModel * localPos);
  gl_Position = vCurrClip;
}
`;

/**
 * GLSL fragment shader (WebGL2 GLSL ES 3.00 / MRT-ready) writing:
 *   layout(location = 0) out vec4 oMotion;   // xy = prevUV - currUV, zw = (0, 1)
 *   layout(location = 1) out vec4 oDepth;    // r  = reversed-Z [0..1] (1 = near, 0 = far)
 *   layout(location = 2) out vec4 oReactive; // r  = reactive mask [0..0.9]
 */
export const TAAU_GBUFFER_FRAGMENT_GLSL_V1 = /* glsl */ `
precision highp float;

uniform float uReactiveValue;
uniform float uReactiveClamp;

varying vec4 vCurrClip;
varying vec4 vPrevClip;

void main() {
  vec2 currNdc = vCurrClip.xy / max(abs(vCurrClip.w), 1e-6);
  vec2 prevNdc = vPrevClip.xy / max(abs(vPrevClip.w), 1e-6);

  vec2 currUV = currNdc * 0.5 + 0.5;
  vec2 prevUV = prevNdc * 0.5 + 0.5;

  // Static pixels report exact (0, 0) velocity when currMVP == prevMVP.
  vec2 motion = prevUV - currUV;

  // Reversed-Z normalized depth: 1.0 at near plane, 0.0 at far plane.
  float ndcZ = vCurrClip.z / max(abs(vCurrClip.w), 1e-6);
  float reversedZ = clamp(1.0 - (ndcZ * 0.5 + 0.5), 0.0, 1.0);

  float reactive = clamp(uReactiveValue, 0.0, uReactiveClamp);

  gl_FragData[0] = vec4(motion, 0.0, 1.0);
  gl_FragData[1] = vec4(reversedZ, 0.0, 0.0, 1.0);
  gl_FragData[2] = vec4(reactive, 0.0, 0.0, 1.0);
}
`;

export interface Matrix4Like {
	elements: ArrayLike<number>;
}

export interface MaterialLike {
	transparent?: boolean;
	opacity?: number;
	alphaTest?: number;
	name?: string;
}

export interface MeshLike {
	uuid: string;
	isMesh?: boolean;
	name?: string;
	matrixWorld: Matrix4Like;
	material?: MaterialLike | MaterialLike[];
	traverse?: (cb: (obj: MeshLike) => void) => void;
}

export interface TrackedMeshStateV1 {
	uuid: string;
	name: string;
	reactiveValue: number;
	prevModel: Float32Array;
	currModel: Float32Array;
}

export interface CameraProjectionLike {
	projectionMatrix: { elements: Float32Array | number[] };
}

/** Determine default reactive mask weight for a loaded OBJ/FBX/GLB mesh material. */
export function classifyMeshReactivityV1(
	material?: MaterialLike | MaterialLike[],
	reactiveClamp = TAAU_DEFAULT_REACTIVE_TRANSPARENT
): number {
	const mats = Array.isArray(material) ? material : material ? [material] : [];
	const isReactive = mats.some((m) => {
		const n = (m.name ?? '').toLowerCase();
		return (
			m.transparent === true ||
			(typeof m.opacity === 'number' && m.opacity < 0.999) ||
			(typeof m.alphaTest === 'number' && m.alphaTest > 0) ||
			n.includes('glass') ||
			n.includes('water') ||
			n.includes('particle') ||
			n.includes('smoke')
		);
	});
	return isReactive ? Math.min(TAAU_DEFAULT_REACTIVE_TRANSPARENT, reactiveClamp) : TAAU_DEFAULT_REACTIVE_OPAQUE;
}

/**
 * Traverse any loaded `.obj` / `.fbx` / `.glb` `Object3D` root and maintain per-mesh
 * `prevModel` / `currModel` 4x4 matrices (column-major Float32Array[16]) for unjittered
 * TAAU motion-vector generation.
 */
export function createTaauMeshTrackerV1(reactiveClamp = TAAU_DEFAULT_REACTIVE_TRANSPARENT) {
	const states = new Map<string, TrackedMeshStateV1>();

	function update(root: MeshLike): TrackedMeshStateV1[] {
		const active: TrackedMeshStateV1[] = [];
		const visit = (obj: MeshLike) => {
			if (obj.isMesh) {
				const world = obj.matrixWorld.elements;
				let entry = states.get(obj.uuid);
				if (!entry) {
					const initial = new Float32Array(16);
					for (let i = 0; i < 16; i += 1) initial[i] = world[i] ?? 0;
					entry = {
						uuid: obj.uuid,
						name: obj.name ?? obj.uuid,
						reactiveValue: classifyMeshReactivityV1(obj.material, reactiveClamp),
						prevModel: new Float32Array(initial),
						currModel: new Float32Array(initial),
					};
					states.set(obj.uuid, entry);
				} else {
					entry.prevModel.set(entry.currModel);
					for (let i = 0; i < 16; i += 1) entry.currModel[i] = world[i] ?? 0;
					entry.reactiveValue = classifyMeshReactivityV1(obj.material, reactiveClamp);
				}
				active.push(entry);
			}
		};

		if (typeof root.traverse === 'function') {
			root.traverse(visit);
		} else {
			visit(root);
		}
		return active;
	}

	function clear() {
		states.clear();
	}

	return { update, clear, size: () => states.size };
}

/**
 * Apply Halton(2, 3) sub-pixel projection jitter to a Three.js perspective camera's
 * unjittered projection matrix. Call before rendering `colorCurrTex` ONLY — keep
 * `uCurrViewProj` and `uPrevViewProj` unjittered when rendering the motion/depth pass.
 */
export function applyTaauJitterToCameraV1(
	camera: CameraProjectionLike,
	unjitteredProjectionElements: ArrayLike<number>,
	frameIndex: number,
	renderWidth: number,
	renderHeight: number
): { jitterX: number; jitterY: number; ndcOffsetX: number; ndcOffsetY: number } {
	const { jitterX, jitterY } = haltonJitter2DV1(frameIndex);
	const ndcOffsetX = (2 * jitterX) / Math.max(1, renderWidth);
	const ndcOffsetY = (2 * jitterY) / Math.max(1, renderHeight);

	const e = camera.projectionMatrix.elements;
	for (let i = 0; i < 16; i += 1) e[i] = unjitteredProjectionElements[i] ?? 0;
	// Three.js column-major projection matrix: col 2, rows 0 & 1 are indices 8 & 9.
	e[8] = (unjitteredProjectionElements[8] ?? 0) + ndcOffsetX;
	e[9] = (unjitteredProjectionElements[9] ?? 0) + ndcOffsetY;

	return { jitterX, jitterY, ndcOffsetX, ndcOffsetY };
}
