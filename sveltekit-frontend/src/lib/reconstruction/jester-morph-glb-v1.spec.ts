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
import { type BarycentricEvidenceAnchorV1 } from './barycentric-evidence-anchor-v1.js';
import { evaluateAnimatedBarycentricAnchorV1 } from './animated-barycentric-anchor-v1.js';
import { createHash } from 'node:crypto';

const GLB_PATH = resolve(process.cwd(), 'static/parent-atlas/jester-morph-v1/jester-head.glb');

describe('jester-morph-glb-v1 (Blender 5.0.1 -> Three.js morph + barycentric anchor)', () => {
	it('loads jester-head.glb with all 5 facial shape keys and tracks animated mouth deformation', async () => {
		const bytes = readFileSync(GLB_PATH);
		expect(bytes.subarray(0, 4).toString('ascii')).toBe('glTF');
		expect(bytes.readUInt32LE(4)).toBe(2);
		const revSha = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

		const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
		const gltf = await new GLTFLoader().parseAsync(ab, '');

		let headMesh: THREE.Mesh | null = null;
		gltf.scene.traverse((obj) => {
			if (!headMesh && obj instanceof THREE.Mesh) headMesh = obj;
		});
		expect(headMesh).not.toBeNull();
		const mesh = headMesh!;
		expect(mesh.morphTargetDictionary).toBeTruthy();
		expect(Object.keys(mesh.morphTargetDictionary!).sort()).toEqual([
			'blinkLeft',
			'blinkRight',
			'browRaise',
			'mouthOpen',
			'smile'
		]);

		// Apply speak_a preset -> all 5 targets bound cleanly
		const applied = applyFacialMorphWeightsToMeshV1(mesh, EXPRESSION_PRESETS_V1.speak_a!);
		expect(applied).toEqual({ appliedCount: 5, missingTargets: [] });

		// Pick a vertex moved by `mouthOpen` and attach a barycentric anchor on a triangle containing it
		const basePos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
		const mouthIdx = mesh.morphTargetDictionary!.mouthOpen!;
		const morphAttr = mesh.geometry.morphAttributes.position![mouthIdx] as THREE.BufferAttribute;
		const indexAttr = mesh.geometry.getIndex()!;

		let targetTri = -1;
		for (let t = 0; t < indexAttr.count / 3; t++) {
			const i0 = indexAttr.getX(t * 3);
			if (Math.hypot(morphAttr.getX(i0), morphAttr.getY(i0), morphAttr.getZ(i0)) > 0.01) {
				targetTri = t;
				break;
			}
		}
		expect(targetTri).toBeGreaterThanOrEqual(0);
		const v0i = indexAttr.getX(targetTri * 3);
		const v1i = indexAttr.getX(targetTri * 3 + 1);
		const v2i = indexAttr.getX(targetTri * 3 + 2);
		const restPt = new THREE.Vector3().fromBufferAttribute(basePos, v0i);
		const anchor: BarycentricEvidenceAnchorV1 = {
			schema: 'atlas.barycentric-evidence-anchor.v1',
			anchorId: 'jester-mouth-demo-01',
			meshAssetId: 'jester-head',
			assetRevisionSha256: revSha,
			coordinateFrame: 'GLTF_Y_UP_METERS',
			unit: 'meters',
			triangleIndex: targetTri,
			vertexIndices: [v0i, v1i, v2i],
			barycentric: [1, 0, 0],
			localPosition: [restPt.x, restPt.y, restPt.z],
			canonicalAuthority: false
		};

		// Rest pose matches immutable evidence coordinate
		mesh.morphTargetInfluences![mouthIdx] = 0;
		const atRest = evaluateAnimatedBarycentricAnchorV1(mesh, anchor, revSha);
		// Open mouth -> visual position moves while immutableEvidenceLocalPosition stays fixed
		mesh.morphTargetInfluences![mouthIdx] = 1;
		const atOpen = evaluateAnimatedBarycentricAnchorV1(mesh, anchor, revSha);

		const disp = Math.hypot(
			atOpen.visualLocalPosition[0] - atRest.visualLocalPosition[0],
			atOpen.visualLocalPosition[1] - atRest.visualLocalPosition[1],
			atOpen.visualLocalPosition[2] - atRest.visualLocalPosition[2]
		);
		expect(disp).toBeGreaterThan(0.01);
		expect(atOpen.immutableEvidenceLocalPosition).toEqual(atRest.immutableEvidenceLocalPosition);
		expect(atOpen.deformationKind).toBe('morphed');

		mesh.geometry.dispose();
		(mesh.material as THREE.Material).dispose();
	});
});
