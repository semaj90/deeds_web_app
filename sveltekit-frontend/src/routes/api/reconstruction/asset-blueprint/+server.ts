import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import {
	ASSET_DOMAINS_V1,
	ASSET_FACTORY_REVISION_V1,
	PARAMETRIC_PRIMITIVES_V1,
	STARTER_ASSET_BLUEPRINTS_V1,
	assetBlueprintV1Schema,
	buildProceduralAssetFactoryPromptV1,
	compileAssetBlueprintV1,
	emitBlenderBpyScriptV1,
	emitThreeJsGeneratorSnippetV1
} from '$lib/reconstruction/procedural-asset-factory-v1.js';
import { WORLD_SCENE_ENVIRONMENT_IDS_V1 } from '$lib/reconstruction/world-scene-taxonomy-v1.js';
import { sceneAssetAuthoringV1Schema } from '$lib/reconstruction/scene-asset-authoring-v1.js';
import { pool, withCanonicalReadOnlyQueryBudget } from '$lib/server/db/client.js';

const starterKeys = ['oak_tree_ultra_low', 'sedan_140t', 'fox_low_poly'] as const;

const AssetBlueprintQuerySchema = z.object({
	source: z.enum(['static', 'pg']).default('static'),
	domain: z.enum(ASSET_DOMAINS_V1).optional(),
	worldEnvId: z.enum(WORLD_SCENE_ENVIRONMENT_IDS_V1).optional(),
	maxTris: z.coerce.number().int().positive().max(20_000).optional()
});

const AssetBlueprintPostSchema = z
	.object({
		starterName: z.enum(starterKeys).optional(),
		blueprint: assetBlueprintV1Schema.optional(),
		authoring: sceneAssetAuthoringV1Schema.optional(),
		targetRuntime: z.enum(['blender_bpy', 'threejs']).default('blender_bpy')
	})
	.strict()
	.refine((v) => Boolean(v.starterName) !== Boolean(v.blueprint), {
		message: 'Provide exactly one of starterName or blueprint.'
	});

