/**
 * MODEL-ALIGN-AUDIT-02 regression: a WebGPU adapter with large per-buffer limits must NOT
 * admit E2B. The transformers library must not be imported and no pipeline may be created.
 * Runs under jsdom (browser-like globals); the transformers module is mocked and counted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const importCount = vi.hoisted(() => ({ n: 0 }));

vi.mock('@huggingface/transformers', () => {
	importCount.n += 1;
	return {
		env: { allowLocalModels: false, backends: { onnx: { wasm: {} } } },
		pipeline: vi.fn(async () => {
			throw new Error('pipeline must not be created when GPU memory is unverified');
		}),
	};
});

function setNavigatorGpu(value: unknown): void {
	Object.defineProperty(globalThis.navigator, 'gpu', { value, configurable: true });
}

describe('E2B browser gate (MODEL-ALIGN-AUDIT-02)', () => {
	beforeEach(() => {
		importCount.n = 0;
		vi.resetModules();
	});

	afterEach(() => {
		setNavigatorGpu(undefined);
	});

	it('refuses with GPU_MEMORY_UNVERIFIED and never imports transformers when limits are large', async () => {
		setNavigatorGpu({
			requestAdapter: async () => ({
				limits: { maxBufferSize: 8_000_000_000, maxStorageBufferBindingSize: 8_000_000_000 },
				info: { vendor: 'test', architecture: 'test', device: 'test', description: 'test' },
			}),
		});

		const { getE2bSession, getE2bLoadError, isE2bSessionReady } = await import('./session.js');

		expect(await getE2bSession()).toBeNull();
		expect(getE2bLoadError()).toBe('GPU_MEMORY_UNVERIFIED');
		expect(isE2bSessionReady()).toBe(false);
		expect(importCount.n).toBe(0);
	});

	it('refuses with WebGPU-unavailable and never imports transformers when no adapter exists', async () => {
		setNavigatorGpu({ requestAdapter: async () => null });

		const { getE2bSession, getE2bLoadError } = await import('./session.js');

		expect(await getE2bSession()).toBeNull();
		expect(getE2bLoadError()).toBe('WebGPU not available (browser too old or no GPU)');
		expect(importCount.n).toBe(0);
	});
});
