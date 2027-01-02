/**
 * Facial morph-target / blend-shape driver & 4-sphere primitive face rig (v1).
 *
 * Implements `v' = v0 + sum_j a_j * dv_j` with bounded weights in [0, 1] for both:
 * 1) Expressive 4-sphere primitive faces (head + left eye + right eye + mouth)
 * 2) Standard `THREE.Mesh` morph targets (`morphTargetDictionary` / `morphTargetInfluences`)
 */
import * as THREE from 'three';
import { z } from 'zod';

export const FACIAL_MORPH_DRIVER_REVISION_V1 = 'atlas.facial-morph-driver.v1' as const;

export const facialExpressionWeightsSchemaV1 = z
	.object({
		blinkLeft: z.number().finite().min(0).max(1).default(0),
		blinkRight: z.number().finite().min(0).max(1).default(0),
		mouthOpen: z.number().finite().min(0).max(1).default(0),
		smile: z.number().finite().min(0).max(1).default(0),
		browRaise: z.number().finite().min(0).max(1).default(0)
	})
	.strict();

export type FacialExpressionWeightsV1 = z.infer<typeof facialExpressionWeightsSchemaV1>;

export const EXPRESSION_PRESETS_V1: Readonly<Record<string, FacialExpressionWeightsV1>> = {
	neutral: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0, smile: 0, browRaise: 0 },
	blink: { blinkLeft: 1, blinkRight: 1, mouthOpen: 0, smile: 0, browRaise: 0 },
	speak_a: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0.75, smile: 0.1, browRaise: 0.1 },
	speak_o: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0.5, smile: 0, browRaise: 0.15 },
	smile: { blinkLeft: 0.15, blinkRight: 0.15, mouthOpen: 0.1, smile: 1, browRaise: 0.2 },
	alert: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0.25, smile: 0, browRaise: 1 }
};

/** Apply validated facial blend-shape weights onto a THREE.Mesh's morphTargetInfluences. */
export function applyFacialMorphWeightsToMeshV1(
	mesh: THREE.Mesh,
	rawWeights: Partial<FacialExpressionWeightsV1>,
	mapping: Partial<Record<keyof FacialExpressionWeightsV1, string>> = {}
): { appliedCount: number; missingTargets: string[] } {
	const weights = facialExpressionWeightsSchemaV1.parse(rawWeights);
	const dict = mesh.morphTargetDictionary;
	const influences = mesh.morphTargetInfluences;
	if (!dict || !influences) {
		return { appliedCount: 0, missingTargets: Object.keys(weights) };
	}

	let appliedCount = 0;
	const missingTargets: string[] = [];
	for (const key of Object.keys(weights) as Array<keyof FacialExpressionWeightsV1>) {
		const targetName = mapping[key] ?? key;
		const idx = dict[targetName];
		if (idx === undefined || idx < 0 || idx >= influences.length) {
			missingTargets.push(targetName);
			continue;
		}
		influences[idx] = weights[key];
		appliedCount += 1;
	}
	return { appliedCount, missingTargets };
}

export interface FourSphereFaceRigV1 {
	readonly root: THREE.Group;
	readonly head: THREE.Mesh;
	readonly leftEye: THREE.Mesh;
	readonly rightEye: THREE.Mesh;
	readonly mouth: THREE.Mesh;
	applyExpression(rawWeights: Partial<FacialExpressionWeightsV1>): FacialExpressionWeightsV1;
	dispose(): void;
}

/**
 * Construct a minimal 4-sphere procedural primitive face rig (head + 2 eyes + mouth)
 * with real-time blink, mouth-open viseme, smile, and brow-raise expression control.
 */
export function createFourSphereFaceRigV1(options: {
	skinColor?: number;
	eyeColor?: number;
	mouthColor?: number;
	headRadius?: number;
} = {}): FourSphereFaceRigV1 {
	const r = options.headRadius ?? 0.16;
	const root = new THREE.Group();
	root.name = 'atlas_four_sphere_face';
	root.userData.atlasFacialRigRevision = FACIAL_MORPH_DRIVER_REVISION_V1;

	const headGeo = new THREE.SphereGeometry(r, 16, 12);
	const eyeGeo = new THREE.SphereGeometry(r * 0.14, 10, 8);
	const mouthGeo = new THREE.SphereGeometry(r * 0.22, 10, 8);

	const headMat = new THREE.MeshStandardMaterial({ color: options.skinColor ?? 0xd8b499, roughness: 0.75 });
	const eyeMat = new THREE.MeshStandardMaterial({ color: options.eyeColor ?? 0x111827, roughness: 0.2 });
	const mouthMat = new THREE.MeshStandardMaterial({ color: options.mouthColor ?? 0x7f1d1d, roughness: 0.55 });

	const head = new THREE.Mesh(headGeo, headMat);
	head.name = 'face_head';
	const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
	leftEye.name = 'face_eye_left';
	const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
	rightEye.name = 'face_eye_right';
	const mouth = new THREE.Mesh(mouthGeo, mouthMat);
	mouth.name = 'face_mouth';

	const eyeYBase = r * 0.22;
	const eyeX = r * 0.34;
	const eyeZ = r * 0.88;
	const mouthYBase = -r * 0.32;
	const mouthZ = r * 0.86;

	leftEye.position.set(-eyeX, eyeYBase, eyeZ);
	rightEye.position.set(eyeX, eyeYBase, eyeZ);
	mouth.position.set(0, mouthYBase, mouthZ);
	root.add(head, leftEye, rightEye, mouth);

	const applyExpression = (rawWeights: Partial<FacialExpressionWeightsV1>): FacialExpressionWeightsV1 => {
		const w = facialExpressionWeightsSchemaV1.parse(rawWeights);
		const eyeOffsetY = eyeYBase + w.browRaise * r * 0.08;
		leftEye.position.y = eyeOffsetY;
		rightEye.position.y = eyeOffsetY;
		leftEye.scale.set(1, Math.max(0.08, 1 - w.blinkLeft * 0.92), 1);
		rightEye.scale.set(1, Math.max(0.08, 1 - w.blinkRight * 0.92), 1);
		mouth.position.y = mouthYBase + w.smile * r * 0.05;
		mouth.scale.set(1 + w.smile * 0.45, 0.28 + w.mouthOpen * 0.95, 0.45);
		return w;
	};

	applyExpression(EXPRESSION_PRESETS_V1.neutral!);

	return {
		root,
		head,
		leftEye,
		rightEye,
		mouth,
		applyExpression,
		dispose() {
			headGeo.dispose();
			eyeGeo.dispose();
			mouthGeo.dispose();
			headMat.dispose();
			eyeMat.dispose();
			mouthMat.dispose();
		}
	};
}
