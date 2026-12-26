#!/usr/bin/env node
/**
 * PSW-RET-01: Retrieval-first text-to-mesh spatial asset selector (v1).
 *
 * Strictly separate from the canonical 13D code-retrieval ranking ABI.
 * Ranks reusable room templates, furniture, materials, and primitive recipes using:
 *   S(q, a) = 0.35*semantic + 0.15*lexical + 0.15*ontology
 *           + 0.15*dimensions + 0.15*context - 0.05*memoryCost
 * with hard rejection gates (missing dictionaryRevision, frame mismatch, invalid dims,
 * unresolved evidenceRef). Optional live EG2 CPU embedding on :8094 (fails open to
 * lexical-only with `semanticMode: 'UNAVAILABLE_LEXICAL_ONLY'`, never fake vectors).
 */
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const SPATIAL_ASSET_RANK_WEIGHTS_V1 = Object.freeze({
	semantic: 0.35,
	lexical: 0.15,
	ontology: 0.15,
	dimensions: 0.15,
	context: 0.15,
	memoryPenalty: 0.05,
});

/** Small, deterministic starter dictionary matching our CHR3D primitive & room owners. */
export const STARTER_SPATIAL_ASSET_DICTIONARY_V1 = Object.freeze([
	{
		assetId: 'room_apartment_living_v1',
		kind: 'room_template',
		dictionaryRevision: 'chr3d-dict-v1',
		label: 'Small apartment living room template',
		tags: ['living', 'room', 'apartment', 'interior', 'small', 'floor'],
		ontologyClass: 'ATLAS_SPACE:room',
		defaultDimsM: [5.0, 2.7, 4.0],
		memoryCost: 0.15,
		primitiveRecipe: 'room_metatile_8x6',
		coordinateFrameOk: true,
		dimensionsValid: true,
		evidenceRefResolved: true,
	},
	{
		assetId: 'furn_sofa_gray_v1',
		kind: 'furniture',
		dictionaryRevision: 'chr3d-dict-v1',
		label: 'Gray 3-seat sofa',
		tags: ['sofa', 'couch', 'gray', 'grey', 'living', 'seating', 'furniture'],
		ontologyClass: 'ATLAS_OBJ:furniture',
		defaultDimsM: [2.1, 0.85, 0.9],
		memoryCost: 0.25,
		primitiveRecipe: 'box_compound_sofa',
		coordinateFrameOk: true,
		dimensionsValid: true,
		evidenceRefResolved: true,
	},
	{
		assetId: 'furn_coffee_table_rect_v1',
		kind: 'furniture',
		dictionaryRevision: 'chr3d-dict-v1',
		label: 'Rectangular coffee table',
		tags: ['coffee', 'table', 'rectangular', 'wood', 'living', 'furniture'],
		ontologyClass: 'ATLAS_OBJ:furniture',
		defaultDimsM: [1.2, 0.45, 0.6],
		memoryCost: 0.12,
		primitiveRecipe: 'box_table_5part',
		coordinateFrameOk: true,
		dimensionsValid: true,
		evidenceRefResolved: true,
	},
	{
		assetId: 'mat_wood_floor_v1',
		kind: 'material',
		dictionaryRevision: 'chr3d-dict-v1',
		label: 'Wooden plank floor material',
		tags: ['wood', 'wooden', 'floor', 'plank', 'interior', 'material'],
		ontologyClass: 'ATLAS_MAT:wood',
		defaultDimsM: [1.0, 0.02, 1.0],
		memoryCost: 0.05,
		primitiveRecipe: 'plane_chr_palette_wood',
		coordinateFrameOk: true,
		dimensionsValid: true,
		evidenceRefResolved: true,
	},
	{
		assetId: 'arch_window_module_v1',
		kind: 'architecture',
		dictionaryRevision: 'chr3d-dict-v1',
		label: 'Standard facade window module',
		tags: ['window', 'windows', 'facade', 'wall', 'glass', 'opening'],
		ontologyClass: 'ATLAS_ARCH:window',
		defaultDimsM: [1.2, 1.4, 0.18],
		memoryCost: 0.1,
		primitiveRecipe: 'csg_window_opening',
		coordinateFrameOk: true,
		dimensionsValid: true,
		evidenceRefResolved: true,
	},
	{
		assetId: 'arch_stairs_straight_v1',
		kind: 'architecture',
		dictionaryRevision: 'chr3d-dict-v1',
		label: 'Straight interior staircase',
		tags: ['stairs', 'staircase', 'steps', 'floor', 'interior', 'circulation'],
		ontologyClass: 'ATLAS_ARCH:stairs',
		defaultDimsM: [1.0, 2.7, 3.4],
		memoryCost: 0.18,
		primitiveRecipe: 'stairs_8step',
		coordinateFrameOk: true,
		dimensionsValid: true,
		evidenceRefResolved: true,
	},
]);

function tokenize(text) {
	return new Set(
		String(text || '')
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter((t) => t.length >= 2),
	);
}

function lexicalOverlap(queryTokens, asset) {
	if (queryTokens.size === 0) return 0;
	const assetTokens = new Set([
		...asset.tags,
		...tokenize(asset.label),
	]);
	let hits = 0;
	for (const t of queryTokens) {
		if (assetTokens.has(t)) hits++;
	}
	return Math.min(1, hits / Math.min(queryTokens.size, Math.max(1, asset.tags.length)));
}

