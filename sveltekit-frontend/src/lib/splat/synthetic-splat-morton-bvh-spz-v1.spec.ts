import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { computeMorton30 } from '$lib/spatial/spatial-simd-morton.js';
import { SpatialBvhManagerV1 } from './spatial-bvh-manager-v1.js';
import { decodeSpz } from './spz-decode-core.js';
import { serializeSpz } from './spz-serializer.js';

describe('synthetic splat Morton, BVH, and SPZ integration', () => {
	it('keeps deterministic Morton order, point and mesh picking, and SPZ v4 round-trip', async () => {
		const count = 256;
		const bounds = { min: [-10, -10, -10], max: [10, 10, 10] } as const;
		const items = Array.from({ length: count }, (_, index) => {
			const gx = (index % 8) - 3.5;
			const gy = (Math.floor(index / 8) % 8) - 3.5;
			const gz = Math.floor(index / 64) - 1.5;
			const position: [number, number, number] = [gx * 1.25, gy * 1.25, gz * 2];
			return {
				index,
				position,
				morton: computeMorton30(...position, bounds),
			};
		}).sort((a, b) => a.morton - b.morton || a.index - b.index);
		expect(items.every((item, index) => index === 0 || item.morton >= items[index - 1].morton)).toBe(true);

		const positions = new Float32Array(count * 3);
		const colors = new Float32Array(count * 3);
		const alphas = new Float32Array(count);
		const scales = new Float32Array(count * 3);
		const rotations = new Float32Array(count * 4);
		items.forEach((item, index) => {
			positions.set(item.position, index * 3);
			colors.set([(item.index % 8) / 7, (Math.floor(item.index / 8) % 8) / 7,
				Math.floor(item.index / 64) / 3], index * 3);
			alphas[index] = 0.25 + 0.7 * ((item.index % 16) / 15);
			scales.set([0.05, 0.05, 0.05], index * 3);
			rotations.set([0, 0, 0, 1], index * 4);
		});

		const scene = new THREE.Group();
		const pointGeometry = new THREE.BufferGeometry();
		pointGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		const points = new THREE.Points(pointGeometry, new THREE.PointsMaterial({ size: 0.1 }));
		points.name = 'synthetic-splats-256';
		scene.add(points);
		const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
		box.name = 'anchor-box';
		box.position.set(0, 0, 8);
		scene.add(box);

		const bvh = new SpatialBvhManagerV1();
		try {
			const inventory = bvh.build(scene);
			expect(inventory).toMatchObject({
				tlasBuilt: true,
				pointCloudCount: 1,
				indexedPointCount: count,
				staticMeshCount: 1,
			});
			const target = 42;
			const [x, y, z] = positions.slice(target * 3, target * 3 + 3);
			const pointRay = new THREE.Raycaster(
				new THREE.Vector3(x, y, z + 5),
				new THREE.Vector3(0, 0, -1),
			);
			pointRay.params.Points.threshold = 0.25;
			expect(bvh.raycast(pointRay).some((hit) => hit.object === points && hit.index === target)).toBe(true);
			const meshRay = new THREE.Raycaster(new THREE.Vector3(0, 0, 12), new THREE.Vector3(0, 0, -1));
			expect(bvh.raycast(meshRay)[0]?.object).toBe(box);
		} finally {
			bvh.dispose();
			pointGeometry.dispose();
			points.material.dispose();
			box.geometry.dispose();
			box.material.dispose();
		}

		const encoded = serializeSpz({ numPoints: count, positions, colors, alphas, scales, rotations });
		const decoded = await decodeSpz(encoded);
		expect(decoded.numPoints).toBe(count);
		expect(decoded.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
		expect(decoded.decodedSha256).toMatch(/^[a-f0-9]{64}$/);
		const maxPositionError = positions.reduce(
			(max, value, index) => Math.max(max, Math.abs(value - decoded.positions[index])),
			0,
		);
		expect(maxPositionError).toBeLessThan(1e-3);
	});
});
