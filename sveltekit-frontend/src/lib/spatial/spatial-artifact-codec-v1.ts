/**
 * XYZ10 relief artifact codec. No Node imports: the server and the browser viewer decode the same stored bytes.
 */
import { unpackXyz10V1 } from './chr3d-world-tile-codec-v1.js';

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
