import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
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
});
