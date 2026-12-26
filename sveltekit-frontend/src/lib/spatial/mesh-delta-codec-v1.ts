/**
 * Clean-room compact mesh codec (v1) for Parent Atlas PSW/CHR3D.
 *
 * Concepts inspired by classic embedded mesh codecs (no third-party source copied):
 *  - High-water-mark (FIFO/HWM) triangle index delta coding (`0` = next unseen vertex)
 *  - Quantized `int8` normal components (`3 B`/normal vs `12 B` FP32 = 4× smaller)
 *  - Per-vertex `materialId` (`u8`) & `regionId` (`u8`) palette-bank indices
 *  - Reuses `packXyz10V1` / `unpackXyz10V1` from `chr3d-world-tile-codec-v1.ts`
 *
 * Zero external deps; browser & Node compatible; zero DB writes.
 */
import type { ProceduralMeshV1 } from './procedural-world-primitives-v1.js';

export const MESH_DELTA_MAGIC_V1 = 0x4d443141; // "A1DM" LE
export const MESH_DELTA_HEADER_BYTES_V1 = 12;

export interface DecodedCompactMeshV1 {
	vertexCount: number;
	triangleCount: number;
	packedXyz10: Uint32Array;
	normals: Float32Array;
	indices: Uint16Array;
	materialIds: Uint8Array;
	regionIds: Uint8Array;
}

/** Modular 16-bit delta encode (`(idx - prev) & 0xffff`) — lossless for ANY vertex order. */
export function encodeDeltaIndicesV1(indices: Uint16Array): Uint16Array {
	const out = new Uint16Array(indices.length);
	let prev = 0;
	for (let i = 0; i < indices.length; i++) {
		const idx = indices[i];
		out[i] = (idx - prev) & 0xffff;
		prev = idx;
	}
	return out;
}

/** Modular 16-bit delta decode (exact inverse of `encodeDeltaIndicesV1`). */
export function decodeDeltaIndicesV1(codes: Uint16Array): Uint16Array {
	const out = new Uint16Array(codes.length);
	let prev = 0;
	for (let i = 0; i < codes.length; i++) {
		prev = (prev + codes[i]) & 0xffff;
		out[i] = prev;
	}
	return out;
}

/** High-water-mark index encode: `code = (hw + 1) - idx` (0 = next new vertex). */
export function encodeHwmIndicesV1(indices: Uint16Array): Uint16Array {
	const out = new Uint16Array(indices.length);
	let hw = -1;
	for (let i = 0; i < indices.length; i++) {
		const idx = indices[i];
		const code = hw + 1 - idx;
		if (code < 0 || code > 0xffff) {
			throw new RangeError(`HWM_INDEX_OUT_OF_RANGE:pos=${i}:idx=${idx}:hw=${hw}`);
		}
		out[i] = code;
		if (idx > hw) hw = idx;
	}
	return out;
}

/** High-water-mark index decode (exact inverse of `encodeHwmIndicesV1`). */
export function decodeHwmIndicesV1(codes: Uint16Array): Uint16Array {
	const out = new Uint16Array(codes.length);
	let hw = -1;
	for (let i = 0; i < codes.length; i++) {
		const idx = hw + 1 - codes[i];
		if (idx < 0 || idx > 0xffff) {
			throw new RangeError(`HWM_DECODE_INVALID:pos=${i}:code=${codes[i]}:hw=${hw}`);
		}
		out[i] = idx;
		if (idx > hw) hw = idx;
	}
	return out;
}

/** Quantize normalized float32 normals to signed `int8` (`[-127, 127]`). */
export function quantizeNormalsInt8V1(normals: Float32Array): Int8Array {
	const out = new Int8Array(normals.length);
	for (let i = 0; i < normals.length; i++) {
		const v = Math.max(-1, Math.min(1, normals[i]));
		out[i] = Math.round(v * 127);
	}
	return out;
}

/** Dequantize signed `int8` normals back to float32. */
export function dequantizeNormalsInt8V1(q: Int8Array): Float32Array {
	const out = new Float32Array(q.length);
	for (let i = 0; i < q.length; i++) out[i] = q[i] / 127;
	return out;
}

/**
 * Encode a `ProceduralMeshV1` into compact `A1DM` binary bytes:
 *   header (12B): magic(u32), vertexCount(u16), triangleCount(u16), flags(u16), reserved(u16)
 *   body:         packedXyz10 (4*V), normalsInt8 (3*V), materialIds (V), regionIds (V), hwmIndicesLo/Hi (6*T)
 */
