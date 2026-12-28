// @vitest-environment node
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { calibrate, markerDiameterM, type CalibrationAnchor } from './calibration.js';
import {
	calibrationForEvidenceV1,
	calibrationForEvidenceV2,
	createSceneCalibrationV1,
	createSceneCalibrationV2,
	createSceneDocumentV1,
	createSceneQualityReceiptV1,
	stableStringifySceneDocumentV1
} from './scene-document-v1.js';
import { resolveSpzMarkerSizingV1 } from './spz-marker-sizing-v1.js';
import { addEvidenceMarker, createCalibratedGroup, measureMarkerWorldDiameterM } from './three-calibrated-markers.js';

const sha = 'a'.repeat(64);
const evidenceId = 'ddc8f82f-8d53-4ee9-a25f-2448a9c74637';
const sourceRevision = `sha256:${sha}`;
const source = { evidenceId, sourceRevision, format: 'SPZ', coordinateSystem: 'RUB', decoderRevision: 'spz-v4-decoder-core-v1', representationRevision: 'three-gaussian-splat-v1' };

function documentWith(calibrationFields: Record<string, unknown>) {
	return createSceneDocumentV1({
		schema: 'parent-atlas.scene-document.v1', sceneId: 'f3c63bb4-50c9-4b13-8d52-5b144de1ae15', caseId: null, status: 'FIXTURE', revision: 1,
		parentManifestSha256: null, createdAt: '2026-11-05T00:00:00.000Z', coordinateFrame: 'GLTF_Y_UP_METERS',
		objects: [], animations: [], assets: [], evidenceSources: [source],
		quality: createSceneQualityReceiptV1({ derivedAssetBytes: 0, triangleCount: 0 }),
		...calibrationFields
	});
}

const v1Anchors: CalibrationAnchor[] = [
	{ id: 'a', splat: [0, 0, 0], worldM: [1, 2, 3] },
	{ id: 'b', splat: [1, 0, 0], worldM: [1, 2, 1] },
	{ id: 'c', splat: [0, 0, 1], worldM: [3, 2, 3] }
];

// Pitched and rolled truth, built with Three.js independently of the solver.
const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.6, -1.3, 0.45, 'XYZ'));
const truth = new THREE.Matrix4().compose(new THREE.Vector3(4, 1, -3), quaternion, new THREE.Vector3(2.5, 2.5, 2.5));
const at = (id: string, splat: [number, number, number]): CalibrationAnchor => ({
	id, splat, worldM: new THREE.Vector3(...splat).applyMatrix4(truth).toArray()
});
const fitAnchors = [at('f0', [0, 0, 0]), at('f1', [2, 0.1, 0]), at('f2', [0.3, 1.5, 0.2])];
const checkAnchors = [at('c0', [1, 0.8, 0.9])];
const v2 = () => createSceneCalibrationV2({ sourceSha256: sha, fitAnchors, checkAnchors, toleranceM: 0.02 });

describe('V1 scene calibration is unchanged', () => {
	it('keeps the manifest bytes recorded before V2 was added', () => {
		const calibration = createSceneCalibrationV1({ sourceSha256: sha, anchors: v1Anchors, toleranceM: 0.02 });
		const document = documentWith({ calibration });
		// SHA-256 captured from the code as it was before the V2 contract.
		expect(createHash('sha256').update(stableStringifySceneDocumentV1(document)).digest('hex'))
			.toBe('eecb2831bd6fd33fc62d15842a39980f261c18debddd420965a22181005e2eb7');
		expect(calibrationForEvidenceV1(document, evidenceId, sourceRevision)).toEqual(calibration);
		expect(calibrationForEvidenceV2(document, evidenceId, sourceRevision)).toBeNull();
	});

	it('still applies a yaw-only rotation in the Three adapter', () => {
		const frame = createCalibratedGroup(calibrate(v1Anchors, 0.02).transform);
		expect([frame.rotation.x, frame.rotation.z]).toEqual([0, 0]);
		expect(frame.rotation.y).toBeCloseTo(Math.PI / 2, 9);
	});
});

