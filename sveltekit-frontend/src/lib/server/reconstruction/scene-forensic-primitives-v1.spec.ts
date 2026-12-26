// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { compileCrimeScene } from './scene-compiler.js';
import { VIEW_PYRAMID_VERTICES, type InstanceBuffer } from './scene-forensic-primitives-v1.js';

const plan = {
	scene_id: 'scene-1',
	title: 'Fixture',
	city: 'Testville',
	duration_s: 10,
	events: [
		{
			id: 'e1',
			time_s: 0,
			duration_s: 2,
			who: [{ actor_id: 'a1', role: 'witness', label: 'Actor 1' }],
			what: 'walks',
			how: 'slowly',
			action: 'walk',
			path: [
				{ t: 0, x: 0, y: 0, z: 0 },
				{ t: 1, x: 1, y: 0, z: 0 },
			],
			evidence_ids: ['ev-event'],
			confidence: 'low',
			annotations: [
				{ t: 0, kind: 'note', text: 'placed, cited', evidence_id: 'ev-1', position: [1, 2, 3] },
				{ t: 0, kind: 'note', text: 'no position' },
				{ t: 1, kind: 'note', text: 'placed, uncited', position: [4, 5, 6] },
			],
		},
	],
};

const cone = {
	id: 'c1',
	apex: [1, 1, 1] as [number, number, number],
	direction: [0, 3, 0] as [number, number, number],
	halfAngleDeg: 45,
	length_m: 2,
	evidence_ids: ['ev-2'],
};
const view = {
	id: 'v1',
	position: [0, 0, 2] as [number, number, number],
	direction: [0, 1, 0] as [number, number, number],
	up: [0, 0, 1] as [number, number, number],
	horizontalFovDeg: 90,
	verticalFovDeg: 90,
	far_m: 5,
	evidence_ids: ['ev-3'],
};

const matrix = (buffer: InstanceBuffer, i = 0) => new THREE.Matrix4().fromArray(buffer.matrices, i * 16);
const apply = (m: THREE.Matrix4, p: readonly [number, number, number]) =>
	new THREE.Vector3(...p).applyMatrix4(m).toArray().map((n) => Math.round(n * 1000) / 1000 + 0);

describe('forensic primitives (SCENE-NEED-03)', () => {
	it('places a marker per positioned annotation and cites only the annotation', () => {
		const { markers, unplacedAnnotationCount } = compileCrimeScene(plan).forensicPrimitives;
		expect(markers.ids).toEqual(['e1:0', 'e1:2']);
		expect(markers.evidenceIds).toEqual([['ev-1'], []]);
		expect(apply(matrix(markers, 1), [0, 0, 0])).toEqual([4, 5, 6]);
		expect(unplacedAnnotationCount).toBe(1);
	});

	it('creates no cone or camera view from actor paths', () => {
		const { trajectoryCones, cameraViews } = compileCrimeScene(plan).forensicPrimitives;
		expect(trajectoryCones.count).toBe(0);
		expect(cameraViews.count).toBe(0);
	});

	it('puts the cone tip on the apex and the base along the direction', () => {
		const m = matrix(compileCrimeScene(plan, { trajectoryCones: [cone] }).forensicPrimitives.trajectoryCones);
		expect(apply(m, [0, 0.5, 0])).toEqual([1, 1, 1]);
		expect(apply(m, [0, -0.5, 0])).toEqual([1, 3, 1]);
		const rim = new THREE.Vector3(...apply(m, [1, -0.5, 0])).distanceTo(new THREE.Vector3(1, 3, 1));
		expect(rim).toBeCloseTo(2, 3); // length * tan(45 degrees)
		expect(m.determinant()).toBeGreaterThan(0);
	});

	it('spans the camera field of view at the far distance without mirroring', () => {
		const m = matrix(compileCrimeScene(plan, { cameraViews: [view] }).forensicPrimitives.cameraViews);
		const points = VIEW_PYRAMID_VERTICES.map((v) => apply(m, v));
		expect(points[0]).toEqual([0, 0, 2]);
		expect(points.slice(1).map((p) => p[1])).toEqual([5, 5, 5, 5]);
		expect(points.slice(1).map((p) => `${p[0]},${p[2]}`).sort()).toEqual(['-5,-3', '-5,7', '5,-3', '5,7']);
		expect(m.determinant()).toBeGreaterThan(0);
	});

	it.each([
		['uncited cone', { trajectoryCones: [{ ...cone, evidence_ids: [] }] }],
		['zero direction', { trajectoryCones: [{ ...cone, direction: [0, 0, 0] as [number, number, number] }] }],
		['duplicate cone id', { trajectoryCones: [cone, cone] }],
		['up parallel to view', { cameraViews: [{ ...view, up: [0, 2, 0] as [number, number, number] }] }],
		['flat field of view', { cameraViews: [{ ...view, horizontalFovDeg: 180 }] }],
	])('rejects %s', (_name, input) => {
		expect(() => compileCrimeScene(plan, input)).toThrow();
	});

	it('leaves the plan hash and Blender script unchanged', () => {
		const bare = compileCrimeScene(plan);
		const extra = compileCrimeScene(plan, { trajectoryCones: [cone] });
		expect(extra.planHash).toBe(bare.planHash);
		expect(extra.blenderScript).toBe(bare.blenderScript);
		expect(extra.forensicInputHash).not.toBe(bare.forensicInputHash);
	});
});
