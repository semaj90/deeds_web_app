import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetchSceneRevisionV1: vi.fn() }));
vi.mock('./scene-persistence-client-v1.js', () => ({
	evidenceSceneIdV1: vi.fn(async () => 'scene-1'),
	fetchSceneRevisionV1: mocks.fetchSceneRevisionV1
}));

import { resolveSpzSourceV1 } from './spz-source-client-v1.js';

const current = `sha256:${'a'.repeat(64)}`;
const older = `sha256:${'b'.repeat(64)}`;
const saved = (sourceRevision: string) => ({
	revision: 4, manifestSha256: 'c'.repeat(64), replayed: false,
	manifest: { sceneClassification: 'SINGLE_IMAGE_HYPOTHESIS', evidenceSources: [{ evidenceId: 'e1', sourceRevision }] }
});

function server(sceneAdmitted: boolean) {
	return vi.fn(async (url: string) => {
		const scoped = url.includes('sceneId=');
		if (scoped && !sceneAdmitted) return new Response(JSON.stringify({ success: false, error: 'SCENE_ADMISSION_MANIFEST_BINDING_MISSING', asset: null }), { status: 409 });
		return new Response(JSON.stringify({
			success: true, error: null,
			asset: { sourceSha256: current, downloadUrl: '/d', pointCount: 5, byteLength: 9, admission: scoped ? 'SCENE_ADMITTED' : 'SOURCE_VERIFIED' }
		}));
	});
}
const resolve = (fetcher: ReturnType<typeof server>) => resolveSpzSourceV1({ caseId: 'c1', evidenceId: 'e1', fetcher: fetcher as unknown as typeof fetch });

describe('resolveSpzSourceV1', () => {
	beforeEach(() => mocks.fetchSceneRevisionV1.mockReset());

	it('uses the saved scene when the server admits it for the current bytes', async () => {
		mocks.fetchSceneRevisionV1.mockResolvedValue(saved(current));
		const fetcher = server(true);
		const result = await resolve(fetcher);
		expect(result.display).toMatchObject({ admission: 'SCENE_ADMITTED', label: expect.stringContaining('revision 4: hypothesis inferred from one image') });
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(fetcher.mock.calls[0][0]).toContain('sceneId=scene-1&revision=4');
	});

	it('shows a changed source as a preview and says the saved scene is not applied', async () => {
		mocks.fetchSceneRevisionV1.mockResolvedValue(saved(older));
		expect((await resolve(server(false))).display.admission).toBe('SOURCE_CHANGED_PREVIEW');
	});

	it('does not trust an admission whose source differs from the saved binding', async () => {
		mocks.fetchSceneRevisionV1.mockResolvedValue(saved(older));
		expect((await resolve(server(true))).display.admission).toBe('SOURCE_CHANGED_PREVIEW');
	});

	it('previews the verified source when no scene is saved or the saved scene cannot be read', async () => {
		mocks.fetchSceneRevisionV1.mockResolvedValue(null);
		expect(await resolve(server(true))).toMatchObject({ savedReadFailed: false, display: { admission: 'SOURCE_PREVIEW' } });
		mocks.fetchSceneRevisionV1.mockRejectedValue(new Error('down'));
		expect(await resolve(server(true))).toMatchObject({ savedReadFailed: true, display: { admission: 'SOURCE_PREVIEW' } });
	});

	it('fails when the source itself is not verified', async () => {
		mocks.fetchSceneRevisionV1.mockResolvedValue(null);
		const fetcher = vi.fn(async () => new Response(JSON.stringify({ success: false, error: 'EVIDENCE_NOT_FOUND', asset: null }), { status: 404 }));
		await expect(resolveSpzSourceV1({ caseId: 'c1', evidenceId: 'e1', fetcher: fetcher as unknown as typeof fetch })).rejects.toThrow('EVIDENCE_NOT_FOUND');
	});
});
