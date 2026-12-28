// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOOKS } from '$lib/courtroom/n64/retro-shader.js';
import { BACKENDS, BACKEND_IDS, WEBGPU_UNAVAILABLE, sourceFor } from './backends.js';
import { SHADERS, SHADER_IDS, lookFor, shadePixels } from './shaders.js';
import { createRendererSlot, type Running } from './slot.js';

const renderer = () => ({ dispose: vi.fn<() => void>() });

function deferred() {
	let resolve!: (value: Running) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<Running>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const options = () => ({ signal: new AbortController().signal, onError: vi.fn() });

afterEach(() => vi.unstubAllGlobals());

describe('renderer slot', () => {
	it('disposes the live renderer before the next one starts', async () => {
		const slot = createRendererSlot();
		const first = renderer();
		await slot.run(() => first);
		await slot.run(() => {
			expect(first.dispose).toHaveBeenCalledTimes(1);
			return renderer();
		});
	});

	it('disposes a start that resolves after the user switched', async () => {
		const slot = createRendererSlot();
		const slow = deferred();
		let signal!: AbortSignal;
		const stale = slot.run((s) => {
			signal = s;
			return slow.promise;
		});
		const current = renderer();
		await expect(slot.run(() => current)).resolves.toBe('live');
		expect(signal.aborted).toBe(true);

		const late = renderer();
		slow.resolve(late);
		await expect(stale).resolves.toBe('stale');
		expect(late.dispose).toHaveBeenCalledTimes(1);
		expect(current.dispose).not.toHaveBeenCalled();

		slot.stop();
		slot.stop();
		expect(current.dispose).toHaveBeenCalledTimes(1);
	});

	it('swallows a stale failure but reports a current one', async () => {
		const slot = createRendererSlot();
		const slow = deferred();
		const stale = slot.run(() => slow.promise);
		slot.stop();
		slow.reject(new Error('old'));
		await expect(stale).resolves.toBe('stale');
		await expect(
			slot.run(() => {
				throw new Error('now');
			})
		).rejects.toThrow('now');
	});
});

describe('backends', () => {
	it('lists all six with a source view', () => {
		expect(BACKEND_IDS).toEqual([
			'three',
			'webgl2',
			'webgpu',
			'canvas2d',
			'babylon',
			'playcanvas'
		]);
		for (const id of BACKEND_IDS) expect(sourceFor(id).length).toBeGreaterThan(50);
	});

	it('reads look values from LOOKS', () => {
		for (const id of SHADER_IDS) expect(lookFor(id)).toBe(LOOKS[SHADERS[id].look]);
	});

	it('says why WebGPU cannot start', async () => {
		vi.stubGlobal('navigator', {});
		expect(BACKENDS.webgpu.available()).toBe(false);
		await expect(
			Promise.resolve(BACKENDS.webgpu.start({} as HTMLCanvasElement, 'dither', options()))
		).rejects.toThrow(WEBGPU_UNAVAILABLE);

		vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => null } });
		await expect(
			Promise.resolve(BACKENDS.webgpu.start({} as HTMLCanvasElement, 'dither', options()))
		).rejects.toThrow('no GPU adapter');
	});

	it('draws with Canvas 2D and cancels its frame on dispose', async () => {
		const frames: FrameRequestCallback[] = [];
		const cancel = vi.fn();
		vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
		vi.stubGlobal('cancelAnimationFrame', cancel);
		const putImageData = vi.fn();
		const canvas = {
			width: 4,
			height: 4,
			getContext: () => ({
				createImageData: (width: number, height: number) => ({
					width,
					height,
					data: new Uint8ClampedArray(width * height * 4)
				}),
				putImageData
			})
		} as unknown as HTMLCanvasElement;

		const running = await BACKENDS.canvas2d.start(canvas, 'dither', options());
		frames[0](0);
		expect(putImageData).toHaveBeenCalledTimes(1);
		running.dispose();
		expect(cancel).toHaveBeenCalledWith(2);
	});
});

describe('shadePixels', () => {
	it.each(SHADER_IDS)('quantizes to the %s step count', (id) => {
		const { steps, dither } = lookFor(id);
		const data = new Uint8ClampedArray(64 * 64 * 4);
		shadePixels(data, 64, 64, 0, steps, dither);
		const reds = new Set(data.filter((_, i) => i % 4 === 0));
		expect(reds.size).toBe(steps);
		expect(Math.min(...reds)).toBe(0);
		expect(Math.max(...reds)).toBe(255);
		expect(data.filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
	});

	it('puts green high in the top row, matching the GL origin', () => {
		const data = new Uint8ClampedArray(8 * 8 * 4);
		shadePixels(data, 8, 8, 0, 0, 0);
		expect(data[1]).toBeGreaterThan(data[7 * 8 * 4 + 1]);
	});
});
