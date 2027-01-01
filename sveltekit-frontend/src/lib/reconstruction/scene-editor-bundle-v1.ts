import { z } from 'zod';
import { stableStringifySceneDocumentV1 as canonical } from '../splat/scene-document-v1.js';
import { sha256Hex } from '../splat/spz-loader.js';
import { sceneAudioTrackSchemaV1 } from './scene-audio-track-v1.js';
import { sceneKeyframeAnnotationV1Schema, scenePathKeyframeV1Schema } from './scene-keyframe-annotation-v1.js';
import { readSceneV1 } from './scene-encoder-project-v1.js';

const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const keyframeDocument = z.record(z.string(), z.unknown()).superRefine((value, ctx) => {
	if (value.schema !== 'scene-encoder-keyframes-v1' || value.synthetic !== true) {
		ctx.addIssue({ code: 'custom', message: 'Expected a synthetic scene encoder keyframe document.' });
	}
	if (!Array.isArray(value.keyframes) || !Array.isArray(value.hiddenLayers)) {
		ctx.addIssue({ code: 'custom', message: 'Keyframes and hidden layers are required.' });
	}
});

export const sceneEditorAssetReferenceV1Schema = z.object({
	assetId: z.string().min(1).max(96),
	source: z.enum(['local-file', 'depth-relief']),
	format: z.enum(['glb', 'obj', 'fbx']),
	name: z.string().min(1).max(200),
	byteLength: z.number().int().positive().max(64 * 1024 * 1024),
	sha256: digest,
	placement: z.literal('fit-5-units-center-base-v1'),
	inputSha256: z.object({ rgb: digest, mask: digest, depth: digest }).strict().optional()
}).strict();

export const sceneEditorBundleV1Schema = z.object({
	schema: z.literal('atlas.scene-editor-bundle.v1'),
	authority: z.literal('LOCAL_DRAFT_ONLY'),
	scene: keyframeDocument,
	// Locked encoder project, the part that can be reopened. Absent in older bundles, so their digests are unchanged.
	project: z.object({ manifest: z.record(z.string(), z.unknown()), sha256: z.string().regex(/^(sha256:)?[0-9a-f]{64}$/) }).strict().optional(),
	audioTracks: z.array(sceneAudioTrackSchemaV1).max(8),
	annotations: z.array(sceneKeyframeAnnotationV1Schema).max(500).optional(),
	// Absent when there are none, so older bundle digests are unchanged.
	pathKeyframes: z.array(scenePathKeyframeV1Schema).max(500).optional(),
	assets: z.array(sceneEditorAssetReferenceV1Schema).max(64),
	assetBytesIncluded: z.literal(false)
}).strict().superRefine((bundle, ctx) => {
	if (new Set(bundle.assets.map((asset) => asset.assetId)).size !== bundle.assets.length) {
		ctx.addIssue({ code: 'custom', message: 'Asset IDs must be unique in this bundle.' });
	}
	const annotations = [...(bundle.annotations ?? []), ...(bundle.pathKeyframes ?? [])];
	if (new Set(annotations.map((annotation) => annotation.id)).size !== annotations.length) {
		ctx.addIssue({ code: 'custom', path: ['annotations'], message: 'Keyframe annotation IDs must be unique.' });
	}
});

export type SceneEditorAssetReferenceV1 = z.infer<typeof sceneEditorAssetReferenceV1Schema>;
export type SceneKeyframeAnnotationV1 = z.infer<typeof sceneKeyframeAnnotationV1Schema>;
export type SceneEditorBundleV1 = z.infer<typeof sceneEditorBundleV1Schema>;

export async function lockSceneEditorBundleV1(input: Omit<SceneEditorBundleV1, 'schema' | 'authority' | 'assetBytesIncluded'>) {
	const manifest = sceneEditorBundleV1Schema.parse({
		schema: 'atlas.scene-editor-bundle.v1', authority: 'LOCAL_DRAFT_ONLY', assetBytesIncluded: false, ...input
	});
	const sha256 = `sha256:${await sha256Hex(new TextEncoder().encode(canonical(manifest)))}`;
	return { manifest, sha256 };
}

export async function verifySceneEditorBundleV1(value: unknown, expectedSha256: string) {
	const manifest = sceneEditorBundleV1Schema.parse(value);
	const actual = `sha256:${await sha256Hex(new TextEncoder().encode(canonical(manifest)))}`;
	if (actual !== digest.parse(expectedSha256)) throw new Error('SCENE_EDITOR_BUNDLE_DIGEST_MISMATCH');
	return { manifest, sha256: actual };
}

const MAX_FILE_BYTES = 512 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;

/** Reopens a downloaded `.json.gz` bundle. Both the bundle digest and the project are re-verified. */
export async function readSceneEditorFileV1(file: Blob) {
	if (file.size > MAX_FILE_BYTES) throw new Error('SCENE_EDITOR_BUNDLE_TOO_LARGE');
	const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
	const decoder = new TextDecoder();
	let text = '';
	let bytes = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		bytes += value.byteLength;
		if (bytes > MAX_JSON_BYTES) {
			await reader.cancel();
			throw new Error('SCENE_EDITOR_BUNDLE_TOO_LARGE');
		}
		text += decoder.decode(value, { stream: true });
	}
	const raw = JSON.parse(text + decoder.decode());
	const { manifest } = await verifySceneEditorBundleV1(raw?.manifest, raw?.sha256);
	if (!manifest.project) throw new Error('SCENE_EDITOR_BUNDLE_HAS_NO_PROJECT');
	return { manifest, settings: await readSceneV1(JSON.stringify(manifest.project)) };
}