export function retrieveSpatialAssetsFromTextV1({
	query,
	dictionary = STARTER_SPATIAL_ASSET_DICTIONARY_V1,
	topK = 5,
	semanticScoresById = null,
} = {}) {
	const qTokens = tokenize(query);
	const accepted = [];
	const rejected = [];
	const w = SPATIAL_ASSET_RANK_WEIGHTS_V1;
	const hasSemantic = Boolean(semanticScoresById && typeof semanticScoresById === 'object');

	for (const a of dictionary) {
		if (!a.dictionaryRevision?.trim()) {
			rejected.push({ assetId: a.assetId, reason: 'MISSING_DICTIONARY_REVISION' });
			continue;
		}
		if (!a.coordinateFrameOk) {
			rejected.push({ assetId: a.assetId, reason: 'INCOMPATIBLE_COORDINATE_FRAME' });
			continue;
		}
		if (!a.dimensionsValid) {
			rejected.push({ assetId: a.assetId, reason: 'INVALID_DIMENSIONS' });
			continue;
		}
		if (!a.evidenceRefResolved) {
			rejected.push({ assetId: a.assetId, reason: 'UNRESOLVED_EVIDENCE_REF' });
			continue;
		}

		const lex = lexicalOverlap(qTokens, a);
		const sem = hasSemantic && Number.isFinite(semanticScoresById[a.assetId])
			? Math.max(0, Math.min(1, semanticScoresById[a.assetId]))
			: 0;
		const ont = lex > 0 ? 0.8 : 0.2;
		const dims = 1.0;
		const ctx = qTokens.has('living') && a.tags.includes('living') ? 1.0 : lex > 0 ? 0.6 : 0.2;
		const score =
			w.semantic * sem +
			w.lexical * lex +
			w.ontology * ont +
			w.dimensions * dims +
			w.context * ctx -
			w.memoryPenalty * (a.memoryCost ?? 0);

		accepted.push({
			assetId: a.assetId,
			kind: a.kind,
			label: a.label,
			primitiveRecipe: a.primitiveRecipe,
			ontologyClass: a.ontologyClass,
			defaultDimsM: a.defaultDimsM,
			dictionaryRevision: a.dictionaryRevision,
			sourceClass: 'synthetic',
			score: Math.round(score * 10000) / 10000,
			components: {
				semantic: hasSemantic ? Math.round(sem * 1000) / 1000 : null,
				lexical: Math.round(lex * 1000) / 1000,
				ontology: ont,
				dimensions: dims,
				context: ctx,
				memoryCost: a.memoryCost ?? 0,
			},
		});
	}

	accepted.sort((a, b) => b.score - a.score || a.assetId.localeCompare(b.assetId));
	const recipe = {
		schema: 'atlas.spatial-scene-recipe.v1',
		query: String(query || ''),
		semanticMode: hasSemantic ? 'EG2_PROVIDED' : 'UNAVAILABLE_LEXICAL_ONLY',
		canonicalAuthority: false,
		writesPerformed: false,
		selected: accepted.slice(0, Math.max(1, topK)),
		rejected,
	};
	recipe.recipeSha256 = `sha256:${createHash('sha256').update(JSON.stringify(recipe)).digest('hex')}`;
	return recipe;
}

function cosineSim(a, b) {
	if (!a || !b || a.length !== b.length || a.length === 0) return 0;
	let dot = 0, na = 0, nb = 0;
	for (let i = 0; i < a.length; i++) {
		dot += a[i] * b[i];
		na += a[i] * a[i];
		nb += b[i] * b[i];
	}
	const denom = Math.sqrt(na) * Math.sqrt(nb);
	return denom > 0 ? dot / denom : 0;
}

export async function computeEg2SemanticScoresV1({
	query,
	dictionary = STARTER_SPATIAL_ASSET_DICTIONARY_V1,
	url = process.env.EG2_CPU_EMBED_URL || 'http://127.0.0.1:8094',
	dim = 256,
	batchSize = 4,
} = {}) {
	const cleanUrl = url.replace(/\/+$/, '');
	const texts = [
		String(query || ''),
		...dictionary.map((a) => `${a.label} (${a.kind}): ${a.tags.join(', ')}`),
	];
	const allVecs = [];
	let meta = null;
	for (let i = 0; i < texts.length; i += batchSize) {
		const slice = texts.slice(i, i + batchSize);
		const res = await fetch(`${cleanUrl}/embed`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ texts: slice, dims: [dim] }),
			signal: AbortSignal.timeout(25_000),
		});
		if (!res.ok) throw new Error(`EG2_EMBED_HTTP_${res.status}`);
		const json = await res.json();
		const vecs = json?.embeddings?.[String(dim)];
		if (!Array.isArray(vecs) || vecs.length !== slice.length) {
			throw new Error('EG2_EMBED_SHAPE_MISMATCH');
		}
		allVecs.push(...vecs);
		if (!meta) {
			meta = {
				modelId: json.model_id ?? null,
				artifactManifestSha256: json.artifact_manifest_sha256 ?? null,
				dim,
				executionProviders: json.execution_providers ?? null,
			};
		}
	}
	const qVec = allVecs[0];
	const scoresById = {};
	dictionary.forEach((a, idx) => {
		scoresById[a.assetId] = cosineSim(qVec, allVecs[idx + 1]);
	});
	return { scoresById, meta };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const useEg2 = args.includes('--eg2');
	const query = args.filter((a) => a !== '--eg2').join(' ') || 'small living room with a gray sofa, rectangular coffee table, wooden floor and two windows';
	let semanticScoresById = null;
	let eg2Meta = null;
	if (useEg2) {
		try {
			const live = await computeEg2SemanticScoresV1({ query });
			semanticScoresById = live.scoresById;
			eg2Meta = live.meta;
		} catch (err) {
			eg2Meta = { error: String(err?.message ?? err).slice(0, 160) };
		}
	}
	const recipe = retrieveSpatialAssetsFromTextV1({ query, topK: 5, semanticScoresById });
	if (eg2Meta) recipe.eg2 = eg2Meta;
	console.log(JSON.stringify(recipe, null, 2));
}
