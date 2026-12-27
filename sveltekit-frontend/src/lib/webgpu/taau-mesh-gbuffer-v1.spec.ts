import { describe, expect, it } from 'vitest';
import {
	TAAU_DEFAULT_REACTIVE_OPAQUE,
	TAAU_DEFAULT_REACTIVE_TRANSPARENT,
	TAAU_GBUFFER_FRAGMENT_GLSL_V1,
	TAAU_GBUFFER_VERTEX_GLSL_V1,
	applyTaauJitterToCameraV1,
	classifyMeshReactivityV1,
	createTaauMeshTrackerV1,
	type MeshLike,
} from './taau-mesh-gbuffer-v1.js';

const identity = () =>
	new Float32Array([
		1, 0, 0, 0,
		0, 1, 0, 0,
		0, 0, 1, 0,
		0, 0, 0, 1,
	]);

describe('taau-mesh-gbuffer-v1 (OBJ/FBX/GLB motion/depth/reactive)', () => {
	it('tracks identical prevModel and currModel on static meshes (zero velocity)', () => {
		const tracker = createTaauMeshTrackerV1();
		const mat = identity();
		const mesh: MeshLike = {
			uuid: 'mesh-1',
			isMesh: true,
			name: 'courtroom_desk.glb',
			matrixWorld: { elements: mat },
			material: { transparent: false, opacity: 1, name: 'OakWood' },
		};

		const [first] = tracker.update(mesh);
		expect(first.reactiveValue).toBe(TAAU_DEFAULT_REACTIVE_OPAQUE);
		expect(Array.from(first.prevModel)).toEqual(Array.from(first.currModel));

		// Second frame with no movement
		const [second] = tracker.update(mesh);
		expect(Array.from(second.prevModel)).toEqual(Array.from(second.currModel));
	});

	it('preserves previous model matrix when a mesh translates between frames', () => {
		const tracker = createTaauMeshTrackerV1();
		const mat = identity();
		const mesh: MeshLike = {
			uuid: 'mesh-2',
			isMesh: true,
			name: 'jester_companion.fbx',
			matrixWorld: { elements: mat },
			material: { name: 'Standard' },
		};

		tracker.update(mesh);
		mat[12] = 3.5; // translate X
		const [next] = tracker.update(mesh);
		expect(next.prevModel[12]).toBe(0);
		expect(next.currModel[12]).toBe(3.5);
	});

	it('classifies glass/transparent/particle materials with clamped reactive weight 0.9', () => {
		expect(classifyMeshReactivityV1({ transparent: true })).toBe(TAAU_DEFAULT_REACTIVE_TRANSPARENT);
		expect(classifyMeshReactivityV1({ name: 'WindowGlass_01' })).toBe(0.9);
		expect(classifyMeshReactivityV1({ opacity: 0.5 })).toBe(0.9);
		expect(classifyMeshReactivityV1({ alphaTest: 0.5 })).toBe(0.9);
		expect(classifyMeshReactivityV1({ name: 'BrickWall' })).toBe(0.0);
		expect(classifyMeshReactivityV1({ transparent: true }, 0.75)).toBe(0.75);
	});

	it('applies Halton(2, 3) NDC jitter to projection matrix cols (8, 9) without mutating baseline', () => {
		const base = identity();
		const camera = { projectionMatrix: { elements: identity() } };
		const res = applyTaauJitterToCameraV1(camera, base, 0, 640, 360);
		expect(Math.abs(res.ndcOffsetX)).toBeLessThanOrEqual(1 / 640 + 1e-9);
		expect(Math.abs(res.ndcOffsetY)).toBeLessThanOrEqual(1 / 360 + 1e-9);
		expect(camera.projectionMatrix.elements[8]).toBeCloseTo(res.ndcOffsetX, 7);
		expect(camera.projectionMatrix.elements[9]).toBeCloseTo(res.ndcOffsetY, 7);
		expect(base[8]).toBe(0);
	});

	it('exports GLSL vertex & fragment shaders with unjittered motion and reversed-Z outputs', () => {
		expect(TAAU_GBUFFER_VERTEX_GLSL_V1).toContain('uCurrViewProj');
		expect(TAAU_GBUFFER_VERTEX_GLSL_V1).toContain('uPrevViewProj');
		expect(TAAU_GBUFFER_FRAGMENT_GLSL_V1).toContain('vec2 motion = prevUV - currUV;');
		expect(TAAU_GBUFFER_FRAGMENT_GLSL_V1).toContain('float reversedZ');
		expect(TAAU_GBUFFER_FRAGMENT_GLSL_V1).toContain('gl_FragData[2]');
	});
});
