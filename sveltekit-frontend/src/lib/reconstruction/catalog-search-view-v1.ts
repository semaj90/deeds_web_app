import { getShader, type ShaderSpec } from '$lib/gpu/shader-registry.js';
import crimeSceneWgsl from '$lib/gpu/shaders/crime-scene.wgsl?raw';
import crtPostprocessWgsl from '$lib/gpu/shaders/crt-postprocess.wgsl?raw';
import ps1PostprocessWgsl from '$lib/gpu/shaders/ps1-postprocess.wgsl?raw';
import pagerankWgsl from '$lib/webgpu/pagerank.wgsl?raw';
import taauResolveWgsl from '$lib/webgpu/taau-resolve-v1.wgsl?raw';
import comicInkGlsl from '$lib/gpu/shaders/comic-ink.frag.glsl?raw';
import {
	LOOKS,
	RETRO_FRAGMENT_SHADER_GLSL,
	RETRO_VERTEX_SHADER_GLSL
} from '$lib/courtroom/n64/retro-shader.js';
import { buildTaxonomyPrimitiveRecipeV1 } from './taxonomy-primitive-builders-v1.js';

export interface CatalogWgslFileSourceV1 {
	id: string;
	language: 'wgsl' | 'glsl';
	sourcePath: string;
	source: string;
}

const WGSL_FILE_SOURCES_V1: Readonly<Record<string, { sourcePath: string; source: string }>> = {
	'shader:comic-ink': {
		sourcePath: 'src/lib/gpu/shaders/comic-ink.frag.glsl',
		source: comicInkGlsl
	},
	'shader:ps1-postprocess': {
		sourcePath: 'src/lib/gpu/shaders/ps1-postprocess.wgsl',
		source: ps1PostprocessWgsl
	},
	'shader:crt-postprocess': {
		sourcePath: 'src/lib/gpu/shaders/crt-postprocess.wgsl',
		source: crtPostprocessWgsl
	},
	'shader:taau-resolve-v1': {
		sourcePath: 'src/lib/webgpu/taau-resolve-v1.wgsl',
		source: taauResolveWgsl
	},
	'shader:crime-scene-wgsl-mesh': {
		sourcePath: 'src/lib/gpu/shaders/crime-scene.wgsl',
		source: crimeSceneWgsl
	},
	'shader:crime-scene-wgsl-pointcloud': {
		sourcePath: 'src/lib/gpu/shaders/crime-scene.wgsl',
		source: crimeSceneWgsl
	},
	'shader:pagerank-iter': {
		sourcePath: 'src/lib/webgpu/pagerank.wgsl',
		source: pagerankWgsl
	}
};

export interface CatalogGlslPresetV1 {
	id: string;
	lookKey: keyof typeof LOOKS;
	language: 'glsl';
	sourcePath: 'src/lib/courtroom/n64/retro-shader.ts';
	uniforms: (typeof LOOKS)[keyof typeof LOOKS];
	vertexSource: string;
	fragmentSource: string;
}

export type CatalogKindV1 =
	| 'ontology'
	| 'environment'
	| 'parametric_primitive'
	| 'blueprint'
	| 'authoring_primitive'
	| 'texture'
	| 'shader';

export type CatalogSourceV1 = 'static' | 'pg';
export type CatalogSortV1 = 'relevance' | 'id' | 'kind';

export interface CatalogHitViewV1 {
	id: string;
	kind: CatalogKindV1;
	label: string;
	summary: string;
	source: string;
	score: number;
	meta: Record<string, unknown>;
}

export interface CatalogSearchResponseViewV1 {
	ok: boolean;
	query: string;
	source: CatalogSourceV1;
	total: number;
	countsByKind: Partial<Record<CatalogKindV1, number>>;
	hits: CatalogHitViewV1[];
	error: string | null;
}

export interface CatalogKindMetaV1 {
	kind: CatalogKindV1;
	label: string;
	shortLabel: string;
	description: string;
	badgeBg: string;
	badgeText: string;
	routeHref?: string;
	routeLabel?: string;
}

