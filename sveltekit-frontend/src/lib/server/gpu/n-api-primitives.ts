import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { bridgeCandidatePaths } from './native-addon-paths.mjs';

export interface GpuDeviceInfo {
	name: string;
	vramTotalBytes: number;
	vramFreeBytes: number;
	computeCapability: string; // e.g. "8.6"
}

export interface KMeansResult {
	labels: Uint32Array;
	centroidsFlat: Float32Array; // length = k * dim
	iterations: number;
}

type NativeAddon = Record<string, (...args: any[]) => any>;

let cachedAddon: NativeAddon | null | undefined;

function loadNativeAddon(): NativeAddon | null {
	if (cachedAddon !== undefined) return cachedAddon;
	try {
		const require = createRequire(import.meta.url);
		for (const candidate of bridgeCandidatePaths()) {
			if (existsSync(candidate)) {
				cachedAddon = require(candidate) as NativeAddon;
				return cachedAddon;
			}
		}
	} catch {
		// Fall through to CPU fallback
	}
	cachedAddon = null;
	return null;
}

const MAX_SIMDJSON_INPUT_BYTES = 16 * 1024 * 1024;
const MAX_JSON_POINTER_DEPTH = 32;

function resolveJsonPointer(root: unknown, pointer: string): unknown {
	if (pointer === '' || pointer === '/') return root;
	if (!pointer.startsWith('/')) {
		throw new Error(`INVALID_JSON_POINTER:${pointer}`);
	}
	const rawParts = pointer.slice(1).split('/');
	if (rawParts.length > MAX_JSON_POINTER_DEPTH) {
		throw new Error(`JSON_POINTER_DEPTH_EXCEEDED:${rawParts.length}`);
	}
	const parts = rawParts.map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));

	let cur: any = root;
	for (const part of parts) {
		if (cur === null || typeof cur !== 'object') return undefined;
		cur = cur[part];
	}
	return cur;
}

// ── CPU SIMD (zero GPU requirement) ──────────────────────────────────────────

export function fastJsonParse<T = unknown>(json: string): T {
	if (Buffer.byteLength(json, 'utf8') > MAX_SIMDJSON_INPUT_BYTES) {
		throw new Error('SIMDJSON_INPUT_BYTES_EXCEEDED');
	}
	const addon = loadNativeAddon();
	if (typeof addon?.fastJsonParse === 'function') {
		return addon.fastJsonParse(json) as T;
	}
	return JSON.parse(json) as T;
}

export function fastJsonValidate(json: string): boolean {
	if (Buffer.byteLength(json, 'utf8') > MAX_SIMDJSON_INPUT_BYTES) {
		return false;
	}
	const addon = loadNativeAddon();
	if (typeof addon?.fastJsonValidate === 'function') {
		return Boolean(addon.fastJsonValidate(json));
	}
	try {
		JSON.parse(json);
		return true;
	} catch {
		return false;
	}
}

export function fastJsonExtractPointer<T = unknown>(json: string, pointer: string): T {
	if (Buffer.byteLength(json, 'utf8') > MAX_SIMDJSON_INPUT_BYTES) {
		throw new Error('SIMDJSON_INPUT_BYTES_EXCEEDED');
	}
	if (pointer && pointer !== '/' && pointer.startsWith('/') && pointer.slice(1).split('/').length > MAX_JSON_POINTER_DEPTH) {
		throw new Error('JSON_POINTER_DEPTH_EXCEEDED');
	}
	const addon = loadNativeAddon();
	if (typeof addon?.fastJsonExtractPointer === 'function') {
		return addon.fastJsonExtractPointer(json, pointer) as T;
	}
	return resolveJsonPointer(JSON.parse(json), pointer) as T;
}

export function fastJsonExtractNumbers(json: string, pointer: string): Float64Array {
	const addon = loadNativeAddon();
	if (typeof addon?.fastJsonExtractNumbers === 'function') {
		return addon.fastJsonExtractNumbers(json, pointer) as Float64Array;
	}
	const val = resolveJsonPointer(JSON.parse(json), pointer);
	if (!Array.isArray(val)) return new Float64Array(0);
	const nums = val.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
	return Float64Array.from(nums);
}

export function topKIndices(scores: Float32Array, k: number): Uint32Array {
	const addon = loadNativeAddon();
	if (typeof addon?.topKIndices === 'function') {
		return addon.topKIndices(scores, k) as Uint32Array;
	}
	const clampedK = Math.max(0, Math.min(k, scores.length));
	const indices = Array.from({ length: scores.length }, (_, i) => i);
	indices.sort((a, b) => scores[b] - scores[a]);
	return Uint32Array.from(indices.slice(0, clampedK));
}

export function chunkScore(content: string, query: string): number {
	const addon = loadNativeAddon();
	if (typeof addon?.chunkScore === 'function') {
		return Number(addon.chunkScore(content, query));
	}
	const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (terms.length === 0) return 0;
	const lower = content.toLowerCase();
	let hits = 0;
	for (const t of terms) {
		if (lower.includes(t)) hits++;
	}
	return hits / terms.length;
}

