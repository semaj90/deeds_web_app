export const ASSET_REGISTRY_KINDS_V1 = [
	'image',
	'shader',
	'model_3d',
	'primitive',
	'blueprint',
	'bin_tile'
] as const;

export const ASSET_REGISTRY_FORMATS_V1 = [
	'png',
	'webp',
	'jpg',
	'canvas_rgba',
	'wgsl',
	'glsl',
	'glb',
	'gltf',
	'obj',
	'spz',
	'fbx',
	'bin',
	'json'
] as const;

export const ASSET_REGISTRY_RENDERERS_V1 = ['webgl2', 'webgpu', 'both', 'offline'] as const;

export interface AssetRegistryBucketRefV1 {
	bucketId: string;
	bucketName: string;
	objectKey: string;
	format: string;
	gridRows: number;
	gridCols: number;
	tileWidthPx: number | null;
	tileHeightPx: number | null;
	strideBytes: number | null;
}

export interface AssetRegistryEntryRowV1 {
	entryKey: string;
	assetKind: (typeof ASSET_REGISTRY_KINDS_V1)[number];
	format: (typeof ASSET_REGISTRY_FORMATS_V1)[number];
	label: string;
	renderer: (typeof ASSET_REGISTRY_RENDERERS_V1)[number];
	sourceUri: string;
	sha256: string;
	bucketId: string | null;
	sceneAssetId: string | null;
	primitiveSlug: string | null;
	blueprintName: string | null;
	ontologyConceptId: string | null;
	atlasRow: number | null;
	atlasCol: number | null;
	byteOffset: number | null;
	byteLength: number;
	widthPx: number | null;
	heightPx: number | null;
	bpp: number | null;
	triCount: number | null;
	tags: string[];
	metadata: Record<string, unknown>;
	rank: number;
	createdAt: string | null;
}

export interface AssetRegistryResponseV1 {
	ok: boolean;
	query: string;
	filters: {
		kind: string | null;
		format: string | null;
		renderer: string | null;
		bucketId: string | null;
		row: number | null;
		col: number | null;
	};
	total: number;
	countsByKind: Record<string, number>;
	buckets: AssetRegistryBucketRefV1[];
	entries: AssetRegistryEntryRowV1[];
	error: string | null;
}