describe('V2 scene calibration', () => {
	it('round trips through a saved manifest', () => {
		const calibration = v2();
		const saved = documentWith({ calibrationV2: calibration });
		const reread = createSceneDocumentV1(JSON.parse(stableStringifySceneDocumentV1(saved)));
		const read = calibrationForEvidenceV2(reread, evidenceId, sourceRevision);
		expect(read).toEqual(calibration);
		expect(read?.residualsM.map((r) => r.role)).toEqual(['fit', 'fit', 'fit', 'check']);
		expect(Math.abs(new THREE.Quaternion(...read!.transform.rotation).dot(quaternion))).toBeCloseTo(1, 9);
		expect(calibrationForEvidenceV1(reread, evidenceId, sourceRevision)).toBeNull();
		expect(calibrationForEvidenceV2(reread, evidenceId, `sha256:${'b'.repeat(64)}`)).toBeNull();
	});

	it('puts splat points and markers in the same place for a pitched and rolled splat', () => {
		const calibration = v2();
		const scene = new THREE.Scene();
		const frame = createCalibratedGroup(calibration.transform);
		scene.add(frame);
		// The viewer parents both the splat and its saved markers to this frame, in splat coordinates.
		const probes = [at('p0', [-0.4, 0.7, 1.6]), at('p1', [1.9, -0.8, 0.3])];
		for (const probe of probes) {
			const child = new THREE.Object3D();
			child.position.set(...probe.splat);
			frame.add(child);
			const marker = addEvidenceMarker(scene, { id: probe.id, realSizeM: 0.5, positionM: [...probe.worldM] }, calibration);
			scene.updateMatrixWorld(true);
			const splatWorld = child.getWorldPosition(new THREE.Vector3());
			expect(splatWorld.distanceTo(marker.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-8);
			expect(measureMarkerWorldDiameterM(marker)).toBeCloseTo(0.5, 6);
		}
		expect(frame.rotation.x).not.toBeCloseTo(0, 2);
		expect(frame.rotation.z).not.toBeCloseTo(0, 2);
	});

	it('gives metric marker sizes only for a passing fit', () => {
		expect(resolveSpzMarkerSizingV1(v2(), 0.4).mode).toBe('METRIC');
		const off = [{ ...checkAnchors[0], worldM: [9, 9, 9] as const }];
		expect(() => markerDiameterM(0.4, { ...v2(), checkAnchors: off })).toThrow('SPLAT_UNCALIBRATED_NO_METRIC_SIZE');
		// The same anchors read as yaw-only V1 do not pass.
		expect(() => markerDiameterM(0.4, { anchors: [...fitAnchors, ...checkAnchors], toleranceM: 0.02 }))
			.toThrow('SPLAT_UNCALIBRATED_NO_METRIC_SIZE');
	});

	it('rejects degenerate, unchecked, forged and doubled calibrations', () => {
		const line = [at('l0', [0, 0, 0]), at('l1', [1, 1, 1]), at('l2', [2, 2, 2])];
		expect(() => createSceneCalibrationV2({ sourceSha256: sha, fitAnchors: line, checkAnchors, toleranceM: 0.02 }))
			.toThrow('CALIBRATION_FIT_ANCHORS_DEGENERATE_IN_SPLAT_SPACE');
		expect(() => createSceneCalibrationV2({ sourceSha256: sha, fitAnchors, checkAnchors: [], toleranceM: 0.02 }))
			.toThrow('SCENE_CALIBRATION_NO_INDEPENDENT_CHECK_ANCHOR');
		const calibration = v2();
		expect(() => documentWith({ calibrationV2: { ...calibration, fitAnchors: line } })).toThrow(/do not define a valid transform/);
		expect(() => documentWith({ calibrationV2: { ...calibration, transform: { ...calibration.transform, rotation: [0, 0, 0, 1] } } }))
			.toThrow(/anchor-derived transform/);
		expect(() => documentWith({ calibrationV2: { ...calibration, maxResidualM: 0.5 } })).toThrow(/residual receipt/);
		expect(() => documentWith({ calibrationV2: { ...calibration, sourceSha256: 'b'.repeat(64) } })).toThrow(/Calibration source hash/);
		const v1 = createSceneCalibrationV1({ sourceSha256: sha, anchors: v1Anchors, toleranceM: 0.02 });
		expect(() => documentWith({ calibration: v1, calibrationV2: calibration })).toThrow(/one splat calibration/);
	});
});
