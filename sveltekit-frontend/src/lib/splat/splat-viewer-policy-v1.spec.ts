import { describe, expect, it } from 'vitest';
import { decideSplatViewerV1, describeSplatDisplayV1, SPLAT_VIEWER_MAX_POINTS_V1 } from './splat-viewer-policy-v1.js';

const all = { webgpu: true, webgl2: true, worker: true };

describe('decideSplatViewerV1', () => {
	it('prefers WebGPU and falls back to WebGL2', () => {
		expect(decideSplatViewerV1(all)).toMatchObject({ kind: 'RENDER', backend: 'WEBGPU' });
		expect(decideSplatViewerV1({ ...all, webgpu: false })).toMatchObject({ kind: 'RENDER', backend: 'WEBGL2' });
	});

	it('reports why the viewer cannot run', () => {
		expect(decideSplatViewerV1({ webgpu: false, webgl2: false, worker: true })).toMatchObject({ code: 'NO_GPU_BACKEND' });
		expect(decideSplatViewerV1({ ...all, worker: false })).toMatchObject({ code: 'WORKER_UNAVAILABLE' });
	});

	it('applies the lower point cap on WebGL2, inclusive of the cap itself', () => {
		const points = SPLAT_VIEWER_MAX_POINTS_V1.WEBGL2;
		const webgl2 = { ...all, webgpu: false };
		expect(decideSplatViewerV1(webgl2, points).kind).toBe('RENDER');
		expect(decideSplatViewerV1(webgl2, points + 1)).toMatchObject({ code: 'POINT_LIMIT_EXCEEDED' });
		expect(decideSplatViewerV1(all, points + 1).kind).toBe('RENDER');
	});
});

describe('describeSplatDisplayV1', () => {
	it('never lets a source preview inherit a measured classification', () => {
		for (const admission of ['SOURCE_PREVIEW', 'SOURCE_CHANGED_PREVIEW'] as const) {
			expect(describeSplatDisplayV1({ admission, classification: 'MEASURED_MULTI_IMAGE' }).label).not.toContain('measured from');
		}
	});

	it('labels admitted scenes with their classification and treats a missing one as unclassified', () => {
		expect(describeSplatDisplayV1({ admission: 'SCENE_ADMITTED', sceneRevision: 3, classification: 'SINGLE_IMAGE_HYPOTHESIS' }).label)
			.toBe('Saved scene revision 3: hypothesis inferred from one image, not measured.');
		expect(describeSplatDisplayV1({ admission: 'SCENE_ADMITTED', sceneRevision: 3 }).label).toContain('not a measured reconstruction');
	});
});
