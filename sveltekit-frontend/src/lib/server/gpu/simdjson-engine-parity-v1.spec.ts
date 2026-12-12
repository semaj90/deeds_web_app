import { afterEach, describe, expect, it } from 'vitest';
import { clearSimdjsonCache, fastJsonParseWithBackend, isSimdJsonAvailable } from './simdjson-bridge.js';

// SIMD-AUDIT-04: V8 JSON.parse is the reference; every native difference must be a recorded contract.
const cases: Array<[string, string]> = [
	['duplicate keys', '{"a":1,"a":2}'],
	['integer beyond 2^53', '{"n":9007199254740993}'],
	['integer beyond 64 bits', '{"n":123456789012345678901234567890}'],
	['float round trip', '{"x":0.1,"y":1e-7,"z":1.7976931348623157e308}'],
	['exponent overflow', '{"x":1e400}'],
	['negative zero', '{"x":-0}'],
	['deep nesting', '['.repeat(200) + ']'.repeat(200)],
	['unicode escape and surrogate pair', '{"s":"\\u00e9\\ud83e\\uddea"}'],
	['empty object', '{}'],
	['empty document', ''],
	['trailing garbage', '{"a":1} x'],
	['lone surrogate escape', '{"s":"\\ud800"}'],
];

function run(input: string, forceBackend: 'v8' | 'native') {
	try {
		return { ok: true as const, value: JSON.stringify(fastJsonParseWithBackend(input, { forceBackend, skipCache: true }).value) };
	} catch (error) {
		return { ok: false as const, value: error instanceof Error ? error.name : 'error' };
	}
}

describe.skipIf(!isSimdJsonAvailable())('SIMD-AUDIT-04 engine parity (native vs V8 oracle)', () => {
	afterEach(() => clearSimdjsonCache());
	for (const [name, input] of cases) {
		it(name, () => {
			const v8 = run(input, 'v8');
			const native = run(input, 'native');
			// Accept/reject must agree; accepted values must be identical to V8.
			expect({ name, ok: native.ok }).toEqual({ name, ok: v8.ok });
			if (v8.ok) expect({ name, value: native.value }).toEqual({ name, value: v8.value });
		});
	}

	// Recorded contract difference: the native addon accepts a UTF-8 BOM that JSON.parse rejects.
	// The default (auto) path must keep V8 semantics, so a BOM document is rejected there.
	it('BOM prefix: forced native accepts (recorded difference); auto path rejects like V8', () => {
		const bom = '\ufeff{"a":1}';
		expect(run(bom, 'v8').ok).toBe(false);
		expect(run(bom, 'native').ok).toBe(true);
		expect(() => fastJsonParseWithBackend(bom, { skipCache: true })).toThrow();
	});
});
