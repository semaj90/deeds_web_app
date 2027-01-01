/**
 * One revision-bound spatial primitive: a relief mesh estimated from a single evidence image.
 * Reuses the existing owners: relief-grid (geometry), procedural-world-bvh (BVH), bsp-tree (BSP) and the
 * CHR3D XYZ10 word (vertex quantization). The result is an ESTIMATE in an image-local frame: relative depth,
 * no metric scale, no camera intrinsics, no geographic anchor.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { buildReliefGrid } from '../components/evidence/relief-grid.js';
import { buildBspFromCenteredBoxesV1, walkBspItemIndicesV1 } from './bsp-tree-v1.js';
import { packXyz10V1, unpackXyz10V1 } from './chr3d-world-tile-codec-v1.js';
import {
	buildFlatBvhV1,
	raycastAabbBruteForceV1,
	raycastFlatBvhV1,
	type Aabb3V1,
	type Ray3V1
} from './procedural-world-bvh-v1.js';

export const SPATIAL_PRIMITIVE_SCHEMA_V1 = 'atlas.spatial-primitive.v1' as const;
export const SPATIAL_PRIMITIVE_MAX_ARTIFACT_BYTES_V1 = 1024 * 1024;

const sha = z.string().regex(/^sha256:[0-9a-f]{64}$/);

export const spatialPrimitiveParametersV1Schema = z
	.object({
		cols: z.number().int().min(1).max(254),
		rows: z.number().int().min(1).max(254),
		reliefScale: z.number().positive().max(10),
		/** Longest image side in local units. */
		frameSize: z.number().positive().max(1000)
	})
	.strict();
export type SpatialPrimitiveParametersV1 = z.infer<typeof spatialPrimitiveParametersV1Schema>;

export const spatialPrimitiveInputV1Schema = z
	.object({
		evidenceId: z.string().uuid(),
		sourceRevision: sha,
		modelId: z.string().min(1),
		modelRevision: z.string().min(1),
		/** sha256 of the depth raster the samples were taken from. */
		depthSha256: sha,
		imageWidth: z.number().int().positive(),
		imageHeight: z.number().int().positive(),
		parameters: spatialPrimitiveParametersV1Schema
	})
	.strict();
export type SpatialPrimitiveInputV1 = z.infer<typeof spatialPrimitiveInputV1Schema>;

const digest = (data: string | Uint8Array) => `sha256:${createHash('sha256').update(data).digest('hex')}`;

/** Fixed key order, so equal parameters always give the same revision. */
export function parameterRevisionV1(p: SpatialPrimitiveParametersV1): string {
	return digest(JSON.stringify([SPATIAL_PRIMITIVE_SCHEMA_V1, p.cols, p.rows, p.reliefScale, p.frameSize]));
}

export type SpatialBoundsV1 = { min: [number, number, number]; max: [number, number, number] };

/** Artifact layout: u32 LE vertexCount, u32 LE triangleCount, XYZ10 u32 words, then u16 LE indices. */
export function encodeSpatialArtifactV1(words: Uint32Array, indices: Uint16Array): Uint8Array {
	const out = new Uint8Array(8 + words.length * 4 + indices.length * 2);
	const view = new DataView(out.buffer);
	view.setUint32(0, words.length, true);
	view.setUint32(4, indices.length / 3, true);
	for (let i = 0; i < words.length; i++) view.setUint32(8 + i * 4, words[i]!, true);
	const base = 8 + words.length * 4;
	for (let i = 0; i < indices.length; i++) view.setUint16(base + i * 2, indices[i]!, true);
	return out;
}

export function decodeSpatialArtifactV1(bytes: Uint8Array, bounds: SpatialBoundsV1) {
	if (bytes.byteLength < 8) throw new Error('SPATIAL_ARTIFACT_TRUNCATED');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const vertexCount = view.getUint32(0, true);
	const triangleCount = view.getUint32(4, true);
	if (bytes.byteLength !== 8 + vertexCount * 4 + triangleCount * 6) {
		throw new Error('SPATIAL_ARTIFACT_LENGTH_MISMATCH');
	}
	const positions = new Float32Array(vertexCount * 3);
	for (let v = 0; v < vertexCount; v++) {
		const q = unpackXyz10V1(view.getUint32(8 + v * 4, true));
		for (let a = 0; a < 3; a++) {
			positions[v * 3 + a] = bounds.min[a]! + (q[a]! / 1023) * (bounds.max[a]! - bounds.min[a]!);
		}
	}
	const indices = new Uint16Array(triangleCount * 3);
	const base = 8 + vertexCount * 4;
	for (let i = 0; i < indices.length; i++) {
		indices[i] = view.getUint16(base + i * 2, true);
		if (indices[i]! >= vertexCount) throw new Error('SPATIAL_ARTIFACT_INDEX_OUT_OF_RANGE');
	}
	return { positions, indices };
}

