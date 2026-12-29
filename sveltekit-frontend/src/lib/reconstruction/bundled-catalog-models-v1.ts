/**
 * Verified read-only manifest of compact bundled `.glb` and `.obj` models under
 * `sveltekit-frontend/static/` for quick inspection in `CatalogMiniPreview3D.svelte`.
 * All entries are illustrative/demo meshes — never case evidence or measured scene data.
 */
import { BUNDLED_ACTOR_MODEL_V1 } from './bundled-scene-model-v1.js';

export type BundledCatalogModelFormatV1 = 'glb' | 'obj';
export type BundledCatalogModelCategoryV1 = 'primitives' | 'characters' | 'faces' | 'courtroom' | 'demos' | 'lod';

export interface BundledCatalogModelLodTierV1 {
	readonly id: string;
	readonly tier: 'NEAR' | 'MID' | 'FAR' | 'IMPOSTOR';
	readonly tris: number;
	readonly bytes: number;
	readonly url: string;
	readonly distanceM: number;
	readonly hysteresis: number;
	readonly remeshVoxel?: boolean;
}

export interface BundledCatalogModelV1 {
	readonly id: string;
	readonly label: string;
	readonly format: BundledCatalogModelFormatV1;
	readonly url: string;
	readonly bytes: number;
	readonly category: BundledCatalogModelCategoryV1;
	readonly lodManifest?: readonly BundledCatalogModelLodTierV1[];
}

export const JESTER_LOD_MANIFEST_V1: readonly BundledCatalogModelLodTierV1[] = Object.freeze([
	{
		id: 'jester-lod0-near',
		tier: 'NEAR',
		tris: 1099,
		bytes: 79784,
		url: '/models/lod-demo/jester-lod0.glb',
		distanceM: 0,
		hysteresis: 0.1
	},
	{
		id: 'jester-lod1-mid',
		tier: 'MID',
		tris: 400,
		bytes: 37536,
		url: '/models/lod-demo/jester-lod1.glb',
		distanceM: 12,
		hysteresis: 0.1
	},
	{
		id: 'jester-lod2-far',
		tier: 'FAR',
		tris: 218,
		bytes: 18096,
		url: '/models/lod-demo/jester-lod2.glb',
		distanceM: 28,
		hysteresis: 0.1,
		remeshVoxel: true
	}
]);

export const BUNDLED_CATALOG_MODELS_V1: readonly BundledCatalogModelV1[] = Object.freeze([
	{
		id: 'crime-scene-primitives-v1',
		label: 'Crime Scene Primitives',
		format: 'glb',
		url: '/models/crime-scene-primitives-v1.glb',
		bytes: 16044,
		category: 'primitives'
	},
	{
		id: 'detective-actor-v1',
		label: 'Detective Actor v1',
		format: 'glb',
		url: BUNDLED_ACTOR_MODEL_V1.url,
		bytes: 167084,
		category: 'characters'
	},
	{
		id: 'n64-toy',
		label: 'N64 Toy',
		format: 'glb',
		url: '/models/n64-toy.glb',
		bytes: 37652,
		category: 'characters'
	},
	{
		id: 'retro-scout',
		label: 'Retro Scout',
		format: 'glb',
		url: '/models/retro-scout.glb',
		bytes: 115408,
		category: 'characters'
	},
	{
		id: 'rubber-hose-actor-v1',
		label: 'Rubber Hose Actor v1',
		format: 'glb',
		url: '/models/rubber-hose-actor-v1.glb',
		bytes: 344252,
		category: 'characters'
	},
	{
		id: 'face-primitive-neutral',
		label: 'Face Primitive (Neutral)',
		format: 'glb',
		url: '/models/parent-atlas-face-primitives/neutral.glb',
		bytes: 22588,
		category: 'faces'
	},
	{
		id: 'face-primitive-feminine',
		label: 'Face Primitive (Feminine)',
		format: 'glb',
		url: '/models/parent-atlas-face-primitives/feminine.glb',
		bytes: 22588,
		category: 'faces'
	},
	{
		id: 'face-primitive-masculine',
		label: 'Face Primitive (Masculine)',
		format: 'glb',
		url: '/models/parent-atlas-face-primitives/masculine.glb',
		bytes: 22588,
		category: 'faces'
	},
	{
		id: 'half-angel-half-demon-jester-obj',
		label: 'Courtroom Jester (.obj)',
		format: 'obj',
		url: '/models/courtroom/half_angel_half_demon_jester.obj',
		bytes: 1012860,
		category: 'courtroom'
	},
	{
		id: 'jester-accessories-v1-obj',
		label: 'Jester Accessories (.obj)',
		format: 'obj',
		url: '/models/courtroom/jester_accessories_v1.obj',
		bytes: 1034856,
		category: 'courtroom'
	},
	{
		id: 'detective-lowpoly-sample',
		label: 'Detective Lowpoly Sample',
		format: 'glb',
		url: '/demos/east-quay-bank-case-v1/examples/detective-lowpoly-sample.glb',
		bytes: 42096,
		category: 'demos'
	},
	{
		id: 'neutral-contour-placeholder',
		label: 'Neutral Contour Placeholder',
		format: 'glb',
		url: '/demos/morrow-bay-case-scene-e2e-01b/assets/neutral-contour-placeholder.glb',
		bytes: 6476,
		category: 'demos'
	},
	{
		id: 'jester-lod0-near',
		label: 'Jester LOD0 NEAR (1,099t)',
		format: 'glb',
		url: '/models/lod-demo/jester-lod0.glb',
		bytes: 79784,
		category: 'lod',
		lodManifest: JESTER_LOD_MANIFEST_V1
	},
	{
		id: 'jester-lod1-mid',
		label: 'Jester LOD1 MID (400t)',
		format: 'glb',
		url: '/models/lod-demo/jester-lod1.glb',
		bytes: 37536,
		category: 'lod',
		lodManifest: JESTER_LOD_MANIFEST_V1
	},
	{
		id: 'jester-lod2-far',
		label: 'Jester LOD2 FAR (218t Voxel)',
		format: 'glb',
		url: '/models/lod-demo/jester-lod2.glb',
		bytes: 18096,
		category: 'lod',
		lodManifest: JESTER_LOD_MANIFEST_V1
	}
]);

export function findBundledCatalogModelV1(id: string): BundledCatalogModelV1 | null {
	return BUNDLED_CATALOG_MODELS_V1.find((m) => m.id === id) ?? null;
}

export function formatBundledModelSizeV1(bytes: number): string {
	return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
}
