/**
 * Shared Modular Wrapper for `tensorrt_bridge.node` + Safe JS Fallbacks (v1).
 *
 * Centralizes loading of the isolated native addon (`.tmp/build/simd-bridge-avx2-audit/Release/tensorrt_bridge.node`
 * or `process.env.TENSORRT_BRIDGE_NODE_PATH`) so SearchRuntime, Hamming128,
 * Hilbert4D, and SLERP callers share one contract with deterministic JS fallbacks.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { hilbertIndexND } from '../tensors/tetris-6d-hilbert-step1.js';

export interface NativeBridgeAddonV1 {
	nesLutSupportsAvx2?: () => number;
	batchCosineTopKMasked?: (
		q: Float32Array,
		corpus: Float32Array,
		n: number,
		dim: number,
		k: number,
		activeMask: Uint32Array,
		outIndices?: Int32Array,
		outScores?: Float32Array,
		forceScalar?: number,
	) => { indices: Int32Array; scores: Float32Array; count: number; evaluatedCount: number; backend: string };
	rotate4dQuaternions?: (
		vectors4d: Float32Array,
		qL4: Float32Array,
		qR4: Float32Array,
		n: number,
		inverse?: number,
	) => Float32Array;
	hilbert4dEncode?: (coords4d: Uint32Array, n: number, bitsPerDim: number) => Uint32Array;
	hammingRangeFilter?: (
		queryWords: Uint32Array,
		corpusWords: Uint32Array,
		n: number,
		wordsPerRow: number,
		maxDist: number,
	) => { indices: Int32Array; distances: Int32Array; count: number; avx2Capable: number; avx512fCapable: number };
	slerpEmbeddings?: (v1: Float32Array, v2: Float32Array, t: number, dim: number) => Float32Array;
}

export function loadTensorrtBridgeAddonV1(customPath?: string): NativeBridgeAddonV1 | null {
	const candidates = [
		customPath,
		process.env.TENSORRT_BRIDGE_NODE_PATH,
		path.resolve(process.cwd(), '../.tmp/build/simd-bridge-avx2-audit/Release/tensorrt_bridge.node'),
		path.resolve(process.cwd(), '.tmp/build/simd-bridge-avx2-audit/Release/tensorrt_bridge.node'),
	].filter((p): p is string => Boolean(p && existsSync(p)));

	if (!candidates.length) return null;
	try {
		const req = createRequire(import.meta.url);
		return req(candidates[0]) as NativeBridgeAddonV1;
	} catch {
		return null;
	}
}

export function batchCosineTopKMaskedSharedV1(
	args: {
		query: Float32Array;
		corpus: Float32Array;
		n: number;
		dim: number;
		k: number;
		activeMask: Uint32Array;
	},
	addon: NativeBridgeAddonV1 | null = loadTensorrtBridgeAddonV1(),
) {
	if (addon?.batchCosineTopKMasked) {
		return addon.batchCosineTopKMasked(args.query, args.corpus, args.n, args.dim, args.k, args.activeMask);
	}
	// Deterministic JS fallback
	let qNormSq = 0;
	for (let d = 0; d < args.dim; d++) qNormSq += args.query[d] * args.query[d];
	const qNorm = Math.sqrt(qNormSq) || 1;
	const scored: Array<{ idx: number; score: number }> = [];
	let evaluatedCount = 0;
	for (let i = 0; i < args.n; i++) {
		if (((args.activeMask[i >>> 5] >>> (i & 31)) & 1) === 0) continue;
		evaluatedCount += 1;
		let dot = 0;
		let rNormSq = 0;
		const base = i * args.dim;
		for (let d = 0; d < args.dim; d++) {
			const rv = args.corpus[base + d];
			dot += args.query[d] * rv;
			rNormSq += rv * rv;
		}
		scored.push({ idx: i, score: Math.fround(dot / (qNorm * (Math.sqrt(rNormSq) || 1))) });
	}
	scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));
	const top = scored.slice(0, args.k);
	return {
		indices: Int32Array.from(top.map((r) => r.idx)),
		scores: Float32Array.from(top.map((r) => r.score)),
		count: top.length,
		evaluatedCount,
		backend: 'js_scalar_fallback',
	};
}

export function encodeHilbert4dSharedV1(
	coords4d: readonly [number, number, number, number][],
	bitsPerDim: 4 | 8 | 12 | 16 = 8,
	addon: NativeBridgeAddonV1 | null = loadTensorrtBridgeAddonV1(),
): bigint[] {
	if (addon?.hilbert4dEncode && coords4d.length > 0) {
		const flat = new Uint32Array(coords4d.length * 4);
		coords4d.forEach((c, i) => flat.set(c, i * 4));
		const out = addon.hilbert4dEncode(flat, coords4d.length, bitsPerDim);
		const keys: bigint[] = [];
		for (let i = 0; i < coords4d.length; i++) {
			keys.push(BigInt(out[i * 2]) | (BigInt(out[i * 2 + 1]) << 32n));
		}
		return keys;
	}
	return coords4d.map((c) => hilbertIndexND(c, bitsPerDim));
}

export type AlignmentTargetV1 = 16 | 32 | 64 | 256;

export interface BufferAlignmentReportV1 {
	byteOffset: number;
	byteLength: number;
	elementBytes: number;
	rowStrideBytes: number;
	alignedRowStrideBytes: number;
	offsetAligned32: boolean;
	offsetAligned64: boolean;
	strideAligned: boolean;
	avx2MirrorReady: boolean;
	cacheLineMirrorReady: boolean;
}

export function alignRowStrideBytesV1(rawRowBytes: number, alignment: AlignmentTargetV1 = 64): number {
	if (!Number.isInteger(rawRowBytes) || rawRowBytes <= 0) {
		throw new Error(`INVALID_ROW_BYTES:${rawRowBytes}`);
	}
	return Math.ceil(rawRowBytes / alignment) * alignment;
}

export function validateAvx2GpuMirrorBufferV1(
	view: ArrayBufferView,
	cols: number,
	elementBytes: 1 | 2 | 4 | 8 = 4,
	targetAlignment: AlignmentTargetV1 = 32,
): BufferAlignmentReportV1 {
	const rowStrideBytes = cols * elementBytes;
	const alignedRowStrideBytes = alignRowStrideBytesV1(rowStrideBytes, targetAlignment);
	const offsetAligned32 = view.byteOffset % 32 === 0;
	const offsetAligned64 = view.byteOffset % 64 === 0;
	const strideAligned = rowStrideBytes % targetAlignment === 0;
	return {
		byteOffset: view.byteOffset,
		byteLength: view.byteLength,
		elementBytes,
		rowStrideBytes,
		alignedRowStrideBytes,
		offsetAligned32,
		offsetAligned64,
		strideAligned,
		avx2MirrorReady: offsetAligned32 && rowStrideBytes % 32 === 0,
		cacheLineMirrorReady: offsetAligned64 && rowStrideBytes % 64 === 0,
	};
}

export function packAlignedRowMatrixV1(
	source: Float32Array,
	rows: number,
	cols: number,
	alignment: 32 | 64 = 64,
): { buffer: Float32Array; alignedCols: number; strideBytes: number } {
	if (source.length < rows * cols) {
		throw new Error(`SOURCE_MATRIX_TRUNCATED:${source.length}<${rows * cols}`);
	}
	const strideBytes = alignRowStrideBytesV1(cols * 4, alignment);
	const alignedCols = strideBytes / 4;
	const out = new Float32Array(rows * alignedCols);
	for (let r = 0; r < rows; r++) {
		out.set(source.subarray(r * cols, (r + 1) * cols), r * alignedCols);
	}
	return { buffer: out, alignedCols, strideBytes };
}
