import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { pool, withCanonicalReadOnlyQueryBudget } from '$lib/server/db/client.js';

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

const QuerySchema = z.object({
	q: z.string().trim().max(200).default(''),
	kind: z.enum(ASSET_REGISTRY_KINDS_V1).optional(),
	format: z.enum(ASSET_REGISTRY_FORMATS_V1).optional(),
	renderer: z.enum(ASSET_REGISTRY_RENDERERS_V1).optional(),
	bucketId: z.string().trim().min(1).max(96).optional(),
	row: z.coerce.number().int().min(0).max(10_000).optional(),
	col: z.coerce.number().int().min(0).max(10_000).optional(),
	limit: z.coerce.number().int().min(1).max(200).default(50)
});

function emptyResponse(
	query: string,
	filters: AssetRegistryResponseV1['filters'],
	error: string
): AssetRegistryResponseV1 {
	return {
		ok: false,
		query,
		filters,
		total: 0,
		countsByKind: {},
		buckets: [],
		entries: [],
		error
	};
}

function numOrNull(v: unknown): number | null {
	if (v === null || v === undefined || v === '') return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
}

function toIso(v: unknown): string | null {
	if (!v) return null;
	return v instanceof Date ? v.toISOString() : String(v);
}

/**
 * Read-only query endpoint over PostgreSQL 18.7 `public.asset_registry_entries_v1` and
 * `public.asset_bin_buckets_v1` (images, shaders, 3D models, primitives, blueprints, `.bin` cells).
 * Supports indexed `(bucket_id, atlas_row, atlas_col)` lookups and `search_tsv` FTS.
 * Returns HTTP 200 with stable empty JSON keys on internal database failures.
 */
