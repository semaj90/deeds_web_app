import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	CANONICAL_COORDINATE_FRAME_V1,
	createBarycentricEvidenceAnchorV1,
	resolveBarycentricEvidenceAnchorV1
} from './barycentric-evidence-anchor-v1.js';

const REV_A = 'sha256:' + 'a'.repeat(64);
const REV_B = 'sha256:' + 'b'.repeat(64);

describe('barycentric-evidence-anchor-v1', () => {
	it('captures exact barycentric coords from a raycast hit and reconstructs after transform', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
		mesh.position.set(3, 1, -2);
		mesh.updateMatrixWorld(true);

		const ray = new THREE.Raycaster(new THREE.Vector3(3.2, 1.3, 5), new THREE.Vector3(0, 0, -1));
		const hits = ray.intersectObject(mesh, false);
		expect(hits.length).toBeGreaterThan(0);

		const anchor = createBarycentricEvidenceAnchorV1({
			anchorId: 'anc-1',
			meshAssetId: 'box-01',
			assetRevisionSha256: REV_A,
			hit: hits[0]!
		});

		expect(anchor.coordinateFrame).toBe(CANONICAL_COORDINATE_FRAME_V1);
		expect(anchor.unit).toBe('meters');
		expect(anchor.canonicalAuthority).toBe(false);
		const [u, v, w] = anchor.barycentric;
		expect(u + v + w).toBeCloseTo(1.0, 6);
		expect(u >= 0 && v >= 0 && w >= 0).toBe(true);

		const resolved = resolveBarycentricEvidenceAnchorV1(mesh, anchor, REV_A);
		expect(resolved.worldPoint.distanceTo(hits[0]!.point)).toBeLessThan(1e-5);

		// Moves rigidly with the mesh after translation
		mesh.position.set(10, 0, 0);
		const moved = resolveBarycentricEvidenceAnchorV1(mesh, anchor, REV_A);
		expect(moved.worldPoint.x).toBeCloseTo(hits[0]!.point.x + 7, 5);

		mesh.geometry.dispose();
		(mesh.material as THREE.Material).dispose();
	});

	it('fails closed on asset revision or coordinate-frame mismatch', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
		const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
		const hit = ray.intersectObject(mesh, false)[0]!;

		expect(() =>
			createBarycentricEvidenceAnchorV1({
				anchorId: 'anc-bad-frame',
				meshAssetId: 'box-02',
				assetRevisionSha256: REV_A,
				coordinateFrame: 'Z_UP_CM',
				hit
			})
		).toThrow(/COORDINATE_FRAME_MISMATCH/);

		const anchor = createBarycentricEvidenceAnchorV1({
			anchorId: 'anc-ok',
			meshAssetId: 'box-02',
			assetRevisionSha256: REV_A,
			hit
		});

		expect(() => resolveBarycentricEvidenceAnchorV1(mesh, anchor, REV_B)).toThrow(
			/ASSET_REVISION_MISMATCH/
		);
		expect(() => resolveBarycentricEvidenceAnchorV1(mesh, anchor, REV_A, 'Z_UP_CM')).toThrow(
			/COORDINATE_FRAME_MISMATCH/
		);

		mesh.geometry.dispose();
		(mesh.material as THREE.Material).dispose();
	});
});
