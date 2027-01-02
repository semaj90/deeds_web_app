// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import {
	EXPRESSION_PRESETS_V1,
	applyFacialMorphWeightsToMeshV1
} from './facial-morph-driver-v1.js';
import {
	evaluateMorphDeltaTextureAtVertexV1,
	packMorphTargetsToDataArrayTextureV1
} from './morph-delta-texture-packer-v1.js';

const GLB_PATH = resolve(process.cwd(), 'static/parent-atlas/jester-morph-v1/jester-head.glb');

describe('morph-delta-texture-packer-v1 (RGBA16F DataArrayTexture)', () => {
	it('packs Blender 5.0.1 jester-head.glb into 2*T RGBA16F layers and matches Three.js getVertexPosition', async () => {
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
		try {
			expect(packed.format).toBe('RGBA16F');
			expect(packed.compression).toBe('UNCOMPRESSED_FLOAT16');
			expect(packed.canonicalAuthority).toBe(false);
			expect(packed.provenance).toBe('DEMONSTRATIVE_ONLY');
			expect(packed.targetCount).toBe(5);
			expect(packed.layerCount).toBe(10); // 2 * 5 (Δpos + Δnormal)
			expect(packed.texture).toBeInstanceOf(THREE.DataArrayTexture);
			expect(packed.texture.type).toBe(THREE.HalfFloatType);
			expect(packed.texture.format).toBe(THREE.RGBAFormat);
			expect(packed.byteLength).toBeLessThan(packed.rawFp32EquivalentBytes);

			const basePos = mesh.geometry.getAttribute('position');
			const ref = new THREE.Vector3();
			const decoded = new THREE.Vector3();

			for (const presetName of ['speak_a', 'smile'] as const) {
				applyFacialMorphWeightsToMeshV1(mesh, EXPRESSION_PRESETS_V1[presetName]!);
				const weights = mesh.morphTargetInfluences!;
				let maxErr = 0;
				for (let v = 0; v < packed.vertexCount; v++) {
					mesh.getVertexPosition(v, ref);
					evaluateMorphDeltaTextureAtVertexV1(packed, basePos, v, weights, decoded);
					const err = ref.distanceTo(decoded);
					if (err > maxErr) maxErr = err;
				}
				expect(maxErr).toBeLessThan(1e-3);
			}
		} finally {
			packed.dispose();
			mesh.geometry.dispose();
			(mesh.material as THREE.Material).dispose();
		}
	});
});