/** Read-only catalog of parametric primitives and blueprints (`?source=static` default or `?source=pg`). */
export const GET: RequestHandler = async ({ url }) => {
	const search = url?.searchParams ?? new URLSearchParams();
	const parsedQuery = AssetBlueprintQuerySchema.safeParse({
		source: search.get('source') ?? undefined,
		domain: search.get('domain') ?? undefined,
		worldEnvId: search.get('worldEnvId') ?? undefined,
		maxTris: search.get('maxTris') ?? undefined
	});
	if (!parsedQuery.success) {
		return json(
			{
				ok: false,
				revision: ASSET_FACTORY_REVISION_V1,
				source: 'static',
				primitives: [],
				starters: [],
				error: parsedQuery.error.issues[0]?.message ?? 'Invalid query parameters.'
			},
			{ status: 400 }
		);
	}

	const { source, domain, worldEnvId, maxTris } = parsedQuery.data;

	if (source === 'pg') {
		try {
			const result = await withCanonicalReadOnlyQueryBudget(3000, async () => {
				const prims = await pool.query(
					`SELECT slug, category, base_shape AS "baseShape", tri_formula AS "triFormula",
					        default_params AS "defaultParams", culling_rules AS "cullingRules",
					        uv_strategy AS "uvStrategy", description
					   FROM public.asset_primitives
					  ORDER BY slug`
				);
				const clauses: string[] = [];
				const params: unknown[] = [];
				if (worldEnvId) {
					params.push(worldEnvId);
					clauses.push(`world_env_id = $${params.length}`);
				}
				if (domain) {
					params.push(domain);
					clauses.push(`domain = $${params.length}`);
				}
				if (maxTris !== undefined) {
					params.push(maxTris);
					clauses.push(`tri_budget <= $${params.length}`);
				}
				const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
				const bps = await pool.query(
					`SELECT name, domain, world_env_id AS "worldEnvId", tri_budget AS "triBudget",
					        estimated_tris AS "estimatedTris", focal_tris AS "focalTris",
					        blueprint_hash AS "blueprintHash"
					   FROM public.asset_blueprints
					  ${whereSql}
					  ORDER BY domain, tri_budget, name
					  LIMIT 100`,
					params
				);
				return {
					primitives: prims.rows,
					starters: bps.rows.map((r: Record<string, unknown>) => {
						const est = Number(r.estimatedTris ?? 0);
						const focal = Number(r.focalTris ?? 0);
						return {
							...r,
							focalShare: est > 0 ? Number((focal / est).toFixed(4)) : 0,
							bspTier: null
						};
					})
				};
			});
			return json({
				ok: true,
				revision: ASSET_FACTORY_REVISION_V1,
				source: 'pg',
				primitives: result.primitives,
				starters: result.starters,
				error: null
			});
		} catch (err) {
			return json(
				{
					ok: false,
					revision: ASSET_FACTORY_REVISION_V1,
					source: 'pg',
					primitives: [],
					starters: [],
					error: err instanceof Error ? err.message : 'Failed to read asset factory tables from PostgreSQL.'
				},
				{ status: 200 }
			);
		}
	}

	try {
		const starters = starterKeys
			.map((key) => {
				const c = compileAssetBlueprintV1(STARTER_ASSET_BLUEPRINTS_V1[key]);
				return {
					name: c.blueprint.name,
					domain: c.blueprint.domain,
					worldEnvId: c.blueprint.worldEnvId ?? null,
					triBudget: c.blueprint.triBudget,
					estimatedTris: c.estimatedTris,
					focalTris: c.focalTris,
					focalShare: Number(c.focalShare.toFixed(4)),
					blueprintHash: c.blueprintHash,
					bspTier: c.bsp.tier
				};
			})
			.filter((s) => (!domain || s.domain === domain) && (!worldEnvId || s.worldEnvId === worldEnvId) && (maxTris === undefined || s.triBudget <= maxTris));
		return json({
			ok: true,
			revision: ASSET_FACTORY_REVISION_V1,
			source: 'static',
			primitives: Object.values(PARAMETRIC_PRIMITIVES_V1),
			starters,
			error: null
		});
	} catch (err) {
		return json(
			{
				ok: false,
				revision: ASSET_FACTORY_REVISION_V1,
				source: 'static',
				primitives: [],
				starters: [],
				error: err instanceof Error ? err.message : 'Failed to load asset factory catalog.'
			},
			{ status: 200 }
		);
	}
};

/**
 * Stateless read-only validator/compiler for low-poly procedural asset blueprints.
 * Zero DB writes and zero LLM network calls. Enforces `estimatedTris <= triBudget`.
 */
export const POST: RequestHandler = async ({ request }) => {
	const empty = {
		ok: false,
		revision: ASSET_FACTORY_REVISION_V1,
		compiled: null,
		prompt: null,
		blenderBpy: null,
		threeJsSnippet: null
	};

	let rawBody: unknown;
	try {
		rawBody = await request.json();
	} catch {
		return json({ ...empty, error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const parsed = AssetBlueprintPostSchema.safeParse(rawBody);
	if (!parsed.success) {
		return json(
			{
				...empty,
				error: parsed.error.issues[0]?.message ?? 'Invalid asset blueprint request.'
			},
			{ status: 400 }
		);
	}

	try {
		const bp = parsed.data.starterName
			? STARTER_ASSET_BLUEPRINTS_V1[parsed.data.starterName]
			: parsed.data.blueprint!;
		const compiled = compileAssetBlueprintV1(bp);
		const prompt = buildProceduralAssetFactoryPromptV1({
			domain: compiled.blueprint.domain,
			triBudget: compiled.blueprint.triBudget,
			exampleBlueprint: compiled.blueprint,
			targetRuntime: parsed.data.targetRuntime
		});
		const blenderBpy = emitBlenderBpyScriptV1(compiled, '.tmp/asset-factory-smoke', parsed.data.authoring);
		const threeJsSnippet = emitThreeJsGeneratorSnippetV1(compiled);

		return json({
			ok: true,
			revision: ASSET_FACTORY_REVISION_V1,
			compiled,
			prompt,
			blenderBpy,
			threeJsSnippet,
			error: null
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Blueprint compilation failed.';
		return json({ ...empty, error: message }, { status: 400 });
	}
};
