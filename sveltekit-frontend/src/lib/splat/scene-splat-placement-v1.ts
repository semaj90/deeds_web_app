/** Pure helpers for placing splat assets: Euler controls <-> similarity transform, and anchor text entry. */
import { Euler, MathUtils, Quaternion } from 'three';
import type { CalibrationAnchor, Similarity3dTransform, Vec3 } from './calibration.js';

export interface SplatPlacementFieldsV1 {
	position: [number, number, number];
	/** XYZ Euler order, degrees. */
	rotationDeg: [number, number, number];
	/** Uniform scale. */
	scale: number;
}

export const identitySplatPlacementV1 = (): SplatPlacementFieldsV1 => ({
	position: [0, 0, 0],
	rotationDeg: [0, 0, 0],
	scale: 1
});

export function placementToSimilarityV1(fields: SplatPlacementFieldsV1): Similarity3dTransform {
	const values = [...fields.position, ...fields.rotationDeg, fields.scale];
	if (!values.every(Number.isFinite) || fields.scale <= 0) throw new Error('SPLAT_PLACEMENT_INVALID');
	const [x, y, z] = fields.rotationDeg.map(MathUtils.degToRad);
	const q = new Quaternion().setFromEuler(new Euler(x, y, z, 'XYZ'));
	const sign = q.w < 0 ? -1 : 1;
	return {
		scale: fields.scale,
		rotation: [sign * q.x, sign * q.y, sign * q.z, sign * q.w],
		translation: [...fields.position]
	};
}

export function similarityToPlacementV1(transform: Similarity3dTransform): SplatPlacementFieldsV1 {
	const euler = new Euler().setFromQuaternion(new Quaternion(...transform.rotation), 'XYZ');
	return {
		position: [...transform.translation],
		rotationDeg: [MathUtils.radToDeg(euler.x), MathUtils.radToDeg(euler.y), MathUtils.radToDeg(euler.z)],
		scale: transform.scale
	};
}

/**
 * One anchor per line: `fit|check sx sy sz wx wy wz` (spaces or commas). `s*` is the point in this
 * asset's splat coordinates, `w*` the matching point in scene metres (or in the reference asset).
 */
export function parseSplatAnchorTextV1(text: string): { fitAnchors: CalibrationAnchor[]; checkAnchors: CalibrationAnchor[] } {
	const fitAnchors: CalibrationAnchor[] = [];
	const checkAnchors: CalibrationAnchor[] = [];
	text.split('\n').forEach((raw, index) => {
		const parts = raw.trim().split(/[\s,]+/).filter(Boolean);
		if (!parts.length) return;
		const role = parts[0].toLowerCase();
		const n = parts.slice(1).map(Number);
		if ((role !== 'fit' && role !== 'check') || n.length !== 6 || !n.every(Number.isFinite)) {
			throw new Error(`Line ${index + 1}: expected "fit" or "check" followed by six numbers.`);
		}
		(role === 'fit' ? fitAnchors : checkAnchors).push({
			id: `line-${index + 1}`,
			splat: [n[0], n[1], n[2]] as Vec3,
			worldM: [n[3], n[4], n[5]] as Vec3
		});
	});
	return { fitAnchors, checkAnchors };
}
