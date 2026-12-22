import { afterEach, describe, expect, it } from 'vitest';
import {
	clearSimdjsonCache,
	fastJsonParse,
	fastJsonParseWithBackend,
	fastJsonToCSR,
	fastJsonValidate,
	fastJsonValidateAstSpans,
	getSimdStats,
	getSimdjsonBackend,
	getSimdjsonCacheStats,
	isSimdJsonAvailable,
} from './simdjson-bridge.js';

describe('simdjson bridge parse cache', () => {
	afterEach(() => clearSimdjsonCache());

	it('does not reuse a sampled-hash cache entry for different JSON input', () => {
		const firstInput = JSON.stringify({ payload: 'a'.repeat(1024) });
		const changedOffset = 65;
		const secondInput = `${firstInput.slice(0, changedOffset)}b${firstInput.slice(changedOffset + 1)}`;

		const firstResult = fastJsonParseWithBackend<{ payload: string }>(firstInput);
		const secondResult = fastJsonParseWithBackend<{ payload: string }>(secondInput);

		expect(secondResult.backend).not.toBe('CACHE');
		expect(secondResult.value).toEqual(JSON.parse(secondInput));
		expect(secondResult.value).not.toEqual(firstResult.value);
	});

	it('reuses the cache entry for identical JSON input and differentiates distinct payloads under SHA-256', () => {
		const firstInput = JSON.stringify({ payload: 'a'.repeat(1024) });
		const secondInput = `${firstInput.slice(0, 65)}b${firstInput.slice(66)}`;

		const firstResult = fastJsonParseWithBackend(firstInput);
		const firstStats = getSimdjsonCacheStats();
		expect(firstStats.entries).toBe(1);

		// Re-parsing firstInput hits cache (no new entry)
		const cachedResult = fastJsonParseWithBackend(firstInput);
		expect(cachedResult.backend).toBe('CACHE');
		expect(getSimdjsonCacheStats().entries).toBe(1);

		// Parsing secondInput creates a second distinct entry under SHA-256
		const secondResult = fastJsonParseWithBackend(secondInput);
		expect(secondResult.backend).not.toBe('CACHE');
		const secondStats = getSimdjsonCacheStats();
		expect(secondStats.entries).toBe(2);
		expect(secondStats.budgetUsedBytes).toBeGreaterThan(firstStats.budgetUsedBytes);
	});

	it('matches JSON.parse for multiline JSON containing Unicode and counts UTF-8 bytes', () => {
		const payload = JSON.stringify({ text: 'π😀'.repeat(400), records: [{ ok: true }, { ok: false }] }, null, 2);
		const before = getSimdStats().totalBytesParsed;
		const result = fastJsonParseWithBackend<Record<string, unknown>>(payload);

		expect(result.value).toEqual(JSON.parse(payload));
		expect(getSimdStats().totalBytesParsed - before).toBe(Buffer.byteLength(payload, 'utf8'));
		if (process.env.SIMDJSON_REQUIRE_NATIVE === '1') {
			expect(result.backend).toBe('SIMDJSON_NAPI');
		}
	});

	it('parses newline-delimited JSON records independently and rejects malformed records', () => {
		const lines = [
			JSON.stringify({ id: 1, text: 'π😀' }),
			JSON.stringify({ id: 2, text: 'line\nvalue' }),
		];
		const payload = `${lines.join('\n')}\n`;
		const parsed = payload.trimEnd().split('\n').map((line) => fastJsonParse(line));

		expect(parsed).toEqual(lines.map((line) => JSON.parse(line)));
		expect(() => fastJsonParse('{"id":3,}')).toThrow();
		expect(fastJsonValidate('{"id":3,}')).toBe(false);
	});

	it('counts native parse failures before falling back to V8 when the addon is available', () => {
		if (!isSimdJsonAvailable()) return;

		clearSimdjsonCache();
		const before = getSimdStats().nativeParseErrors;
		const malformedLargeJson = `{"payload":"${'x'.repeat(1100)}",}`;

		expect(() => fastJsonParseWithBackend(malformedLargeJson)).toThrow();
		expect(getSimdStats().nativeParseErrors - before).toBe(1);
	});

	it('enforces the input cap in UTF-8 bytes, not UTF-16 code units', () => {
		const payload = '\u0800'.repeat(Math.floor((64 * 1024 * 1024) / 3) + 1);

		expect(payload.length).toBeLessThan(64 * 1024 * 1024);
		expect(Buffer.byteLength(payload, 'utf8')).toBeGreaterThan(64 * 1024 * 1024);
		expect(() => fastJsonParseWithBackend(payload)).toThrow(RangeError);
	});

	it('exposes runtime-dispatch SIMD backend, fastJsonToCSR, and fastJsonValidateAstSpans', () => {
		if (!isSimdJsonAvailable()) return;
		const backend = getSimdjsonBackend();
		expect(backend).toMatch(/icelake|haswell|westmere|fallback/i);

		const csr = fastJsonToCSR(JSON.stringify({ edges: [[0, 1, 0.9], [1, 2, 0.55], [0, 2, 0.25]] }));
		expect(csr).not.toBeNull();
		expect(csr?.numNodes).toBe(3);
		expect(csr?.numEdges).toBe(3);
		expect(Array.from(csr!.rowPtr)).toEqual([0, 2, 3, 3]);
		expect(Array.from(csr!.colIndices)).toEqual([1, 2, 2]);
		expect(csr?.edgeWeights?.length).toBe(3);

		// Object-shaped edges must be refused (null), never silently dropped to numEdges: 0
		expect(fastJsonToCSR(JSON.stringify({ edges: [{ src: 0, dst: 1 }] }))).toBeNull();

		// Valid [u, v] 2-tuples receive default weight 1.0
		const twoTuple = fastJsonToCSR(JSON.stringify({ edges: [[0, 1], [1, 2]] }));
		expect(twoTuple).not.toBeNull();
		expect(twoTuple?.numNodes).toBe(3);
		expect(twoTuple?.numEdges).toBe(2);
		expect(Array.from(twoTuple!.edgeWeights!)).toEqual([1, 1]);

		// Valid empty graph returns explicit empty CSR (distinct from malformed null)
		const empty = fastJsonToCSR(JSON.stringify({ numNodes: 2, edges: [] }));
		expect(empty).not.toBeNull();
		expect(empty?.numNodes).toBe(2);
		expect(empty?.numEdges).toBe(0);
		expect(empty?.rowPtr).toBeInstanceOf(Int32Array);
		expect(empty?.colIndices).toBeInstanceOf(Int32Array);
		expect(Array.from(empty!.rowPtr)).toEqual([0, 0, 0]);

		// Negative, fractional, out-of-range ordinals, non-finite weights, and malformed graphs are refused
		expect(fastJsonToCSR(JSON.stringify({ edges: [[-1, 1, 1]] }))).toBeNull();
		expect(fastJsonToCSR(JSON.stringify({ edges: [[0.5, 1, 1]] }))).toBeNull();
		expect(fastJsonToCSR(JSON.stringify({ numNodes: 2, edges: [[0, 2, 1]] }))).toBeNull();
		expect(fastJsonToCSR('{"edges":[[0,1,NaN]]}')).toBeNull();
		expect(fastJsonToCSR('{"edges":[[0,1,Infinity]]}')).toBeNull();
		expect(fastJsonToCSR(JSON.stringify({ edges: 'not-an-array' }))).toBeNull();
		expect(fastJsonToCSR(JSON.stringify({ edges: [[0]] }))).toBeNull();

		// Explicit duplicate-edge policies ('first' default vs 'sum')
		const dupFirst = fastJsonToCSR(JSON.stringify({ edges: [[0, 1, 0.25], [0, 1, 0.75]] }));
		expect(dupFirst?.numEdges).toBe(1);
		expect(dupFirst?.edgeWeights?.[0]).toBeCloseTo(0.25, 5);
		const dupSum = fastJsonToCSR(JSON.stringify({ edges: [[0, 1, 0.25], [0, 1, 0.75]] }), { dedupePolicy: 'sum' });
		expect(dupSum?.numEdges).toBe(1);
		expect(dupSum?.edgeWeights?.[0]).toBeCloseTo(1.0, 5);

		const source = Buffer.from('export function foo() { return 1; }', 'utf8');
		expect(fastJsonValidateAstSpans(new Uint32Array([0, 6, 7, 15]), source)).toBe(true);
		expect(fastJsonValidateAstSpans(new Uint32Array([0, 6, 7]), source)).toBe(false);
		expect(fastJsonValidateAstSpans(new Uint32Array([0, 999]), source)).toBe(false);
	});
});
