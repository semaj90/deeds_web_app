import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	ANIMATED_BARYCENTRIC_EVAL_REVISION_V1,
	evaluateAnimatedBarycentricAnchorV1
} from './animated-barycentric-anchor-v1.js';
import type { BarycentricEvidenceAnchorV1 } from './barycentric-evidence-anchor-v1.js';

const REV_1 = `sha256:${'a'.repeat(64)}`;
const REV_2 = `sha256:${'b'.repeat(64)}`;

function makeMorphableTriangleMesh(): THREE.Mesh {
	const geom = new THREE.BufferGeometry();
	const basePos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const morphLift = new Float32Array([0, 0, 2, 1, 0, 2, 0, 1, 2]);
	geom.setAttribute('position', new THREE.BufferAttribute(basePos, 3));
	geom.setIndex([0, 1, 2]);
	geom.morphAttributes.position = [new THREE.BufferAttribute(morphLift, 3)];
	const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
	mesh.morphTargetInfluences = [0];
	return mesh;
}

const anchorFixture: BarycentricEvidenceAnchorV1 = {
	schema: 'atlas.barycentric-evidence-anchor.v1',
	anchorId: 'anchor-01',
	meshAssetId: 'mesh-01',
	assetRevisionSha256: REV_1,
	coordinateFrame: 'GLTF_Y_UP_METERS',
	unit: 'meters',
	triangleIndex: 0,
	vertexIndices: [0, 1, 2],
	barycentric: [0.5, 0.25, 0.25],
	localPosition: [0.25, 0.25, 0],
	canonicalAuthority: false
};

describe('animated-barycentric-anchor-v1', () => {
	it('tracks morph-target and rigid-transform motion while keeping immutable evidence local coordinates unchanged', () => {
		const mesh = makeMorphableTriangleMesh();
		mesh.position.set(10, 0, 0);
		mesh.morphTargetInfluences![0] = 0.5; // Z shifts from 0 to +1.0

		const res = evaluateAnimatedBarycentricAnchorV1(mesh, anchorFixture, REV_1);
		expect(res.revision).toBe(ANIMATED_BARYCENTRIC_EVAL_REVISION_V1);
		expect(res.deformationKind).toBe('morphed');
		expect(res.canonicalAuthority).toBe(false);

		expect(res.visualLocalPosition[0]).toBeCloseTo(0.25, 5);
		expect(res.visualLocalPosition[1]).toBeCloseTo(0.25, 5);
		expect(res.visualLocalPosition[2]).toBeCloseTo(1.0, 5);
		expect(res.visualWorldPosition[0]).toBeCloseTo(10.25, 5);
		expect(res.visualWorldPosition[2]).toBeCloseTo(1.0, 5);

		// Recorded evidence coordinate stays immutable at z=0
		expect(res.immutableEvidenceLocalPosition).toEqual([0.25, 0.25, 0]);

		mesh.geometry.dispose();
		(mesh.material as THREE.Material).dispose();
	});

	it('fails closed on topology revision drift or remapped vertex indices (e.g. retopo/re-export)', () => {
		const mesh = makeMorphableTriangleMesh();
		expect(() => evaluateAnimatedBarycentricAnchorV1(mesh, anchorFixture, REV_2)).toThrow(
			'ANCHOR_TOPOLOGY_REVISION_MISMATCH'
		);

		mesh.geometry.setIndex([2, 1, 0]);
		expect(() => evaluateAnimatedBarycentricAnchorV1(mesh, anchorFixture, REV_1)).toThrow(
			'ANCHOR_VERTEX_INDEX_MISMATCH'
		);

		mesh.geometry.dispose();
		(mesh.material as THREE.Material).dispose();
	});
});
