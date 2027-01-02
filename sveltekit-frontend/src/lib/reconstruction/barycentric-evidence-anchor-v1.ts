/**
 * Revision-bound BVH / Three.js ray-hit -> barycentric triangle evidence anchor (v1).
 *
 * Pure TypeScript + Three.js + Zod. Binds a picked surface point strictly to:
 * - meshAssetId + assetRevisionSha256 (fail-closed on revision drift)
 * - coordinateFrame ('GLTF_Y_UP_METERS') + unit ('meters')
 * - triangleIndex, vertexIndices [i0, i1, i2], barycentric [u, v, w] (u+v+w=1, >= 0)
 *
 * Never mutates the mesh, never persists hidden thoughts or GPU handles.
 */
import * as THREE from 'three';
import { z } from 'zod';

export const CANONICAL_COORDINATE_FRAME_V1 = 'GLTF_Y_UP_METERS' as const;

export const barycentricEvidenceAnchorSchemaV1 = z
	.object({
		schema: z.literal('atlas.barycentric-evidence-anchor.v1'),
		anchorId: z.string().min(1).max(128),
		meshAssetId: z.string().min(1).max(128),
		assetRevisionSha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
		coordinateFrame: z.literal(CANONICAL_COORDINATE_FRAME_V1),
		unit: z.literal('meters'),
		triangleIndex: z.number().int().nonnegative(),
		vertexIndices: z.tuple([
			z.number().int().nonnegative(),
			z.number().int().nonnegative(),
			z.number().int().nonnegative()
		]),
		barycentric: z.tuple([z.number(), z.number(), z.number()]),
		localPosition: z.tuple([z.number(), z.number(), z.number()]),
		canonicalAuthority: z.literal(false)
	})
	.strict();

export type BarycentricEvidenceAnchorV1 = z.infer<typeof barycentricEvidenceAnchorSchemaV1>;

function getTriangleVertexIndices(
	geometry: THREE.BufferGeometry,
	triangleIndex: number
): [number, number, number] {
	const index = geometry.getIndex();
	const base = triangleIndex * 3;
	if (index) {
		if (base + 2 >= index.count) {
			throw new RangeError(`TRIANGLE_INDEX_OUT_OF_RANGE:${triangleIndex}`);
		}
		return [index.getX(base), index.getX(base + 1), index.getX(base + 2)];
	}
	const pos = geometry.getAttribute('position');
	if (!pos || base + 2 >= pos.count) {
		throw new RangeError(`TRIANGLE_INDEX_OUT_OF_RANGE:${triangleIndex}`);
	}
	return [base, base + 1, base + 2];
}

function readLocalTriangle(
	geometry: THREE.BufferGeometry,
	vertexIndices: readonly [number, number, number]
): [THREE.Vector3, THREE.Vector3, THREE.Vector3] {
	const pos = geometry.getAttribute('position');
	if (!pos) throw new Error('GEOMETRY_MISSING_POSITION_ATTRIBUTE');
	return [
		new THREE.Vector3().fromBufferAttribute(pos, vertexIndices[0]),
		new THREE.Vector3().fromBufferAttribute(pos, vertexIndices[1]),
		new THREE.Vector3().fromBufferAttribute(pos, vertexIndices[2])
	];
}

/**
 * Create a revision-bound barycentric anchor from a Three.js / BVH raycast hit.
 */
