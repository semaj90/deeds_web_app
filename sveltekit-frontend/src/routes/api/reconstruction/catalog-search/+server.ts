import fs from 'node:fs';
import path from 'node:path';
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { SHADER_REGISTRY } from '$lib/gpu/shader-registry.js';
import { PROCEDURAL_MATERIAL_BANK_V1 } from '$lib/spatial/procedural-material-bank-v1.js';
import type { CatalogKindV1 } from '$lib/reconstruction/catalog-search-view-v1.js';
import {
	CUSTOM_SHADERS_V1,
	ORIGINAL_PRIMITIVE_SHADERS_V1
} from '$lib/reconstruction/crime-scene-reconstruction-helpers-v1.js';
import {
	PARAMETRIC_PRIMITIVES_V1,
	STARTER_ASSET_BLUEPRINTS_V1,
	compileAssetBlueprintV1
} from '$lib/reconstruction/procedural-asset-factory-v1.js';
import { searchSceneAuthoringCatalogV1 } from '$lib/reconstruction/scene-authoring-catalog-v1.js';
import { WORLD_SCENE_ENVIRONMENTS_V1 } from '$lib/reconstruction/world-scene-taxonomy-v1.js';
import { pool, withCanonicalReadOnlyQueryBudget } from '$lib/server/db/client.js';

export interface CatalogSearchHitV1 {
	id: string;
	kind: CatalogKindV1;
	label: string;
	summary: string;
	source: 'scene-ontology-catalog-v1' | 'world-scene-taxonomy-v1' | 'asset-factory-static' | 'pg18' | 'scene-authoring-catalog-v1' | 'shader-registry' | 'procedural-material-bank-v1' | 'ocean-fourier-v1' | 'retrieval-scenes-v1';
	score: number;
	meta: Record<string, unknown>;
}

const QuerySchema = z.object({
	q: z.string().max(200).default(''),
	limit: z.coerce.number().int().min(1).max(200).default(40),
	source: z.enum(['static', 'pg']).default('static'),
	kind: z.enum(['ontology', 'environment', 'parametric_primitive', 'blueprint', 'authoring_primitive', 'shader', 'texture']).optional()
});

let cachedOntology: Array<{ id: string; label: string; category?: string; aliases?: string[] }> | null = null;
function loadOntologyConcepts() {
	if (cachedOntology) return cachedOntology;
	const catalogPath = path.resolve(
		process.cwd(),
		'src/lib/splat/scene-ontology/scene-ontology-catalog-v1.json'
	);
	const raw = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as {
		concepts?: Array<{ id: string; label?: string; category?: string; aliases?: string[] }>;
	};
	cachedOntology = (raw.concepts ?? []).map((c) => ({
		id: c.id,
		label: c.label ?? c.id,
		category: c.category,
		aliases: c.aliases ?? []
	}));
	return cachedOntology;
}

function scoreMatch(terms: readonly string[], id: string, label: string, haystack: string): number {
	if (terms.length === 0) return 1;
	const idLow = id.toLowerCase();
	const lblLow = label.toLowerCase();
	const hayLow = haystack.toLowerCase();
	let score = 0;
	for (const t of terms) {
		if (idLow === t || lblLow === t) score += 10;
		else if (lblLow.startsWith(t) || idLow.includes(`:${t}`)) score += 6;
		else if (idLow.includes(t)) score += 4;
		else if (lblLow.includes(t)) score += 3;
		else if (hayLow.includes(t)) score += 1;
		else return -1;
	}
	return score;
}

/**
 * Unified read-only 3D catalog search:
 *   1. `scene-ontology-catalog-v1.json` (506 `pa:*` concepts)
 *   2. `WORLD_SCENE_ENVIRONMENTS_V1` (6 environments mapped to `pa:*`)
 *   3. `PARAMETRIC_PRIMITIVES_V1` + `STARTER_ASSET_BLUEPRINTS_V1` (or live PG 18.7 `?source=pg`)
 *   4. `SCENE_AUTHORING_CATALOG_V1` (8 Three.js primitives)
 *   5. `SHADER_REGISTRY` + original/custom crime-scene shader IDs
 *   6. `PROCEDURAL_MATERIAL_BANK_V1` (CI4 texture recipes)
 */