export function triangleBoxesV1(positions: Float32Array, indices: Uint16Array): Aabb3V1[] {
	const boxes: Aabb3V1[] = [];
	for (let t = 0; t < indices.length / 3; t++) {
		const b = { id: t, minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
		for (let k = 0; k < 3; k++) {
			const v = indices[t * 3 + k]! * 3;
			b.minX = Math.min(b.minX, positions[v]!);
			b.minY = Math.min(b.minY, positions[v + 1]!);
			b.minZ = Math.min(b.minZ, positions[v + 2]!);
			b.maxX = Math.max(b.maxX, positions[v]!);
			b.maxY = Math.max(b.maxY, positions[v + 1]!);
			b.maxZ = Math.max(b.maxZ, positions[v + 2]!);
		}
		boxes.push(b);
	}
	return boxes;
}

/**
 * BVH against brute force over a fixed grid of rays, and BSP coverage of every triangle. These compare
 * box hits (what the existing BVH does), not exact ray/triangle intersection.
 */
export function verifySpatialIndexV1(positions: Float32Array, indices: Uint16Array, bounds: SpatialBoundsV1, raysPerSide = 16) {
	const boxes = triangleBoxesV1(positions, indices);
	const bvh = buildFlatBvhV1(boxes);
	let rayMismatches = 0;
	let rayHits = 0;
	for (let i = 0; i < raysPerSide; i++) {
		for (let j = 0; j < raysPerSide; j++) {
			const ray: Ray3V1 = {
				ox: bounds.min[0] + ((i + 0.37) / raysPerSide) * (bounds.max[0] - bounds.min[0]),
				oy: bounds.min[1] + ((j + 0.61) / raysPerSide) * (bounds.max[1] - bounds.min[1]),
				oz: bounds.max[2] + 1,
				dx: 0,
				dy: 0,
				dz: -1
			};
			const a = raycastFlatBvhV1(bvh, ray);
			const b = raycastAabbBruteForceV1(boxes, ray);
			if (b) rayHits++;
			if ((a?.id ?? -1) !== (b?.id ?? -1)) rayMismatches++;
		}
	}
	const bsp = buildBspFromCenteredBoxesV1(
		boxes.map((b) => ({
			id: String(b.id),
			position: [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2] as const,
			size: [b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ] as const
		}))
	);
	const visited = walkBspItemIndicesV1(bsp, [0, 0]);
	return {
		triangleBoxes: boxes.length,
		rays: raysPerSide * raysPerSide,
		rayHits,
		rayMismatches,
		bspItemsVisited: visited.length,
		bspItemsUnique: new Set(visited).size
	};
}

/**
 * Build the primitive from depth samples in 0..1 (bright = near), one per vertex, row 0 at the top.
 * Throws instead of returning a primitive whose index or serialization checks failed.
 */
export function buildSpatialPrimitiveV1(rawInput: SpatialPrimitiveInputV1, depth: Float32Array) {
	const input = spatialPrimitiveInputV1Schema.parse(rawInput);
	const { cols, rows, reliefScale, frameSize } = input.parameters;
	if (depth.some((d) => !Number.isFinite(d) || d < 0 || d > 1)) throw new Error('SPATIAL_DEPTH_OUT_OF_RANGE');

	const longest = Math.max(input.imageWidth, input.imageHeight);
	const width = (frameSize * input.imageWidth) / longest;
	const height = (frameSize * input.imageHeight) / longest;
	const grid = buildReliefGrid(width, height, cols, rows, depth);
	grid.apply(reliefScale);
	const source = grid.geometry.getAttribute('position').array as Float32Array;
	const indices = Uint16Array.from(grid.geometry.getIndex()!.array);

	const bounds: SpatialBoundsV1 = {
		min: [-width / 2, -height / 2, -reliefScale / 2],
		max: [width / 2, height / 2, reliefScale / 2]
	};
	const words = new Uint32Array(source.length / 3);
	for (let v = 0; v < words.length; v++) {
		const q = [0, 1, 2].map((a) => {
			const t = (source[v * 3 + a]! - bounds.min[a]!) / (bounds.max[a]! - bounds.min[a]!);
			return Math.min(1023, Math.max(0, Math.round(t * 1023)));
		});
		words[v] = packXyz10V1(q[0]!, q[1]!, q[2]!);
	}
	grid.geometry.dispose();

	const artifact = encodeSpatialArtifactV1(words, indices);
	if (artifact.byteLength > SPATIAL_PRIMITIVE_MAX_ARTIFACT_BYTES_V1) throw new Error('SPATIAL_ARTIFACT_TOO_LARGE');

	// Verify what a reader will get (the decoded bytes), not the in-memory source mesh.
	const decoded = decodeSpatialArtifactV1(artifact, bounds);
	let maxError = 0;
	for (let i = 0; i < source.length; i++) maxError = Math.max(maxError, Math.abs(decoded.positions[i]! - source[i]!));
	const index = verifySpatialIndexV1(decoded.positions, decoded.indices, bounds);
	if (index.rayMismatches > 0) throw new Error('SPATIAL_BVH_PARITY_FAILED');
	if (index.bspItemsVisited !== index.triangleBoxes || index.bspItemsUnique !== index.triangleBoxes) {
		throw new Error('SPATIAL_BSP_COVERAGE_FAILED');
	}

	const parameterRevision = parameterRevisionV1(input.parameters);
	const artifactSha256 = digest(artifact);
	// Image-local frame: the "world" is this one image's frame, not a geographic world.
	const worldRevision = digest(
		JSON.stringify(['image_relief_local', input.evidenceId, input.sourceRevision, width, height, reliefScale])
	);
	return {
		descriptor: {
			schema: SPATIAL_PRIMITIVE_SCHEMA_V1,
			evidenceId: input.evidenceId,
			sourceRevision: input.sourceRevision,
			worldRevision,
			coordinateFrame: 'image_relief_local' as const,
			geometryClass: 'ESTIMATED_RELATIVE' as const,
			modelId: input.modelId,
			modelRevision: input.modelRevision,
			depthSha256: input.depthSha256,
			parameterRevision,
			parameters: input.parameters,
			artifactSha256,
			artifactBytes: artifact.byteLength,
			vertexCount: words.length,
			triangleCount: indices.length / 3,
			bounds
		},
		artifact,
		checks: { ...index, maxQuantizationError: maxError }
	};
}
