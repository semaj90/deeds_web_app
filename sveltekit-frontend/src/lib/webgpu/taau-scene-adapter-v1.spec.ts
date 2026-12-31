import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { haltonJitter2DV1 } from './taau-resolve-v1.js';
import { applyTaauJitterToCameraV1 } from './taau-mesh-gbuffer-v1.js';
import {
	createTaauUpscalerV1,
	isCameraCutV1,
	isTaauShortcutV1,
	resolveTaauCpuV1,
	type TaauFrameV1
} from './taau-scene-adapter-v1.js';
import { backgroundMotionV1, glReadbackToTaauFrameV1 } from './taau-three-capture-v1.js';

const size = { renderWidth: 16, renderHeight: 16, displayWidth: 32, displayHeight: 32 };

/** A slanted black/white edge, sampled at pixel centre + jitter (top-down). */
const edge = (x: number, y: number) => (x + 0.37 * y > 0.63 ? 1 : 0);
function edgeFrame(jitterX: number, jitterY: number): TaauFrameV1 {
	const n = size.renderWidth * size.renderHeight;
	const color = new Float32Array(n * 4);
	for (let i = 0; i < n; i++) {
		const x = ((i % size.renderWidth) + 0.5 + jitterX) / size.renderWidth;
		const y = (Math.floor(i / size.renderWidth) + 0.5 + jitterY) / size.renderHeight;
		color.fill(edge(x, y), i * 4, i * 4 + 3);
	}
	return { color, depth: new Float32Array(n), motion: new Float32Array(n * 2), jitterX, jitterY };
}

/** Error against a 4x4 supersampled truth. */
function error(image: Float32Array) {
	let sum = 0;
	for (let y = 0; y < size.displayHeight; y++) {
		for (let x = 0; x < size.displayWidth; x++) {
			let truth = 0;
			for (let s = 0; s < 16; s++) {
				truth += edge((x + ((s % 4) + 0.5) / 4) / size.displayWidth, (y + (Math.floor(s / 4) + 0.5) / 4) / size.displayHeight);
			}
			sum += Math.abs(image[(y * size.displayWidth + x) * 4] - truth / 16);
		}
	}
	return sum / (size.displayWidth * size.displayHeight);
}

function accumulate(signY: number) {
	let history: Float32Array | null = null;
	for (let i = 0; i < 48; i++) {
		const { jitterX, jitterY } = haltonJitter2DV1(i);
		const frame = edgeFrame(jitterX, jitterY);
		history = resolveTaauCpuV1({ ...frame, jitterY: jitterY * signY }, history, size);
	}
	return history!;
}

describe('TAAU CPU reference', () => {
	it('accumulates jittered samples closer to the truth than one frame, with the stated jitter sign', () => {
		const single = resolveTaauCpuV1(edgeFrame(0, 0), null, size);
		const right = error(accumulate(1));
		expect(right).toBeLessThan(error(single));
		expect(right).toBeLessThan(error(accumulate(-1)));
	});

	it('ignores history that reprojects off screen', () => {
		const frame = edgeFrame(0, 0);
		frame.motion.fill(2);
		const junk = new Float32Array(32 * 32 * 4).fill(0.5);
		expect(resolveTaauCpuV1(frame, junk, size)).toEqual(resolveTaauCpuV1(frame, null, size));
	});

	it('rejects wrong buffer lengths', () => {
		expect(() => resolveTaauCpuV1({ ...edgeFrame(0, 0), depth: new Float32Array(3) }, null, size)).toThrow(
			'TAAU_DEPTH_LENGTH'
		);
	});
});

describe('camera cuts and shortcut', () => {
	const base = { position: [0, 2, 5], forward: [0, 0, -1], fovDeg: 45 } as const;
	it('keeps history for small moves only', () => {
		expect(isCameraCutV1(null, base)).toBe(true);
		expect(isCameraCutV1(base, { ...base, position: [0.2, 2, 5] })).toBe(false);
		expect(isCameraCutV1(base, { ...base, position: [9, 2, 5] })).toBe(true);
		expect(isCameraCutV1(base, { ...base, forward: [1, 0, 0] })).toBe(true);
		expect(isCameraCutV1(base, { ...base, fovDeg: 60 })).toBe(true);
	});

	it('does not fire in text entry or with modifiers', () => {
		expect(isTaauShortcutV1({ key: 'U', target: { tagName: 'BODY' } })).toBe(true);
		for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
			expect(isTaauShortcutV1({ key: 'u', target: { tagName } })).toBe(false);
		}
		expect(isTaauShortcutV1({ key: 'u', target: { isContentEditable: true } })).toBe(false);
		expect(isTaauShortcutV1({ key: 'u', ctrlKey: true })).toBe(false);
		expect(isTaauShortcutV1({ key: 'x' })).toBe(false);
	});
});