export const CATALOG_KIND_ORDER_V1: readonly CatalogKindV1[] = [
	'shader',
	'texture',
	'parametric_primitive',
	'blueprint',
	'authoring_primitive',
	'environment',
	'ontology'
];

export const CATALOG_KIND_META_V1: Record<CatalogKindV1, CatalogKindMetaV1> = {
	texture: {
		kind: 'texture',
		label: 'Procedural Textures',
		shortLabel: 'Textures',
		description: 'Palette-indexed material textures with four downloadable LODs',
		badgeBg: '#E3F0ED',
		badgeText: '#144743'
	},
	shader: {
		kind: 'shader',
		label: 'Shaders (WGSL & Presets)',
		shortLabel: 'Shaders',
		description: 'Compute WGSL kernels and scene/postprocess shader presets',
		badgeBg: '#161412',
		badgeText: '#FFE59A',
		routeHref: '/demos/shader-lab',
		routeLabel: 'Open Shader Lab'
	},
	parametric_primitive: {
		kind: 'parametric_primitive',
		label: 'Parametric Primitives',
		shortLabel: 'Parametric',
		description: 'Closed-form asset-factory geometry recipes with triangle budgets',
		badgeBg: '#EFE7D6',
		badgeText: '#141312',
		routeHref: '/demos/scene-encoder',
		routeLabel: 'Open Scene Encoder'
	},
	blueprint: {
		kind: 'blueprint',
		label: 'Asset Blueprints',
		shortLabel: 'Blueprints',
		description: 'Compiled multi-part low-poly blueprints (static or PG 18.7)',
		badgeBg: '#F6E8E7',
		badgeText: '#67140F',
		routeHref: '/demos/scene-encoder',
		routeLabel: 'Open Scene Encoder'
	},
	authoring_primitive: {
		kind: 'authoring_primitive',
		label: 'Three.js Primitives',
		shortLabel: 'Three.js',
		description: 'Interactive blockout authoring primitives with collider hints',
		badgeBg: '#E7EDF2',
		badgeText: '#1D334A',
		routeHref: '/demos/scene-encoder',
		routeLabel: 'Open Scene Encoder'
	},
	environment: {
		kind: 'environment',
		label: 'World Environments',
		shortLabel: 'Environments',
		description: 'Scene taxonomy environments mapped to canonical pa:* concepts',
		badgeBg: '#E6F0E8',
		badgeText: '#1E4627',
		routeHref: '/demos/scene-encoder',
		routeLabel: 'Open Scene Encoder'
	},
	ontology: {
		kind: 'ontology',
		label: 'Scene Ontology (pa:*)',
		shortLabel: 'Ontology',
		description: 'Canonical scene ontology concept identifiers and aliases',
		badgeBg: '#F2EEE5',
		badgeText: '#483D36'
	}
};

export function buildCatalogSearchUrlV1(params: {
	q: string;
	kind: CatalogKindV1 | 'all';
	source: CatalogSourceV1;
	limit: number;
}): string {
	const search = new URLSearchParams();
	if (params.q.trim().length > 0) search.set('q', params.q.trim());
	search.set('source', params.source);
	search.set('limit', String(params.limit));
	if (params.kind !== 'all') search.set('kind', params.kind);
	return `/api/reconstruction/catalog-search?${search.toString()}`;
}

