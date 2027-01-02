/**
 * Live animated barycentric surface-anchor evaluator & topology-revision drift guard (v1).
 *
 * Strictly separates:
 * - `visualWorldPosition`: display marker position following rigid/morph/skinned deformation
 *   via `p(t) = u * v0(t) + v * v1(t) + w * v2(t)` (never overwrites evidence!)
 * - `immutableEvidenceLocalPosition`: original recorded coordinate tied to `assetRevisionSha256`.
 *
 * Fails closed on revision drift (e.g., Blender re-export / `retopo-glb-v1.py` decimation)
 * or changed triangle/vertex topology.
 */
import * as THREE from 'three';
import {
	barycentricEvidenceAnchorSchemaV1,
	type BarycentricEvidenceAnchorV1
} from './barycentric-evidence-anchor-v1.js';

export const ANIMATED_BARYCENTRIC_EVAL_REVISION_V1 = 'atlas.animated-barycentric-anchor.v1' as const;

export interface AnimatedAnchorEvaluationV1 {
	readonly revision: typeof ANIMATED_BARYCENTRIC_EVAL_REVISION_V1;
	readonly anchorId: string;
	readonly meshAssetId: string;
	readonly assetRevisionSha256: string;
	readonly visualWorldPosition: readonly [number, number, number];
	readonly visualLocalPosition: readonly [number, number, number];
	readonly immutableEvidenceLocalPosition: readonly [number, number, number];
	readonly deformationKind: 'static-or-rigid' | 'morphed' | 'skinned' | 'skinned-and-morphed';
	readonly canonicalAuthority: false;
}

export function classifyMeshDeformationKindV1(
	mesh: THREE.Mesh
): AnimatedAnchorEvaluationV1['deformationKind'] {
	const isSkinned = mesh instanceof THREE.SkinnedMesh;
	const hasMorphs = Boolean(mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0);
	if (isSkinned && hasMorphs) return 'skinned-and-morphed';
	if (isSkinned) return 'skinned';
	if (hasMorphs) return 'morphed';
	return 'static-or-rigid';
}

function readTriangleIndicesAt(
	geometry: THREE.BufferGeometry,
	triangleIndex: number
): [number, number, number] {
	const indexAttr = geometry.getIndex();
	const posAttr = geometry.getAttribute('position');
	if (!posAttr) throw new RangeError('ANCHOR_GEOMETRY_MISSING_POSITION');
	const base = triangleIndex * 3;
	if (indexAttr) {
		if (base + 2 >= indexAttr.count) {
			throw new RangeError(`ANCHOR_TRIANGLE_OUT_OF_RANGE:${triangleIndex}`);
		}
		return [indexAttr.getX(base), indexAttr.getX(base + 1), indexAttr.getX(base + 2)];
	}
	if (base + 2 >= posAttr.count) {
		throw new RangeError(`ANCHOR_TRIANGLE_OUT_OF_RANGE:${triangleIndex}`);
	}
	return [base, base + 1, base + 2];
}

/**
 * Validate revision + topology identity and evaluate the current animated marker position.
 * Uses Three.js `mesh.getVertexPosition(i, target)` so morph targets AND skeletal skinning
 * are applied in exact bind -> morph -> skin order before transforming to world space.
 */
export function evaluateAnimatedBarycentricAnchorV1(
	mesh: THREE.Mesh,
	rawAnchor: BarycentricEvidenceAnchorV1,
	currentAssetRevisionSha256: string
): AnimatedAnchorEvaluationV1 {
	const anchor = barycentricEvidenceAnchorSchemaV1.parse(rawAnchor);
	if (currentAssetRevisionSha256 !== anchor.assetRevisionSha256) {
		throw new Error(
			`ANCHOR_TOPOLOGY_REVISION_MISMATCH:${currentAssetRevisionSha256}!=${anchor.assetRevisionSha256}`
		);
	}

	const [i0, i1, i2] = readTriangleIndicesAt(mesh.geometry, anchor.triangleIndex);
	if (
		i0 !== anchor.vertexIndices[0] ||
		i1 !== anchor.vertexIndices[1] ||
		i2 !== anchor.vertexIndices[2]
	) {
		throw new Error(
			`ANCHOR_VERTEX_INDEX_MISMATCH:[${i0},${i1},${i2}]!=[${anchor.vertexIndices.join(',')}]`
		);
	}

	const v0 = new THREE.Vector3();
	const v1 = new THREE.Vector3();
	const v2 = new THREE.Vector3();
	mesh.getVertexPosition(i0, v0);
	mesh.getVertexPosition(i1, v1);
	mesh.getVertexPosition(i2, v2);

	const [u, v, w] = anchor.barycentric;
	const localPos = new THREE.Vector3()
		.addScaledVector(v0, u)
		.addScaledVector(v1, v)
		.addScaledVector(v2, w);

	mesh.updateWorldMatrix(true, false);
	const worldPos = localPos.clone().applyMatrix4(mesh.matrixWorld);

	return {
		revision: ANIMATED_BARYCENTRIC_EVAL_REVISION_V1,
		anchorId: anchor.anchorId,
		meshAssetId: anchor.meshAssetId,
		assetRevisionSha256: anchor.assetRevisionSha256,
		visualWorldPosition: [worldPos.x, worldPos.y, worldPos.z],
		visualLocalPosition: [localPos.x, localPos.y, localPos.z],
		immutableEvidenceLocalPosition: [...anchor.localPosition] as [number, number, number],
		deformationKind: classifyMeshDeformationKindV1(mesh),
		canonicalAuthority: false
	};
}