export const GET: RequestHandler = async ({ url }) => {
	const search = url?.searchParams ?? new URLSearchParams();
	const nonEmpty = (key: string) => {
		const raw = search.get(key);
		return raw !== null && raw.trim().length > 0 ? raw : undefined;
	};
	const parsed = QuerySchema.safeParse({
		q: search.get('q') ?? '',
		kind: nonEmpty('kind'),
		format: nonEmpty('format'),
		renderer: nonEmpty('renderer'),
		bucketId: nonEmpty('bucketId'),
		row: nonEmpty('row'),
		col: nonEmpty('col'),
		limit: nonEmpty('limit')
	});

	const defaultFilters: AssetRegistryResponseV1['filters'] = {
		kind: null,
		format: null,
		renderer: null,
		bucketId: null,
		row: null,
		col: null
	};

	if (!parsed.success) {
		return json(
			emptyResponse('', defaultFilters, parsed.error.issues[0]?.message ?? 'Invalid query parameters.'),
			{ status: 400 }
		);
	}

	const { q, kind, format, renderer, bucketId, row, col, limit } = parsed.data;
	const filters: AssetRegistryResponseV1['filters'] = {
		kind: kind ?? null,
		format: format ?? null,
		renderer: renderer ?? null,
		bucketId: bucketId ?? null,
		row: row ?? null,
		col: col ?? null
	};

	try {
		const data = await withCanonicalReadOnlyQueryBudget(3000, async () => {
			const params: unknown[] = [];
			const where: string[] = [];
			let rankExpr = '0::real';

			if (q.length > 0) {
				params.push(q);
				const idx = params.length;
				where.push(`e.search_tsv @@ websearch_to_tsquery('english', $${idx})`);
				rankExpr = `ts_rank_cd(e.search_tsv, websearch_to_tsquery('english', $${idx}))`;
			}
			if (kind !== undefined) {
				params.push(kind);
				where.push(`e.asset_kind = $${params.length}`);
			}
			if (format !== undefined) {
				params.push(format);
				where.push(`e.format = $${params.length}`);
			}
			if (renderer !== undefined) {
				params.push(renderer);
				where.push(`e.renderer = $${params.length}`);
			}
			if (bucketId !== undefined) {
				params.push(bucketId);
				where.push(`e.bucket_id = $${params.length}`);
			}
			if (row !== undefined) {
				params.push(row);
				where.push(`e.atlas_row = $${params.length}`);
			}
			if (col !== undefined) {
				params.push(col);
				where.push(`e.atlas_col = $${params.length}`);
			}

			const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
			const queryParams = [...params, limit];
			const limitIdx = queryParams.length;

			const entriesSql = `
				SELECT e.entry_key AS "entryKey",
				       e.asset_kind AS "assetKind",
				       e.format,
				       e.label,
				       e.renderer,
				       e.source_uri AS "sourceUri",
				       e.sha256,
				       e.bucket_id AS "bucketId",
				       e.scene_asset_id AS "sceneAssetId",
				       e.primitive_slug AS "primitiveSlug",
				       e.blueprint_name AS "blueprintName",
				       e.ontology_concept_id AS "ontologyConceptId",
				       e.atlas_row AS "atlasRow",
				       e.atlas_col AS "atlasCol",
				       e.byte_offset AS "byteOffset",
				       e.byte_length AS "byteLength",
				       e.width_px AS "widthPx",
				       e.height_px AS "heightPx",
				       e.bpp,
				       e.tri_count AS "triCount",
				       e.tags,
				       e.metadata,
				       ${rankExpr} AS rank,
				       e.created_at AS "createdAt"
				  FROM public.asset_registry_entries_v1 e
				  ${whereSql}
				 ORDER BY ${q.length > 0 ? 'rank DESC, ' : ''}e.asset_kind ASC, e.bucket_id ASC NULLS LAST, e.atlas_row ASC NULLS LAST, e.atlas_col ASC NULLS LAST, e.entry_key ASC
				 LIMIT $${limitIdx}
			`;

			const countsSql = `
				SELECT e.asset_kind AS "assetKind", count(*)::int AS n
				  FROM public.asset_registry_entries_v1 e
				  ${whereSql}
				 GROUP BY e.asset_kind
			`;

			const bucketsSql = `
				SELECT bucket_id AS "bucketId",
				       bucket_name AS "bucketName",
				       object_key AS "objectKey",
				       format,
				       grid_rows AS "gridRows",
				       grid_cols AS "gridCols",
				       tile_width_px AS "tileWidthPx",
				       tile_height_px AS "tileHeightPx",
				       stride_bytes AS "strideBytes"
				  FROM public.asset_bin_buckets_v1
				 ORDER BY bucket_id ASC
			`;

			const [entriesRes, countsRes, bucketsRes] = await Promise.all([
				pool.query(entriesSql, queryParams),
				pool.query(countsSql, params),
				pool.query(bucketsSql)
			]);

			const countsByKind: Record<string, number> = {};
			let total = 0;
			for (const r of countsRes.rows ?? []) {
				const n = Number(r.n ?? 0);
				countsByKind[String(r.assetKind)] = n;
				total += n;
			}

			const entries: AssetRegistryEntryRowV1[] = (entriesRes.rows ?? []).map((r: Record<string, unknown>) => ({
				entryKey: String(r.entryKey),
				assetKind: String(r.assetKind) as AssetRegistryEntryRowV1['assetKind'],
				format: String(r.format) as AssetRegistryEntryRowV1['format'],
				label: String(r.label),
				renderer: String(r.renderer) as AssetRegistryEntryRowV1['renderer'],
				sourceUri: String(r.sourceUri),
				sha256: String(r.sha256),
				bucketId: r.bucketId ? String(r.bucketId) : null,
				sceneAssetId: r.sceneAssetId ? String(r.sceneAssetId) : null,
				primitiveSlug: r.primitiveSlug ? String(r.primitiveSlug) : null,
				blueprintName: r.blueprintName ? String(r.blueprintName) : null,
				ontologyConceptId: r.ontologyConceptId ? String(r.ontologyConceptId) : null,
				atlasRow: numOrNull(r.atlasRow),
				atlasCol: numOrNull(r.atlasCol),
				byteOffset: numOrNull(r.byteOffset),
				byteLength: numOrNull(r.byteLength) ?? 0,
				widthPx: numOrNull(r.widthPx),
				heightPx: numOrNull(r.heightPx),
				bpp: numOrNull(r.bpp),
				triCount: numOrNull(r.triCount),
				tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
				metadata: r.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : {},
				rank: numOrNull(r.rank) ?? 0,
				createdAt: toIso(r.createdAt)
			}));

			const buckets: AssetRegistryBucketRefV1[] = (bucketsRes.rows ?? []).map((b: Record<string, unknown>) => ({
				bucketId: String(b.bucketId),
				bucketName: String(b.bucketName),
				objectKey: String(b.objectKey),
				format: String(b.format),
				gridRows: numOrNull(b.gridRows) ?? 0,
				gridCols: numOrNull(b.gridCols) ?? 0,
				tileWidthPx: numOrNull(b.tileWidthPx),
				tileHeightPx: numOrNull(b.tileHeightPx),
				strideBytes: numOrNull(b.strideBytes)
			}));

			return { total, countsByKind, buckets, entries };
		});

		const body: AssetRegistryResponseV1 = {
			ok: true,
			query: q,
			filters,
			total: data.total,
			countsByKind: data.countsByKind,
			buckets: data.buckets,
			entries: data.entries,
			error: null
		};
		return json(body, { status: 200 });
	} catch (err) {
		return json(
			emptyResponse(q, filters, err instanceof Error ? err.message : 'Asset registry query failed.'),
			{ status: 200 }
		);
	}
};
