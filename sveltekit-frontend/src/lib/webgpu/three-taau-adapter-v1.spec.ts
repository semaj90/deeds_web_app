import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
	TAAU_OFFSCREEN_MOTION_V1,
	isCameraCutV1,
	resolveTaauCpuV1
} from './taau-scene-adapter-v1.js';
import {
	DEFAULT_TAAU_RESOLUTION_SCALE_V1,
	THREE_TAAU_ADAPTER_REVISION_V1,
	createThreeTaauPipelineAdapterV1
} from './three-taau-adapter-v1.js';

describe('three-taau-adapter-v1 (TAAU-01..TAAU-04)', () => {
	it('verifies installed three@0.186.1 exports TAAUNode, RenderPipeline, mrt, pass, output, and velocity (TAAU-01)', async () => {
		const [webgpu, tsl, taauMod] = await Promise.all([
			import('three/webgpu'),
			import('three/tsl'),
			import('three/addons/tsl/display/TAAUNode.js')
		]);
		expect(typeof (webgpu as any).RenderPipeline).toBe('function');
		expect(typeof (tsl as any).pass).toBe('function');
		expect(typeof (tsl as any).mrt).toBe('function');
		expect((tsl as any).output).toBeTruthy();
		expect((tsl as any).velocity).toBeTruthy();
		expect(typeof taauMod.taau).toBe('function');
		expect(typeof taauMod.default).toBe('function');
	});

	it('falls back cleanly to direct rendering when WebGPU is unavailable or MSAA is enabled (TAAU-03)', async () => {
		const scene = new THREE.Scene();
		const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
		const renderSpy = vi.fn();

		const webglFallback = await createThreeTaauPipelineAdapterV1({
			renderer: { isWebGPURenderer: false, render: renderSpy },
			scene,
			camera
		});
		expect(webglFallback.revision).toBe(THREE_TAAU_ADAPTER_REVISION_V1);
		expect(webglFallback.mode).toBe('fallback-direct');
		expect(webglFallback.fallbackReason).toBe('WEBGPU_UNAVAILABLE');
		webglFallback.render();
		expect(renderSpy).toHaveBeenCalledTimes(1);
		webglFallback.dispose();

		const msaaFallback = await createThreeTaauPipelineAdapterV1({
			renderer: { isWebGPURenderer: true, samples: 4, render: renderSpy },
			scene,
			camera
		});
		expect(msaaFallback.mode).toBe('fallback-direct');
		expect(msaaFallback.fallbackReason).toBe('TAAU_MSAA_UNSUPPORTED');
		msaaFallback.dispose();
	});

	it('wires WebGPU TAAU pipeline and resets temporal history on timeline scrub, Escape, and resize (TAAU-02 & TAAU-04)', async () => {
		const scene = new THREE.Scene();
		const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
		const clearViewOffsetSpy = vi.spyOn(camera, 'clearViewOffset');

		const setResolutionScale = vi.fn();
		const setMRT = vi.fn();
		const getTextureNode = vi.fn((name: string) => ({ name }));
		const passDispose = vi.fn();
		const taauSetSize = vi.fn();
		const taauDispose = vi.fn();
		const pipelineRender = vi.fn();
		const pipelineDispose = vi.fn();

		const fakeTaauNode = {
			isTAAUNode: true,
			_sampleIndex: 7,
			setSize: taauSetSize,
			dispose: taauDispose
		};

		const adapter = await createThreeTaauPipelineAdapterV1({
			renderer: { isWebGPURenderer: true, samples: 0, render: vi.fn() },
			scene,
			camera,
			modules: {
				RenderPipeline: class {
					outputNode: any = null;
					render = pipelineRender;
					dispose = pipelineDispose;
				},
				pass: () => ({ setResolutionScale, setMRT, getTextureNode, dispose: passDispose }),
				mrt: (spec) => spec,
				output: { id: 'output' },
				velocity: { id: 'velocity' },
				taau: () => fakeTaauNode
			}
		});

		expect(adapter.mode).toBe('webgpu-taau');
		expect(adapter.fallbackReason).toBeNull();
		expect(adapter.resolutionScale).toBeCloseTo(DEFAULT_TAAU_RESOLUTION_SCALE_V1, 6);
		expect(setResolutionScale).toHaveBeenCalledWith(DEFAULT_TAAU_RESOLUTION_SCALE_V1);
		expect(getTextureNode).toHaveBeenCalledWith('output');
		expect(getTextureNode).toHaveBeenCalledWith('depth');
		expect(getTextureNode).toHaveBeenCalledWith('velocity');

		adapter.render();
		expect(pipelineRender).toHaveBeenCalledTimes(1);

		adapter.resetTemporalHistory('timeline-scrub');
		expect(adapter.resetCount).toBe(1);
		expect(adapter.lastResetReason).toBe('timeline-scrub');
		expect(taauSetSize).toHaveBeenCalledWith(1, 1);
		expect(fakeTaauNode._sampleIndex).toBe(0);
		expect(clearViewOffsetSpy).toHaveBeenCalled();

		adapter.resetTemporalHistory('escape-cancel');
		expect(adapter.resetCount).toBe(2);
		expect(adapter.lastResetReason).toBe('escape-cancel');

		adapter.setResolutionScale(0.5);
		expect(adapter.resolutionScale).toBe(0.5);
		expect(adapter.lastResetReason).toBe('resize');
		expect(() => adapter.setResolutionScale(0.1)).toThrow(RangeError);

		adapter.dispose();
		expect(taauDispose).toHaveBeenCalledTimes(1);
		expect(passDispose).toHaveBeenCalledTimes(1);
		expect(pipelineDispose).toHaveBeenCalledTimes(1);
	});

	it('reprojects moving vehicle/humanoid motion vectors, rejects disoccluded history, and resets on camera cut (TAAU-05)', async () => {
		const size = { renderWidth: 4, renderHeight: 4, displayWidth: 4, displayHeight: 4 };
		const n = size.renderWidth * size.renderHeight;
		const makeSolid = (r: number, g: number, b: number) => {
			const c = new Float32Array(n * 4);
			for (let i = 0; i < n; i++) {
				c[i * 4] = r;
				c[i * 4 + 1] = g;
				c[i * 4 + 2] = b;
				c[i * 4 + 3] = 1;
			}
			return c;
		};
		const depth = new Float32Array(n).fill(0.5);

		// Frame 1: moving vehicle shifted by +1 px in X (motion = prevUV - currUV = -0.25, 0)
		const movingMotion = new Float32Array(n * 2);
		for (let i = 0; i < n; i++) movingMotion[i * 2] = -0.25;
		const prevHistory = makeSolid(0.2, 0.4, 0.8);
		const currColor = makeSolid(0.2, 0.4, 0.8);
		const reprojected = resolveTaauCpuV1(
			{ color: currColor, depth, motion: movingMotion, jitterX: 0, jitterY: 0 },
			prevHistory,
			size
		);
		// Consistent color along valid motion vector remains stable (~0.2, 0.4, 0.8) without darkening or NaN.
		expect(reprojected[4]).toBeCloseTo(0.2, 2);
		expect(reprojected[5]).toBeCloseTo(0.4, 2);
		expect(reprojected[6]).toBeCloseTo(0.8, 2);

		// Disoccluded pixel (offscreen motion = 2) rejects stale red history and takes current green sample.
		const disoccludedMotion = new Float32Array(n * 2).fill(TAAU_OFFSCREEN_MOTION_V1);
		const disoccluded = resolveTaauCpuV1(
			{ color: makeSolid(0.1, 0.9, 0.2), depth, motion: disoccludedMotion, jitterX: 0, jitterY: 0 },
			makeSolid(0.95, 0.05, 0.05),
			size
		);
		expect(disoccluded[0]).toBeCloseTo(0.1, 2);
		expect(disoccluded[1]).toBeCloseTo(0.9, 2);

		// Sudden camera cut triggers adapter resetTemporalHistory('camera-cut').
		const cut = isCameraCutV1(
			{ position: [0, 2, 5], forward: [0, 0, -1], fovDeg: 50 },
			{ position: [12, 2, 5], forward: [0, 0, -1], fovDeg: 50 }
		);
		expect(cut).toBe(true);
		const adapter = await createThreeTaauPipelineAdapterV1({
			renderer: { isWebGPURenderer: false, render: vi.fn() },
			scene: new THREE.Scene(),
			camera: new THREE.PerspectiveCamera()
		});
		if (cut) adapter.resetTemporalHistory('camera-cut');
		expect(adapter.resetCount).toBe(1);
		expect(adapter.lastResetReason).toBe('camera-cut');
		adapter.dispose();
	});
});
