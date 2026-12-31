import { describe, expect, it } from 'vitest';
import {
	RENDER_FEATURE_V1,
	createRenderCommandV1,
	defaultRenderSettingsV1,
	resolveRenderSettingsV1,
	type RenderCapabilitiesV1
} from './scene-render-contract-v1.js';

const all: RenderCapabilitiesV1 = {
	rayTraceUnavailable: null,
	taauUnavailable: null,
	taauAcceptsRayFrames: false
};

describe('scene render contract', () => {
	it('defaults to N64 and TAAU on, ray tracing off', () => {
		expect(defaultRenderSettingsV1()).toMatchObject({ n64Textures: true, taauUpscale: true, rayTraced: false });
		const resolved = resolveRenderSettingsV1({}, all);
		expect(resolved.appliedMask).toBe(RENDER_FEATURE_V1.n64Textures | RENDER_FEATURE_V1.taauUpscale);
		expect(resolved.fallbacks).toEqual([]);
	});

	it('records requested and applied features with reasons', () => {
		const resolved = resolveRenderSettingsV1(
			{ rayTraced: true, ambientOcclusion: true },
			{ ...all, rayTraceUnavailable: 'no worker', taauUnavailable: 'no WebGPU' }
		);
		expect(resolved.requested.rayTraced).toBe(true);
		expect(resolved.applied).toMatchObject({ rayTraced: false, taauUpscale: false, ambientOcclusion: false, shadows: false });
		expect(resolved.fallbacks.map((f) => f.reason)).toEqual(['no worker', 'no WebGPU']);
		expect(resolved.appliedMask).toBe(RENDER_FEATURE_V1.n64Textures);
	});

	it('drops TAAU for ray traced frames that lack G-buffer inputs', () => {
		const resolved = resolveRenderSettingsV1({ rayTraced: true }, all);
		expect(resolved.applied).toMatchObject({ rayTraced: true, taauUpscale: false, shadows: true });
		expect(resolved.fallbacks).toHaveLength(1);
		expect(
			resolveRenderSettingsV1({ rayTraced: true }, { ...all, taauAcceptsRayFrames: true }).applied.taauUpscale
		).toBe(true);
	});

	it('accepts the two commands for 8 to 20 second clips only', () => {
		const clip = { sceneRevision: 'rev-1', durationMs: 8000, fps: 30, settings: {} };
		expect(createRenderCommandV1({ type: 'EXPORT_MP4', ...clip }).settings.rayTraced).toBe(false);
		expect(createRenderCommandV1({ type: 'EXPORT_MP4', ...clip, durationMs: 20000 }).durationMs).toBe(20000);
		expect(createRenderCommandV1({ type: 'UPSCALE_PREVIEW', frame: 239, ...clip }).type).toBe('UPSCALE_PREVIEW');
		for (const bad of [{ durationMs: 7000 }, { durationMs: 21000 }, { fps: 25 }, { type: 'EXPORT_GIF' }]) {
			expect(() => createRenderCommandV1({ type: 'EXPORT_MP4', ...clip, ...bad })).toThrow();
		}
		expect(() => createRenderCommandV1({ type: 'UPSCALE_PREVIEW', frame: 240, ...clip })).toThrow();
	});
});
