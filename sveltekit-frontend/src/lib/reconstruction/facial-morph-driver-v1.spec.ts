import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	EXPRESSION_PRESETS_V1,
	applyFacialMorphWeightsToMeshV1,
	createFourSphereFaceRigV1
} from './facial-morph-driver-v1.js';

describe('facial-morph-driver-v1', () => {
	it('builds a 4-sphere primitive face rig and drives blink/mouth/smile/brow expressions deterministically', () => {
		const rig = createFourSphereFaceRigV1();
		try {
			expect(rig.root.children).toHaveLength(4);
			const baseEyeY = rig.leftEye.position.y;

			rig.applyExpression(EXPRESSION_PRESETS_V1.blink!);
			expect(rig.leftEye.scale.y).toBeCloseTo(0.08, 3);
			expect(rig.rightEye.scale.y).toBeCloseTo(0.08, 3);

			rig.applyExpression(EXPRESSION_PRESETS_V1.speak_a!);
			expect(rig.leftEye.scale.y).toBeCloseTo(1, 3);
			expect(rig.mouth.scale.y).toBeGreaterThan(0.9);

			rig.applyExpression(EXPRESSION_PRESETS_V1.alert!);
			expect(rig.leftEye.position.y).toBeGreaterThan(baseEyeY);

			expect(() => rig.applyExpression({ mouthOpen: 1.5 })).toThrow();
		} finally {
			rig.dispose();
		}
	});

	it('applies bounded facial morph weights to a THREE.Mesh dictionary and reports missing targets cleanly', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
		mesh.morphTargetDictionary = { blinkLeft: 0, mouth_open: 1 };
		mesh.morphTargetInfluences = [0, 0];

		const res = applyFacialMorphWeightsToMeshV1(
			mesh,
			{ blinkLeft: 0.8, mouthOpen: 0.6 },
			{ mouthOpen: 'mouth_open' }
		);
		expect(res.appliedCount).toBe(2);
		expect(mesh.morphTargetInfluences).toEqual([0.8, 0.6]);
		expect(res.missingTargets).toEqual(['blinkRight', 'smile', 'browRaise']);

		mesh.geometry.dispose();
		(mesh.material as THREE.Material).dispose();
	});
});
