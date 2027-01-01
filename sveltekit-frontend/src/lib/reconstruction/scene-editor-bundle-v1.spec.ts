// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { lockSceneEditorBundleV1, readSceneEditorFileV1, verifySceneEditorBundleV1 } from './scene-editor-bundle-v1.js';
import { gzipJsonV1 } from './scene-encoder-keyframes-v1.js';
import { initialEncoderSettingsV1, lockSceneV1 } from './scene-encoder-project-v1.js';

const scene = {
	schema: 'scene-encoder-keyframes-v1', synthetic: true, notice: 'Demonstrative reconstruction — not original footage',
	units: 'synthetic scene units (not measured)', fps: 30, durationMs: 8000, easing: 'linear', keyframes: [], actions: [], hiddenLayers: []
};
const audio = {
	ref: 'ambience.wav', sha256: `sha256:${'a'.repeat(64)}`, inMs: 0, outMs: 1000, offsetMs: 0,
	gain: 1, fadeInMs: 100, fadeOutMs: 100
};
const asset = {
	assetId: 'mesh-1', source: 'local-file' as const, format: 'glb' as const, name: 'prop.glb', byteLength: 1024,
	sha256: `sha256:${'b'.repeat(64)}`, placement: 'fit-5-units-center-base-v1' as const
};
const annotation = {
	id: 'bf353017-e13f-4c6a-8e31-659dfc5a6ac3', framePtsUs: 1_000_000, xNorm: 0.42, yNorm: 0.58,
	who: 'unknown actor', what: 'Synthetic blockout actor appears in frame', why: 'visual context only',
	how: 'placed by the local scene editor', status: 'LOCAL_DRAFT_ONLY' as const
};

describe('scene editor bundle v1', () => {
	it('reopens a downloaded file with the same project hash and rejects unusable ones', async () => {
		const settings = { ...initialEncoderSettingsV1(), frame: 12, durationMs: 10_000, fps: 24 as const };
		const project = await lockSceneV1(settings);
		const file = async (value: unknown) => (await gzipJsonV1(value)).blob;

		const opened = await readSceneEditorFileV1(await file(await lockSceneEditorBundleV1({ scene, project, audioTracks: [audio], assets: [asset] })));
		expect(opened.settings).toMatchObject({ frame: 12, durationMs: 10_000, fps: 24 });
		expect((await lockSceneV1(opened.settings)).sha256).toBe(project.sha256);

		const old = await lockSceneEditorBundleV1({ scene, audioTracks: [], assets: [] });
		await expect(readSceneEditorFileV1(await file(old))).rejects.toThrow('HAS_NO_PROJECT');
		// A bundle re-hashed around an altered project still fails the project's own check.
		const forged = await lockSceneEditorBundleV1({ scene, project: { ...project, manifest: { ...project.manifest, calibrated: true } }, audioTracks: [], assets: [] });
		await expect(readSceneEditorFileV1(await file(forged))).rejects.toThrow('integrity or provenance');
	});

	it('locks and verifies scene, audio edit settings, and local asset references', async () => {
		const locked = await lockSceneEditorBundleV1({ scene, audioTracks: [audio], assets: [asset], annotations: [annotation] });
		expect(locked.manifest.assetBytesIncluded).toBe(false);
		expect(locked.manifest.audioTracks[0]?.fadeInMs).toBe(100);
		expect(locked.manifest.annotations?.[0]).toEqual(annotation);
		expect((await verifySceneEditorBundleV1(locked.manifest, locked.sha256)).sha256).toBe(locked.sha256);
	});

	it('rejects tampering, duplicate asset identities, and invalid fade ranges', async () => {
		const locked = await lockSceneEditorBundleV1({ scene, audioTracks: [audio], assets: [asset] });
		await expect(verifySceneEditorBundleV1({ ...locked.manifest, assets: [] }, locked.sha256)).rejects.toThrow('SCENE_EDITOR_BUNDLE_DIGEST_MISMATCH');
		expect((await lockSceneEditorBundleV1({ scene, audioTracks: [audio, audio], assets: [] })).manifest.audioTracks).toHaveLength(2);
		await expect(lockSceneEditorBundleV1({ scene, audioTracks: [{ ...audio, fadeInMs: 600, fadeOutMs: 500 }], assets: [] })).rejects.toThrow();
		await expect(lockSceneEditorBundleV1({ scene, audioTracks: [], assets: [asset, asset] })).rejects.toThrow();
		await expect(lockSceneEditorBundleV1({ scene, audioTracks: [], assets: [], annotations: [annotation, annotation] })).rejects.toThrow();
		const annotationBundle = await lockSceneEditorBundleV1({ scene, audioTracks: [], assets: [], annotations: [annotation] });
		await expect(verifySceneEditorBundleV1({ ...annotationBundle.manifest, annotations: [{ ...annotation, xNorm: 2 }] }, annotationBundle.sha256)).rejects.toThrow();
	});
});
