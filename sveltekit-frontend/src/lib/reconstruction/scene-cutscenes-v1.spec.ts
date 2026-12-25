import { describe, expect, it } from 'vitest';
import { createSceneDocumentV1, createSceneQualityReceiptV1, stableStringifySceneDocumentV1 } from '$lib/splat/scene-document-v1.js';
import { CUTSCENE_DEMO_CSV_V1 } from './cutscene-demo-fixture-v1.js';
import { readSceneCutscenesV1 } from './scene-cutscenes-v1.js';

const markersCsv = 'marker_id,label,description,pos,cutscene_id\ndesk,The desk,Where the file was last seen,0.6 0 0.5,missing-file\ndoor,The side door,Not written yet,2.6 0 -1.8,side-door\n';
const saved = { provenance: 'ILLUSTRATIVE' as const, markersCsv, cutscenes: [{ cutsceneId: 'missing-file', shotsCsv: CUTSCENE_DEMO_CSV_V1 }] };
const scene = (cutscenes?: unknown) => createSceneDocumentV1({
	schema: 'parent-atlas.scene-document.v1', sceneId: 'f3c63bb4-50c9-4b13-8d52-5b144de1ae15', caseId: null, status: 'FIXTURE', revision: 1,
	parentManifestSha256: null, createdAt: '2026-12-25T00:00:00.000Z', coordinateFrame: 'GLTF_Y_UP_METERS', objects: [], animations: [],
	evidenceBindings: [], assets: [], quality: createSceneQualityReceiptV1({ derivedAssetBytes: 0, triangleCount: 0, textureBytes: 0 }),
	...(cutscenes === undefined ? {} : { cutscenes })
});

describe('cutscenes saved in a scene revision (PUP-05)', () => {
	it('gives the same markers and shots after the revision is saved as JSON and read back', () => {
		const text = stableStringifySceneDocumentV1(scene(saved));
		const reopened = createSceneDocumentV1(JSON.parse(text));
		expect(stableStringifySceneDocumentV1(reopened)).toBe(text);
		expect(readSceneCutscenesV1(reopened.cutscenes!)).toEqual(readSceneCutscenesV1(saved));
		const { markers, cutscenes } = readSceneCutscenesV1(reopened.cutscenes!);
		expect(markers.map(({ marker_id, pos }) => [marker_id, pos])).toEqual([['desk', [0.6, 0, 0.5]], ['door', [2.6, 0, -1.8]]]);
		expect(cutscenes['missing-file']!.shots).toHaveLength(3);
		expect(cutscenes['side-door']).toBeUndefined();
	});
	it('leaves a scene without cutscenes with no new field, so its saved hash stays the same', () => {
		expect(stableStringifySceneDocumentV1(scene())).not.toContain('cutscenes');
	});
	it('refuses broken CSV, repeated cutscene IDs and any claim other than illustrative', () => {
		expect(() => scene({ ...saved, markersCsv: 'wrong,header\n' })).toThrow('CUTSCENE_MARKER_HEADER_INVALID');
		expect(() => scene({ ...saved, cutscenes: [{ cutsceneId: 'a', shotsCsv: 'x\n' }] })).toThrow('CUTSCENE_CSV_HEADER_INVALID');
		expect(() => scene({ ...saved, cutscenes: [saved.cutscenes[0], saved.cutscenes[0]] })).toThrow('SCENE_CUTSCENE_DUPLICATE');
		expect(() => scene({ ...saved, provenance: 'MEASURED' })).toThrow();
	});
});
