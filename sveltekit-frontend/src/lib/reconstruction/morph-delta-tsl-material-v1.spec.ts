// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { packMorphTargetsToDataArrayTextureV1 } from './morph-delta-texture-packer-v1.js';
import { createMorphDeltaTslMaterialV1 } from './morph-delta-tsl-material-v1.js';

const GLB_PATH = resolve(process.cwd(), 'static/parent-atlas/jester-morph-v1/jester-head.glb');

describe('morph-delta-tsl-material-v1 (WebGPU TSL custom DataArrayTexture)', () => {
	it('builds a MeshStandardNodeMaterial with custom positionNode/normalNode and live uniformArray updates', async () => {
		const bytes = readFileSync(GLB_PATH);
		const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
		const gltf = await new GLTFLoader().parseAsync(ab, '');
		let headMesh: THREE.Mesh | null = null;
		gltf.scene.traverse((o) => {
			if (!headMesh && o instanceof THREE.Mesh) headMesh = o;
		});
		expect(headMesh).not.toBeNull();
		const mesh = headMesh!;

		const packed = packMorphTargetsToDataArrayTextureV1(
			mesh.geometry,
			mesh.morphTargetDictionary
		);
		const handle = createMorphDeltaTslMaterialV1(packed, {
			applyNormals: true,
			initialWeights: [0, 0, 0, 0, 0]
		});
		try {
			expect(handle.material.isMeshStandardNodeMaterial).toBe(true);
			expect(handle.material.positionNode).toBeTruthy();
			expect(handle.material.normalNode).toBeTruthy();
			expect(handle.targetCount).toBe(5);
			expect(handle.canonicalAuthority).toBe(false);
			expect(handle.provenance).toBe('DEMONSTRATIVE_ONLY');

			handle.setWeights([0, 0, 0.75, 0.1, 0.1]);
			expect(handle.weights[2]).toBeCloseTo(0.75, 6);
			expect(() => handle.setWeights([0, 0, 1.5, 0, 0])).toThrow(/OUT_OF_RANGE/);
		} finally {
			handle.dispose();
			packed.dispose();
			mesh.geometry.dispose();
			(mesh.material as THREE.Material).dispose();
		}
	});
});
