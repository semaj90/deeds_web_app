import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// TILE-04: without the addon, the JS path must match the native kernels, which accept bytes 1..10.
describe('NES LUT mask fallback without the native addon', () => {
	let bridge: typeof import('./simdjson-bridge.js');
	beforeAll(async () => {
		vi.stubEnv('SIMDJSON_DISABLED', '1');
		vi.resetModules();
		bridge = await import('./simdjson-bridge.js');
	});
	afterAll(() => vi.unstubAllEnvs());

	it('matches only domain bytes 1..10, in every mode', () => {
		const lut = Uint8Array.from({ length: 32 }, (_, i) => i);
		expect(bridge.isSimdJsonAvailable()).toBe(false);
		for (const mode of ['auto', 'avx2', 'scalar'] as const) {
			const result = bridge.filterNesLutMask(lut, 0xffff, mode);
			expect(result.backend).toBe('js_oracle');
			expect(Array.from(result.indices)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
		}
	});

	it('returns nothing for an empty array or an unknown-only mask', () => {
		expect(bridge.filterNesLutMask(new Uint8Array(0), 0xffff).count).toBe(0);
		expect(bridge.filterNesLutMask(Uint8Array.of(0, 1), 1).count).toBe(0);
	});

	it('refuses a forced native parse', () => {
		expect(() => bridge.fastJsonParseWithBackend('{"a":1}', { forceBackend: 'native', skipCache: true }))
			.toThrow('SIMDJSON_NATIVE_ADDON_UNAVAILABLE');
	});
});