// ── GPU CUDA (flat contiguous buffers — zero per-row N-API copy) ─────────────

export function cosineBatchFlat(
	query: Float32Array,
	candidatesFlat: Float32Array,
	dim: number
): Float32Array {
	if (!Number.isInteger(dim) || dim <= 0) {
		throw new Error(`INVALID_DIM:${dim}`);
	}
	if (query.length !== dim) {
		throw new Error(`QUERY_DIM_MISMATCH:expected=${dim},got=${query.length}`);
	}
	if (candidatesFlat.length % dim !== 0) {
		throw new Error(`CANDIDATES_FLAT_NOT_DIVISIBLE_BY_DIM:${candidatesFlat.length}%${dim}`);
	}
	for (let j = 0; j < query.length; j++) {
		if (!Number.isFinite(query[j])) throw new Error(`NON_FINITE_QUERY_VALUE:idx=${j}`);
	}
	for (let i = 0; i < candidatesFlat.length; i++) {
		if (!Number.isFinite(candidatesFlat[i])) throw new Error(`NON_FINITE_CANDIDATE_VALUE:idx=${i}`);
	}

	const addon = loadNativeAddon();
	if (typeof addon?.cosineBatchFlat === 'function') {
		return addon.cosineBatchFlat(query, candidatesFlat, dim) as Float32Array;
	}

	const n = candidatesFlat.length / dim;
	const out = new Float32Array(n);
	let qNormSq = 0;
	for (let j = 0; j < dim; j++) qNormSq += query[j] * query[j];
	const qNorm = Math.sqrt(qNormSq);
	if (qNorm === 0) return out;

	for (let i = 0; i < n; i++) {
		const offset = i * dim;
		let dot = 0;
		let cNormSq = 0;
		for (let j = 0; j < dim; j++) {
			const c = candidatesFlat[offset + j];
			dot += query[j] * c;
			cNormSq += c * c;
		}
		const cNorm = Math.sqrt(cNormSq);
		out[i] = cNorm > 0 ? dot / (qNorm * cNorm) : 0;
	}
	return out;
}

export function graphSimilarity(vecA: Float32Array, vecB: Float32Array): number {
	if (vecA.length !== vecB.length) {
		throw new Error(`GRAPH_SIMILARITY_DIM_MISMATCH:${vecA.length}!=${vecB.length}`);
	}
	const addon = loadNativeAddon();
	if (typeof addon?.graphSimilarity === 'function') {
		return Number(addon.graphSimilarity(vecA, vecB));
	}
	return vecA.length > 0 ? cosineBatchFlat(vecA, vecB, vecA.length)[0] : 0;
}

export function kMeansCUDAFlat(
	vectorsFlat: Float32Array,
	dim: number,
	k: number,
	maxIter: number,
	leaseToken: string
): KMeansResult {
	if (!leaseToken || !leaseToken.trim()) {
		throw new Error('GPU_LEASE_TOKEN_REQUIRED:kMeansCUDAFlat');
	}
	const addon = loadNativeAddon();
	if (typeof addon?.kMeansCUDAFlat !== 'function') {
		throw new Error('CUDA_ADDON_UNAVAILABLE:kMeansCUDAFlat');
	}
	return addon.kMeansCUDAFlat(vectorsFlat, dim, k, maxIter) as KMeansResult;
}

export function pageRankCSR(
	rowPtr: Uint32Array,
	colIdx: Uint32Array,
	weights: Float32Array,
	damping: number,
	iterations: number,
	leaseToken: string
): Float32Array {
	if (!leaseToken || !leaseToken.trim()) {
		throw new Error('GPU_LEASE_TOKEN_REQUIRED:pageRankCSR');
	}
	if (rowPtr.length < 2 || colIdx.length !== weights.length) {
		throw new Error('INVALID_CSR_SHAPE');
	}
	const numNodes = rowPtr.length - 1;
	if (rowPtr[numNodes] !== colIdx.length) {
		throw new Error('INVALID_CSR_ROW_PTR_END');
	}
	const addon = loadNativeAddon();
	if (typeof addon?.pageRankCSR !== 'function') {
		throw new Error('CUDA_ADDON_UNAVAILABLE:pageRankCSR');
	}
	return addon.pageRankCSR(rowPtr, colIdx, weights, damping, iterations) as Float32Array;
}

// ── Diagnostics ──────────────────────────────────────────────────────────────

export function isSimdJsonAvailable(): boolean {
	const addon = loadNativeAddon();
	return typeof addon?.isSimdJsonAvailable === 'function' ? Boolean(addon.isSimdJsonAvailable()) : false;
}

export function isCudaAvailable(): boolean {
	const addon = loadNativeAddon();
	return typeof addon?.isCudaAvailable === 'function' ? Boolean(addon.isCudaAvailable()) : false;
}

export function getGpuDeviceInfo(): GpuDeviceInfo {
	const addon = loadNativeAddon();
	if (typeof addon?.getGpuDeviceInfo !== 'function') {
		throw new Error('CUDA_ADDON_UNAVAILABLE:getGpuDeviceInfo');
	}
	return addon.getGpuDeviceInfo() as GpuDeviceInfo;
}