export function createBarycentricEvidenceAnchorV1(input: {
	anchorId: string;
	meshAssetId: string;
	assetRevisionSha256: string;
	coordinateFrame?: string;
	hit: Pick<THREE.Intersection, 'object' | 'point' | 'faceIndex'>;
}): BarycentricEvidenceAnchorV1 {
	const frame = input.coordinateFrame ?? CANONICAL_COORDINATE_FRAME_V1;
	if (frame !== CANONICAL_COORDINATE_FRAME_V1) {
		throw new Error(`COORDINATE_FRAME_MISMATCH:${frame}!=${CANONICAL_COORDINATE_FRAME_V1}`);
	}
	if (!(input.hit.object instanceof THREE.Mesh)) {
		throw new Error('HIT_OBJECT_NOT_A_MESH');
	}
	if (input.hit.faceIndex === undefined || input.hit.faceIndex === null || input.hit.faceIndex < 0) {
		throw new Error('HIT_MISSING_FACE_INDEX');
	}

	const mesh = input.hit.object;
	mesh.updateMatrixWorld(true);
	const vertexIndices = getTriangleVertexIndices(mesh.geometry, input.hit.faceIndex);
	const [a, b, c] = readLocalTriangle(mesh.geometry, vertexIndices);

	const localPt = input.hit.point.clone();
	mesh.worldToLocal(localPt);

	const bary = new THREE.Vector3();
	THREE.Triangle.getBarycoord(localPt, a, b, c, bary);
	if (![bary.x, bary.y, bary.z].every(Number.isFinite)) {
		throw new Error('DEGENERATE_TRIANGLE_BARYCENTRIC');
	}

	const clamped = [Math.max(0, bary.x), Math.max(0, bary.y), Math.max(0, bary.z)] as [
		number,
		number,
		number
	];
	const sum = clamped[0] + clamped[1] + clamped[2];
	if (sum <= 0) throw new Error('DEGENERATE_TRIANGLE_BARYCENTRIC');
	const normalized: [number, number, number] = [clamped[0] / sum, clamped[1] / sum, clamped[2] / sum];

	return barycentricEvidenceAnchorSchemaV1.parse({
		schema: 'atlas.barycentric-evidence-anchor.v1',
		anchorId: input.anchorId,
		meshAssetId: input.meshAssetId,
		assetRevisionSha256: input.assetRevisionSha256,
		coordinateFrame: CANONICAL_COORDINATE_FRAME_V1,
		unit: 'meters',
		triangleIndex: input.hit.faceIndex,
		vertexIndices,
		barycentric: normalized,
		localPosition: [localPt.x, localPt.y, localPt.z],
		canonicalAuthority: false
	});
}

/**
 * Reconstruct the exact local and world 3D point of a saved anchor.
 * Fails closed on asset revision or coordinate-frame mismatch.
 */
export function resolveBarycentricEvidenceAnchorV1(
	mesh: THREE.Mesh,
	anchor: BarycentricEvidenceAnchorV1,
	currentAssetRevisionSha256: string,
	currentCoordinateFrame: string = CANONICAL_COORDINATE_FRAME_V1
): { localPoint: THREE.Vector3; worldPoint: THREE.Vector3 } {
	const valid = barycentricEvidenceAnchorSchemaV1.parse(anchor);
	if (valid.assetRevisionSha256 !== currentAssetRevisionSha256) {
		throw new Error(
			`ASSET_REVISION_MISMATCH:${valid.assetRevisionSha256}!=${currentAssetRevisionSha256}`
		);
	}
	if (valid.coordinateFrame !== currentCoordinateFrame) {
		throw new Error(
			`COORDINATE_FRAME_MISMATCH:${valid.coordinateFrame}!=${currentCoordinateFrame}`
		);
	}

	const [i0, i1, i2] = valid.vertexIndices;
	if (i0 === undefined || i1 === undefined || i2 === undefined) {
		throw new Error('INVALID_VERTEX_INDICES');
	}
	const [a, b, c] = readLocalTriangle(mesh.geometry, [i0, i1, i2]);
	const [u, v, w] = valid.barycentric;
	const localPoint = new THREE.Vector3()
		.addScaledVector(a, u ?? 0)
		.addScaledVector(b, v ?? 0)
		.addScaledVector(c, w ?? 0);

	mesh.updateMatrixWorld(true);
	const worldPoint = localPoint.clone().applyMatrix4(mesh.matrixWorld);
	return { localPoint, worldPoint };
}
