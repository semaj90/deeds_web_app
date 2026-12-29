import { describe, expect, it } from 'vitest';
import { BoxGeometry, BufferGeometry, CircleGeometry, ConeGeometry, CylinderGeometry, ExtrudeGeometry, PlaneGeometry, SphereGeometry, TorusGeometry } from 'three';
import { createIllustrativeRoomBlockoutV1, createScenePrimitiveMeshV1 } from './scene-primitive-three-v1.js';

describe('scene primitive Three.js adapter', () => {
	it('renders registry primitives and marks them illustrative', () => {
		const box = createScenePrimitiveMeshV1('box');
		const sphere = createScenePrimitiveMeshV1('sphere');
		const circle = createScenePrimitiveMeshV1('circle');
		const rectangle = createScenePrimitiveMeshV1('rectangle');
		const cylinder = createScenePrimitiveMeshV1('cylinder');
		const cone = createScenePrimitiveMeshV1('cone');
		const torus = createScenePrimitiveMeshV1('torus');
		expect(box.geometry).toBeInstanceOf(BoxGeometry);
		expect(sphere.geometry).toBeInstanceOf(SphereGeometry);
		expect(circle.geometry).toBeInstanceOf(CircleGeometry);
		expect(rectangle.geometry).toBeInstanceOf(PlaneGeometry);
		expect(cylinder.geometry).toBeInstanceOf(CylinderGeometry);
		expect(cone.geometry).toBeInstanceOf(ConeGeometry);
		expect(torus.geometry).toBeInstanceOf(TorusGeometry);
		expect(box.userData).toMatchObject({ illustrative: true, calibrated: false });
	});

	it('creates a schematic room from the same registry primitives', () => {
		const room = createIllustrativeRoomBlockoutV1();
		expect(room.children).toHaveLength(4);
		expect(room.userData).toMatchObject({ illustrative: true, calibrated: false, sourceDerived: false });
	});

	it('validates polygon recipes before producing an extruded mesh', () => {
		const hexagon = createScenePrimitiveMeshV1('hexagon');
		expect(hexagon.geometry).toBeInstanceOf(ExtrudeGeometry);
		expect(hexagon.userData.primitiveKind).toBe('hexagon');
	});

	it('wires PSW-17 wedge and PSW-18 stairs to procedural-world-primitives-v1 with exact dimensions', () => {
		const wedge = createScenePrimitiveMeshV1('wedge', { detail: 'retro' });
		expect(wedge.geometry).toBeInstanceOf(BufferGeometry);
		const wb = wedge.geometry.boundingBox!;
		expect(wb.max.x - wb.min.x).toBeCloseTo(1.0, 4);
		expect(wb.max.y - wb.min.y).toBeCloseTo(0.6, 4);
		expect(wb.max.z - wb.min.z).toBeCloseTo(1.0, 4);
		expect(wb.min.y).toBeCloseTo(0, 4);
		expect(wedge.geometry.index!.count / 3).toBe(8);

		const stairs = createScenePrimitiveMeshV1('stairs', { detail: 'balanced' });
		expect(stairs.geometry).toBeInstanceOf(BufferGeometry);
		const sb = stairs.geometry.boundingBox!;
		expect(sb.max.x - sb.min.x).toBeCloseTo(1.0, 4);
		expect(sb.max.y - sb.min.y).toBeCloseTo(2.0, 4);
		expect(sb.max.z - sb.min.z).toBeCloseTo(3.0, 4);
		expect(sb.min.y).toBeCloseTo(0, 4);
		// 8 steps × 2 quads (tread + riser) × 2 triangles = 32 triangles
		expect(stairs.geometry.index!.count / 3).toBe(32);
	});
});