export function sortCatalogHitsV1(
	hits: readonly CatalogHitViewV1[],
	sortBy: CatalogSortV1
): CatalogHitViewV1[] {
	const copy = [...hits];
	if (sortBy === 'id') {
		return copy.sort((a, b) => a.id.localeCompare(b.id));
	}
	if (sortBy === 'kind') {
		return copy.sort(
			(a, b) =>
				CATALOG_KIND_ORDER_V1.indexOf(a.kind) - CATALOG_KIND_ORDER_V1.indexOf(b.kind) ||
				b.score - a.score ||
				a.id.localeCompare(b.id)
		);
	}
	return copy.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function resolveCatalogShaderSpecV1(hitId: string): ShaderSpec | null {
	if (!hitId.startsWith('shader:')) return null;
	return getShader(hitId.slice('shader:'.length)) ?? null;
}

export function resolveCatalogWgslFileV1(hitId: string): CatalogWgslFileSourceV1 | null {
	const entry = WGSL_FILE_SOURCES_V1[hitId];
	if (!entry) return null;
	return {
		id: hitId,
		language: entry.sourcePath.endsWith('.glsl') ? 'glsl' : 'wgsl',
		sourcePath: entry.sourcePath,
		source: entry.source.trim()
	};
}

export function resolveCatalogGlslPresetV1(hitId: string): CatalogGlslPresetV1 | null {
	if (!hitId.startsWith('shader:retro-')) return null;
	const lookKey = hitId.slice('shader:retro-'.length);
	if (!Object.prototype.hasOwnProperty.call(LOOKS, lookKey)) return null;
	const typedKey = lookKey as keyof typeof LOOKS;
	return {
		id: hitId,
		lookKey: typedKey,
		language: 'glsl',
		sourcePath: 'src/lib/courtroom/n64/retro-shader.ts',
		uniforms: LOOKS[typedKey],
		vertexSource: RETRO_VERTEX_SHADER_GLSL.trim(),
		fragmentSource: RETRO_FRAGMENT_SHADER_GLSL.trim()
	};
}

export function supportsCatalogMiniPreview3D(hit: Pick<CatalogHitViewV1, 'id' | 'kind'>): boolean {
	if (
		hit.kind === 'parametric_primitive' ||
		hit.kind === 'authoring_primitive' ||
		hit.kind === 'blueprint' ||
		hit.kind === 'environment'
	) {
		return true;
	}
	if (hit.kind === 'ontology') {
		return buildTaxonomyPrimitiveRecipeV1(hit.id).status !== 'not_geometric';
	}
	return hit.kind === 'shader' && resolveCatalogGlslPresetV1(hit.id) !== null;
}

export function formatCodePreviewLinesV1(source: string, maxLines = 6): string {
	const lines = source.trim().split(/\r?\n/);
	const slice = lines.slice(0, maxLines).join('\n');
	return lines.length > maxLines ? `${slice}\n...` : slice;
}

export function computeOverallCatalogCountV1(
	countsByKind: Partial<Record<CatalogKindV1, number>>
): number {
	let sum = 0;
	for (const kind of CATALOG_KIND_ORDER_V1) {
		const n = countsByKind[kind];
		if (typeof n === 'number' && Number.isFinite(n)) sum += n;
	}
	return sum;
}

export function buildCatalogExportPayloadV1(input: {
	query: string;
	kind: CatalogKindV1 | 'all';
	source: CatalogSourceV1;
	sortBy: CatalogSortV1;
	latencyMs: number | null;
	total: number;
	countsByKind: Partial<Record<CatalogKindV1, number>>;
	results: readonly CatalogHitViewV1[];
	exportedAt?: string;
}) {
	return {
		schema: 'atlas.catalog-search-export.v1',
		exportedAt: input.exportedAt ?? new Date().toISOString(),
		query: input.query,
		kind: input.kind,
		source: input.source,
		sortBy: input.sortBy,
		latencyMs: input.latencyMs,
		totalMatching: input.total,
		countsByKind: input.countsByKind,
		results: input.results.map((hit) => ({
			id: hit.id,
			kind: hit.kind,
			label: hit.label,
			summary: hit.summary,
			source: hit.source,
			score: hit.score,
			meta: hit.meta
		}))
	};
}

export function summarizeMetaChipsV1(meta: Record<string, unknown>, maxChips = 4): Array<{ key: string; value: string }> {
	const chips: Array<{ key: string; value: string }> = [];
	for (const [key, raw] of Object.entries(meta)) {
		if (raw === null || raw === undefined || raw === '') continue;
		let value: string;
		if (Array.isArray(raw)) {
			value = raw.join('×');
		} else if (typeof raw === 'object') {
			value = JSON.stringify(raw);
			if (value.length > 36) continue;
		} else {
			value = String(raw);
		}
		chips.push({ key, value: value.length > 40 ? `${value.slice(0, 37)}...` : value });
		if (chips.length >= maxChips) break;
	}
	return chips;
}