describe('Three.js conventions', () => {
	it('matches the camera jitter after the row flip', () => {
		const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
		const project = () => {
			const p = new THREE.Vector3(0.3, 0.4, -4).applyMatrix4(camera.projectionMatrix);
			return [((p.x + 1) / 2) * 64, ((1 - p.y) / 2) * 64]; // top-down pixels
		};
		const still = project();
		const base = camera.projectionMatrix.elements.slice();
		const { jitterX, jitterY } = applyTaauJitterToCameraV1(camera, base, 3, 64, 64);
		const moved = project();
		const blank = new Float32Array(4);
		const frame = glReadbackToTaauFrameV1({
			width: 1,
			height: 1,
			color: blank,
			gbuffer: blank,
			jitterX,
			jitterY,
			background: () => [0.1, 0.2]
		});
		// Pixel centre i + 0.5 shows the unjittered scene at i + 0.5 + jitter.
		expect(still[0] - moved[0]).toBeCloseTo(frame.jitterX, 6);
		expect(still[1] - moved[1]).toBeCloseTo(frame.jitterY, 6);
		expect(Array.from(frame.motion)).toEqual([expect.closeTo(0.1, 6), expect.closeTo(-0.2, 6)]);
	});

	it('gives the sky no motion for a still camera and ignores translation', () => {
		const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
		const viewProj = () => {
			camera.updateMatrixWorld();
			return new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
		};
		const before = viewProj();
		camera.position.set(1, 0, 0);
		const after = viewProj();
		expect(backgroundMotionV1(0.5, 0.5, after.clone().invert(), before)[0]).toBeCloseTo(0, 5);
		camera.rotation.y = -0.05; // turn right: the previous position of a sky pixel is further right
		expect(backgroundMotionV1(0.5, 0.5, viewProj().invert(), after)[0]).toBeGreaterThan(0.01);
	});
});

describe('upscaler', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('says why it is unavailable', async () => {
		expect(await createTaauUpscalerV1(size, undefined)).toEqual({
			ok: false,
			reason: expect.stringContaining('no WebGPU')
		});
		const noAdapter = { requestAdapter: async () => null } as unknown as GPU;
		expect((await createTaauUpscalerV1(size, noAdapter)).ok).toBe(false);
	});

	it('forces off-screen motion on the first frame and after reset (fake device)', async () => {
		const flags = new Proxy({}, { get: () => 1 });
		for (const name of ['GPUTextureUsage', 'GPUBufferUsage', 'GPUMapMode']) vi.stubGlobal(name, flags);
		const motionWrites: number[] = [];
		const anything = (): unknown =>
			new Proxy(function () {}, {
				get: (_t, key) => (key === 'then' ? undefined : anything()),
				apply: () => anything()
			});
		const device = {
			...Object.fromEntries(
				['createShaderModule', 'createComputePipeline', 'createTexture', 'createSampler', 'createBindGroup', 'createCommandEncoder', 'pushErrorScope', 'destroy'].map((k) => [k, anything()])
			),
			popErrorScope: async () => null,
			createBuffer: () => ({
				mapAsync: async () => {},
				getMappedRange: () => new ArrayBuffer(256 * 32),
				unmap: () => {}
			}),
			queue: {
				writeBuffer: () => {},
				submit: () => {},
				writeTexture: (_d: unknown, data: Float32Array, layout: { bytesPerRow: number }) => {
					if (layout.bytesPerRow === size.renderWidth * 8) motionWrites.push(data[0]);
				}
			}
		};
		const gpu = { requestAdapter: async () => ({ requestDevice: async () => device }) } as unknown as GPU;
		const made = await createTaauUpscalerV1(size, gpu);
		if (!made.ok) throw new Error(made.reason);
		const frame = edgeFrame(0, 0);
		await made.upscaler.resolve(frame);
		await made.upscaler.resolve(frame);
		made.upscaler.reset();
		await made.upscaler.resolve(frame);
		expect(motionWrites).toEqual([2, 0, 2]);
	});
});
