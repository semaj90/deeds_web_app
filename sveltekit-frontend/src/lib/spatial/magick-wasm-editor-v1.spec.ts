import { describe, expect, it, vi } from 'vitest';
import {
	MAGICK_MAX_INPUT_BYTES_V1,
	MAGICK_WASM_EDITOR_REVISION_V1,
	applyMagickDerivativeEditV1,
	validateMagickInputV1
} from './magick-wasm-editor-v1.js';

describe('magick-wasm-editor-v1', () => {
	it('enforces bounded input bytes and strict recipe validation', async () => {
		expect(() => validateMagickInputV1(new Uint8Array(0))).toThrow('MAGICK_WASM_EMPTY_INPUT');
		expect(() => validateMagickInputV1(new Uint8Array(MAGICK_MAX_INPUT_BYTES_V1 + 1))).toThrow(
			'MAGICK_WASM_INPUT_TOO_LARGE'
		);
		await expect(
			applyMagickDerivativeEditV1(new Uint8Array([1, 2, 3]), { width: 9999 }, async () => new Uint8Array([1]))
		).rejects.toThrow();
	});

	it('tags outputs as DERIVATIVE_EDIT_ONLY and forwards validated recipe options', async () => {
		const runner = vi.fn(async (input: Uint8Array) => new Uint8Array([...input, 42]));
		const res = await applyMagickDerivativeEditV1(
			new Uint8Array([10, 20, 30]),
			{ width: 128, height: 128, filter: 'point', posterizeLevels: 8, format: 'webp' },
			runner
		);
		expect(runner).toHaveBeenCalledTimes(1);
		expect(res.revision).toBe(MAGICK_WASM_EDITOR_REVISION_V1);
		expect(res.provenance).toBe('DERIVATIVE_EDIT_ONLY');
		expect(res.format).toBe('webp');
		expect(res.inputBytes).toBe(3);
		expect(res.outputBytes).toBe(4);
		expect(res.recipe).toEqual({
			width: 128,
			height: 128,
			filter: 'point',
			posterizeLevels: 8,
			format: 'webp'
		});
	});
});
