// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { SpatialBvhManagerV1 } from '../splat/spatial-bvh-manager-v1.js';
import { atlasFacialMaterialSchemaV1 } from './facial-material-contract-v1.js';
import { EXPRESSION_PRESETS_V1, applyFacialMorphWeightsToMeshV1 } from './facial-morph-driver-v1.js';

const GLB_PATH = resolve(process.cwd(), 'static/parent-atlas/jester-morph-v1/jester-head.glb');

describe('jester-morph-bvh-parity-v1 (pose-aware BLAS/TLAS vs brute-force oracle)', () => {
	it('classifies morphed GLB mesh, bumps poseRevision on refit, and matches brute-force raycast', async () => {
		const bytes = readFileSync(GLB_PATH);
		const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
		const gltf = await new GLTFLoader().parseAsync(ab, '');
		let headMesh: THREE.Mesh | null = null;
		gltf.scene.traverse((o) => {
			if (!headMesh && o instanceof THREE.Mesh) headMesh = o;
		});
		expect(headMesh).not.toBeNull();
		const mesh = headMesh!;

		// Validate demonstrative material contract separation
		const matSpec = atlasFacialMaterialSchemaV1.parse({
			schema: 'atlas.facial-material.v1',
			assetId: 'jester-head',
			topologyRevision: 'blender-5.0.1-v1',
			representationRevision: 'glb-morph5-v1',
			baseColor: [0.85, 0.72, 0.62],
			roughness: 0.65,
			metallic: 0,
			lipMaskTextureId: 'lip-mask-demo-v1',
			deformationOwner: 'CPU_MORPH',
			provenance: 'DEMONSTRATIVE_ONLY',
			canonicalAuthority: false
		});
		expect(matSpec.deformationOwner).toBe('CPU_MORPH');

		const manager = new SpatialBvhManagerV1();
		try {
			const inv = manager.build(gltf.scene);
			expect(inv.tlasBuilt).toBe(true);
			expect(inv.morphedMeshCount).toBe(1);
			expect(inv.staticMeshCount).toBe(0);
			expect(inv.poseRevision).toBe(1);

			// Cast frontal ray in rest pose
			const raycaster = new THREE.Raycaster(
				new THREE.Vector3(0, 0, 1.0),
				new THREE.Vector3(0, 0, -1)
			);
			const bvhRest = manager.raycast(raycaster);
			const bruteRest = raycaster.intersectObject(mesh, false);
			expect(bvhRest.length).toBeGreaterThan(0);
			expect(bruteRest.length).toBeGreaterThan(0);
			expect(bvhRest[0]!.distance).toBeCloseTo(bruteRest[0]!.distance, 5);

			// Deform mouthOpen and refit -> poseRevision increments and BVH matches brute-force
			applyFacialMorphWeightsToMeshV1(mesh, EXPRESSION_PRESETS_V1.speak_a!);
			manager.refit();
			expect(manager.poseRevision).toBe(2);

			const bvhPosed = manager.raycast(raycaster);
			const brutePosed = raycaster.intersectObject(mesh, false);
			expect(bvhPosed.length).toBe(brutePosed.length);
			expect(bvhPosed[0]!.distance).toBeCloseTo(brutePosed[0]!.distance, 5);
		} finally {
			manager.dispose();
			mesh.geometry.dispose();
			(mesh.material as THREE.Material).dispose();
		}
	});
});