export function encodeCompactMeshV1(
	mesh: ProceduralMeshV1,
	opts?: { materialIds?: Uint8Array; regionIds?: Uint8Array },
): Uint8Array {
	const V = mesh.vertexCount;
	const T = mesh.triangleCount;
	if (V > 65535 || T > 65535) throw new RangeError(`MESH_COUNT_OVERFLOW:V=${V}:T=${T}`);
	const hwm = encodeDeltaIndicesV1(mesh.indices);
	const nrmQ = quantizeNormalsInt8V1(mesh.normals);
	const mat = opts?.materialIds ?? new Uint8Array(V);
	const reg = opts?.regionIds ?? new Uint8Array(V);
	if (mat.byteLength !== V || reg.byteLength !== V) {
		throw new RangeError('MATERIAL_OR_REGION_LENGTH_MISMATCH');
	}

	const totalBytes = MESH_DELTA_HEADER_BYTES_V1 + V * 9 + T * 6;
	const buf = new Uint8Array(totalBytes);
	const dv = new DataView(buf.buffer);
	dv.setUint32(0, MESH_DELTA_MAGIC_V1, true);
	dv.setUint16(4, V, true);
	dv.setUint16(6, T, true);
	dv.setUint16(8, mesh.sourceClass & 0x3, true);
	dv.setUint16(10, 0, true);

	let off = MESH_DELTA_HEADER_BYTES_V1;
	for (let i = 0; i < V; i++, off += 4) dv.setUint32(off, mesh.packedXyz10[i], true);
	buf.set(new Uint8Array(nrmQ.buffer, nrmQ.byteOffset, nrmQ.byteLength), off);
	off += V * 3;
	buf.set(mat, off);
	off += V;
	buf.set(reg, off);
	off += V;

	// Split HWM index codes into lo-plane then hi-plane for stronger gzip/zstd compressibility
	const ni = T * 3;
	for (let i = 0; i < ni; i++) buf[off + i] = hwm[i] & 0xff;
	for (let i = 0; i < ni; i++) buf[off + ni + i] = (hwm[i] >>> 8) & 0xff;
	return buf;
}

/** Decode and validate an `A1DM` compact mesh packet. */
export function decodeCompactMeshV1(bytes: Uint8Array): DecodedCompactMeshV1 {
	if (bytes.byteLength < MESH_DELTA_HEADER_BYTES_V1) {
		throw new RangeError('COMPACT_MESH_TOO_SHORT');
	}
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (dv.getUint32(0, true) !== MESH_DELTA_MAGIC_V1) {
		throw new Error('COMPACT_MESH_MAGIC_INVALID');
	}
	const V = dv.getUint16(4, true);
	const T = dv.getUint16(6, true);
	if (dv.getUint16(10, true) !== 0) {
		throw new Error('COMPACT_MESH_RESERVED_NONZERO');
	}
	const expected = MESH_DELTA_HEADER_BYTES_V1 + V * 9 + T * 6;
	if (bytes.byteLength !== expected) {
		throw new RangeError(`COMPACT_MESH_LENGTH_MISMATCH:expected=${expected}:actual=${bytes.byteLength}`);
	}

	let off = MESH_DELTA_HEADER_BYTES_V1;
	const packedXyz10 = new Uint32Array(V);
	for (let i = 0; i < V; i++, off += 4) packedXyz10[i] = dv.getUint32(off, true);
	const nrmSlice = bytes.subarray(off, off + V * 3);
	const nrmInt8 = new Int8Array(nrmSlice.buffer.slice(nrmSlice.byteOffset, nrmSlice.byteOffset + nrmSlice.byteLength));
	off += V * 3;
	const materialIds = bytes.slice(off, off + V);
	off += V;
	const regionIds = bytes.slice(off, off + V);
	off += V;

	const ni = T * 3;
	const codes = new Uint16Array(ni);
	for (let i = 0; i < ni; i++) codes[i] = bytes[off + i] | (bytes[off + ni + i] << 8);
	const indices = decodeDeltaIndicesV1(codes);
	return {
		vertexCount: V,
		triangleCount: T,
		packedXyz10,
		normals: dequantizeNormalsInt8V1(nrmInt8),
		indices,
		materialIds,
		regionIds,
	};
}