export const GET: RequestHandler = async ({ url }) => {
	const search = url?.searchParams ?? new URLSearchParams();
	const parsed = QuerySchema.safeParse({
		q: search.get('q') ?? '',
		limit: search.get('limit') ?? undefined,
		source: search.get('source') ?? undefined,
		kind: search.get('kind') || undefined
	});
	if (!parsed.success) {
		return json(
			{
				ok: false,
				query: '',
				source: 'static',
				total: 0,
				countsByKind: {},
				hits: [],
				error: parsed.error.issues[0]?.message ?? 'Invalid search parameters.'
			},
			{ status: 400 }
		);
	}

	const { q, limit, source, kind } = parsed.data;
	const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const hits: CatalogSearchHitV1[] = [];

	try {
		// 1. 506 pa:* ontology concepts
		for (const c of loadOntologyConcepts()) {
			const hay = `${c.id} ${c.label} ${c.category ?? ''} ${(c.aliases ?? []).join(' ')}`;
			const score = scoreMatch(terms, c.id, c.label, hay);
			if (score >= 0) {
				hits.push({
					id: c.id,
					kind: 'ontology',
					label: c.label,
					summary: c.category ?? 'pa:* ontology concept',
					source: 'scene-ontology-catalog-v1',
					score,
					meta: { category: c.category ?? null }
				});
			}
		}

		// 2. 6 World scene environments
		for (const env of Object.values(WORLD_SCENE_ENVIRONMENTS_V1)) {
			const hay = `${env.id} ${env.label} ${env.conceptId} ${env.ontologyConceptId} ${env.keywords.join(' ')}`;
			const score = scoreMatch(terms, env.id, env.label, hay);
			if (score >= 0) {
				hits.push({
					id: env.id,
					kind: 'environment',
					label: env.label,
					summary: env.ontologyConceptId,
					source: 'world-scene-taxonomy-v1',
					score: score + (terms.length > 0 ? 1 : 0),
					meta: { conceptId: env.conceptId, ontologyConceptId: env.ontologyConceptId, tilePreset: env.tilePreset }
				});
			}
		}

		// 3. Parametric primitives + blueprints (static or live PG 18.7)
		if (source === 'pg') {
			const pgData = await withCanonicalReadOnlyQueryBudget(3000, async () => {
				const prims = await pool.query(
					`SELECT slug, category, base_shape AS "baseShape", uv_strategy AS "uvStrategy", description
					   FROM public.asset_primitives ORDER BY slug`
				);
				const bps = await pool.query(
					`SELECT name, domain, world_env_id AS "worldEnvId", estimated_tris AS "estimatedTris",
					        tri_budget AS "triBudget", tags
					   FROM public.asset_blueprints ORDER BY name LIMIT 200`
				);
				return { prims: prims.rows, bps: bps.rows };
			});
			for (const p of pgData.prims) {
				const score = scoreMatch(terms, String(p.slug), String(p.slug), `${p.slug} ${p.category} ${p.baseShape} ${p.uvStrategy} ${p.description}`);
				if (score >= 0) {
					hits.push({
						id: `primitive-recipe:${p.slug}`,
						kind: 'parametric_primitive',
						label: String(p.slug),
						summary: String(p.description),
						source: 'pg18',
						score: score + (terms.length > 0 ? 1 : 0),
						meta: { baseShape: p.baseShape, uvStrategy: p.uvStrategy }
					});
				}
			}
			for (const bp of pgData.bps) {
				const tags = Array.isArray(bp.tags) ? bp.tags.join(' ') : '';
				const score = scoreMatch(terms, String(bp.name), String(bp.name), `${bp.name} ${bp.domain} ${bp.worldEnvId ?? ''} ${tags}`);
				if (score >= 0) {
					hits.push({
						id: `blueprint:${bp.name}`,
						kind: 'blueprint',
						label: String(bp.name),
						summary: `${bp.domain} · ${bp.estimatedTris}/${bp.triBudget} tris`,
						source: 'pg18',
						score: score + (terms.length > 0 ? 1 : 0),
						meta: { domain: bp.domain, worldEnvId: bp.worldEnvId, estimatedTris: bp.estimatedTris, triBudget: bp.triBudget }
					});
				}
			}
		} else {
			for (const p of Object.values(PARAMETRIC_PRIMITIVES_V1)) {
				const score = scoreMatch(terms, p.slug, p.slug, `${p.slug} ${p.category} ${p.baseShape} ${p.uvStrategy} ${p.description}`);
				if (score >= 0) {
					hits.push({
						id: `primitive-recipe:${p.slug}`,
						kind: 'parametric_primitive',
						label: p.slug,
						summary: p.description,
						source: 'asset-factory-static',
						score: score + (terms.length > 0 ? 1 : 0),
						meta: { baseShape: p.baseShape, uvStrategy: p.uvStrategy, triFormula: p.triFormula }
					});
				}
			}
			for (const bp of Object.values(STARTER_ASSET_BLUEPRINTS_V1)) {
				const c = compileAssetBlueprintV1(bp);
				const score = scoreMatch(terms, bp.name, bp.name, `${bp.name} ${bp.domain} ${bp.worldEnvId ?? ''} ${bp.tags.join(' ')}`);
				if (score >= 0) {
					hits.push({
						id: `blueprint:${bp.name}`,
						kind: 'blueprint',
						label: bp.name,
						summary: `${bp.domain} · ${c.estimatedTris}/${bp.triBudget} tris`,
						source: 'asset-factory-static',
						score: score + (terms.length > 0 ? 1 : 0),
						meta: { domain: bp.domain, worldEnvId: bp.worldEnvId ?? null, estimatedTris: c.estimatedTris, triBudget: bp.triBudget }
					});
				}
			}
		}

		// 4. Scene authoring primitives use the same scoreMatch scale
		for (const entry of searchSceneAuthoringCatalogV1(q, 20)) {
			const hay = `${entry.id} ${entry.kind} ${entry.label} ${entry.searchTerms.join(' ')} three.js primitive`;
			const score = scoreMatch(terms, entry.id, entry.label, hay);
			if (score >= 0) {
				hits.push({
					id: entry.id,
					kind: 'authoring_primitive',
					label: entry.label,
					summary: `Three.js primitive (${entry.triangleEstimates.retro}–${entry.triangleEstimates.detailed} tris)`,
					source: 'scene-authoring-catalog-v1',
					score,
					meta: { collider: entry.collider, triangleEstimates: entry.triangleEstimates }
				});
			}
		}

		// 5. Shaders (WGSL compute registry + original/custom render shaders)
		for (const s of SHADER_REGISTRY) {
			const score = scoreMatch(terms, s.id, s.name, `${s.id} ${s.name} ${s.description} wgsl compute`);
			if (score >= 0) {
				hits.push({
					id: `shader:${s.id}`,
					kind: 'shader',
					label: s.name,
					summary: s.description,
					source: 'shader-registry',
					score,
					meta: { workgroupSize: s.workgroupSize, vectorDim: s.vectorDim, specRef: s.specRef ?? null }
				});
			}
		}
		for (const sid of [...ORIGINAL_PRIMITIVE_SHADERS_V1, ...CUSTOM_SHADERS_V1]) {
			const score = scoreMatch(terms, sid, sid, `${sid} shader glsl wgsl`);
			if (score >= 0) {
				hits.push({
					id: `shader:${sid}`,
					kind: 'shader',
					label: sid,
					summary: 'Scene/postprocess shader preset',
					source: 'shader-registry',
					score,
					meta: { shaderGroup: (ORIGINAL_PRIMITIVE_SHADERS_V1 as readonly string[]).includes(sid) ? 'original' : 'custom' }
				});
			}
		}

		{
			const score = scoreMatch(terms, 'comic-ink', 'Comic ink', 'comic ink outline cel toon dots hatching crime scene reconstruction postprocess glsl shader');
			if (score >= 0) {
				hits.push({
					id: 'shader:comic-ink',
					kind: 'shader',
					label: 'Comic ink',
					summary: 'Depth outlines, stepped colour, dots and hatching (demonstrative stylization)',
					source: 'shader-registry',
					score,
					meta: { language: 'glsl', pass: 'screen-space', license: 'MIT (PureMetal Labs)' }
				});
			}
		}

		for (const material of PROCEDURAL_MATERIAL_BANK_V1) {
			const id = `texture:${material.id}`;
			const topic = material.id === 'ocean_swell' ? 'water waves swell foam ocean' : '';
			const score = scoreMatch(terms, id, material.label, `${topic} ci4 4bpp n64 lod texture material`);
			if (score < 0) continue;
			hits.push({
				id,
				kind: 'texture',
				label: material.label,
				summary: 'Deterministic CI4 texture with 128, 64, 32 and 16 px LODs',
				source: 'procedural-material-bank-v1',
				score,
				meta: { defaultSeed: material.defaultSeed, format: 'CI4', lodSizes: [128, 64, 32, 16], paletteBytes: 64 }
			});
		}

		for (const fourierTex of [
			{ id: 'ocean_mirror', label: 'Ocean Mirror (Fourier)', keywords: 'ocean sky mirror fresnel reflection fourier fft phillips n64 ci4 lod texture' },
			{ id: 'ocean_sparkle', label: 'Ocean Sparkle (Fourier)', keywords: 'ocean sun glitter sparkle specular fourier fft phillips n64 ci4 lod texture' },
			{ id: 'ocean_foam', label: 'Ocean Foam (Fourier)', keywords: 'ocean crest foam jacobian waves fourier fft phillips n64 ci4 lod texture' }
		]) {
			const id = `texture:${fourierTex.id}`;
			const score = scoreMatch(terms, id, fourierTex.label, fourierTex.keywords);
			if (score < 0) continue;
			hits.push({
				id,
				kind: 'texture',
				label: fourierTex.label,
				summary: 'Tileable Tessendorf/Phillips FFT CI4 texture with 32, 16 and 8 px LODs',
				source: 'ocean-fourier-v1',
				score,
				meta: {
					format: 'CI4',
					lodSizes: [32, 16, 8],
					tlutFormat: 'RGBA16_BE_5551',
					tlutBytes: 32,
					manifestUrl: '/parent-atlas/ocean-fourier-v1/manifest.json',
					license: 'MIT (PureMetal Labs)'
				}
			});
		}

		for (const sceneTpl of [
			{ id: 'classroom', label: 'Classroom Scene Template (24 objects)', conceptId: 'pa:space.room', artifact: 'classroom.glb', objectCount: 24, keywords: 'classroom school room desks chairs shelves chalkboard backpack student desk template glb' },
			{ id: 'study-office', label: 'Study / Office Scene Template (8 objects)', conceptId: 'pa:space.room', artifact: 'study-office.glb', objectCount: 8, keywords: 'study office workstation computer desk chair bookshelf lamp template glb' },
			{ id: 'living-room', label: 'Living Room Scene Template (7 objects)', conceptId: 'pa:space.room', artifact: 'living-room.glb', objectCount: 7, keywords: 'living room sofa couch coffee table lamp furniture interior template glb' },
			{ id: 'prop-library', label: 'Prop Inspection Room Template (9 objects)', conceptId: 'pa:space.room', artifact: 'prop-library.glb', objectCount: 9, keywords: 'prop library inspection room bag backpack bottle phone storage crate template glb' }
		]) {
			const id = `scene-template:${sceneTpl.id}`;
			const score = scoreMatch(terms, id, sceneTpl.label, sceneTpl.keywords);
			if (score < 0) continue;
			hits.push({
				id,
				kind: 'environment',
				label: sceneTpl.label,
				summary: `Reusable graybox GLB scene template (${sceneTpl.objectCount} named objects with camera-focus bounds)`,
				source: 'retrieval-scenes-v1',
				score,
				meta: {
					conceptId: sceneTpl.conceptId,
					objectCount: sceneTpl.objectCount,
					artifactUrl: `/parent-atlas/retrieval-scenes-v1/${sceneTpl.artifact}`,
					manifestUrl: '/parent-atlas/retrieval-scenes-v1/retrieval-manifest.json',
					canonicalAuthority: false
				}
			});
		}

		hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
		const countsByKind: Record<string, number> = {};
		for (const h of hits) countsByKind[h.kind] = (countsByKind[h.kind] ?? 0) + 1;

		// countsByKind covers every match; `kind` only narrows which hits are returned.
		const shown = kind ? hits.filter((h) => h.kind === kind) : hits;

		return json({
			ok: true,
			query: q,
			source,
			total: shown.length,
			countsByKind,
			hits: shown.slice(0, limit),
			error: null
		});
	} catch (err) {
		return json(
			{
				ok: false,
				query: q,
				source,
				total: 0,
				countsByKind: {},
				hits: [],
				error: err instanceof Error ? err.message : 'Catalog search failed.'
			},
			{ status: 200 }
		);
	}
};
