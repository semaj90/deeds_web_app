/**
 * Engine-agnostic contract and fail-closed parser for prompt-driven primitive scene blockouts.
 * Reuses the canonical primitive kinds and material LUT keys from `scene-primitive-registry-v1.ts`.
 * Generated scenes are strictly illustrative and uncalibrated (never measurements or case facts).
 */
import { z } from 'zod';
import {
	SCENE_MATERIAL_KEYS_V1,
	SCENE_PRIMITIVE_KINDS_V1,
	SCENE_PRIMITIVE_REGISTRY_REVISION_V1
} from '$lib/splat/scene-primitive-registry-v1.js';

export const PROMPT_BLOCKOUT_SCHEMA_V1 = 'atlas.prompt-blockout/v1' as const;
export const PROMPT_BLOCKOUT_AUTHORITY_V1 = 'ILLUSTRATIVE_BLOCKOUT_NOT_MEASURED' as const;
export const PROMPT_BLOCKOUT_MAX_ITEMS_V1 = 48;

export const PROMPT_BLOCKOUT_LAYERS_V1 = ['structure', 'vehicle', 'figure', 'prop', 'scenery'] as const;
export type PromptBlockoutLayerV1 = (typeof PROMPT_BLOCKOUT_LAYERS_V1)[number];

const finiteVec3Pos = z
	.tuple([
		z.number().finite().min(-40).max(40),
		z.number().finite().min(0).max(25),
		z.number().finite().min(-40).max(40)
	])
	.transform((v): [number, number, number] => [v[0], v[1], v[2]]);

const finiteVec3Size = z
	.tuple([
		z.number().finite().min(0.05).max(30),
		z.number().finite().min(0.05).max(30),
		z.number().finite().min(0.05).max(30)
	])
	.transform((v): [number, number, number] => [v[0], v[1], v[2]]);

const hexColor = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/);

export const PromptBlockoutRequestV1Schema = z.object({
	prompt: z.string().trim().min(3).max(800)
});

export const PromptBlockoutItemV1Schema = z
	.object({
		id: z.string().trim().min(1).max(48).regex(/^[a-z0-9][a-z0-9_-]*$/i),
		label: z.string().trim().min(1).max(80),
		kind: z.enum(SCENE_PRIMITIVE_KINDS_V1),
		material: z.enum(SCENE_MATERIAL_KEYS_V1).default('ivory'),
		color: hexColor.optional(),
		position: finiteVec3Pos,
		size: finiteVec3Size,
		rotationYDeg: z.number().finite().min(-180).max(180).default(0),
		anchor: z.enum(['bottom', 'center']).default('bottom'),
		layer: z.enum(PROMPT_BLOCKOUT_LAYERS_V1).default('prop'),
		illustrative: z.boolean().default(false)
	})
	.transform((item) => ({
		...item,
		id: item.id.toLowerCase(),
		// Scenery items (trees, hedges, hills, clouds, etc.) are always marked illustrative.
		illustrative: item.layer === 'scenery' ? true : item.illustrative
	}));

export const RawPromptBlockoutResponseV1Schema = z.object({
	summary: z.string().trim().min(1).max(240),
	groundColor: hexColor.default('#9ab87f'),
	skyColor: hexColor.default('#a9d3ee'),
	items: z.array(PromptBlockoutItemV1Schema).min(1).max(PROMPT_BLOCKOUT_MAX_ITEMS_V1)
});

export const PromptBlockoutPlanV1Schema = z.object({
	schema: z.literal(PROMPT_BLOCKOUT_SCHEMA_V1),
	registryRevision: z.literal(SCENE_PRIMITIVE_REGISTRY_REVISION_V1),
	authority: z.literal(PROMPT_BLOCKOUT_AUTHORITY_V1),
	modelId: z.string().trim().min(1).max(160),
	prompt: z.string().trim().min(3).max(800),
	summary: z.string().trim().min(1).max(240),
	groundColor: hexColor,
	skyColor: hexColor,
	items: z.array(PromptBlockoutItemV1Schema).min(1).max(PROMPT_BLOCKOUT_MAX_ITEMS_V1)
});

export type PromptBlockoutItemV1 = z.infer<typeof PromptBlockoutItemV1Schema>;
export type PromptBlockoutPlanV1 = z.infer<typeof PromptBlockoutPlanV1Schema>;

/** Fully local preview built with the same contract as generated blockouts. */
export function buildGasStationPresetV1(): PromptBlockoutPlanV1 {
	const box = (
		id: string, label: string, position: [number, number, number],
		size: [number, number, number], color: string,
		layer: PromptBlockoutLayerV1 = 'structure'
	) => ({ id, label, position, size, color, layer, kind: 'box' });
	return PromptBlockoutPlanV1Schema.parse({
		schema: PROMPT_BLOCKOUT_SCHEMA_V1,
		registryRevision: SCENE_PRIMITIVE_REGISTRY_REVISION_V1,
		authority: PROMPT_BLOCKOUT_AUTHORITY_V1,
		modelId: 'local-gas-station-v1',
		prompt: 'Night gas station with fuel pumps, a canopy and a parked sedan',
		summary: 'Synthetic night gas station',
		groundColor: '#414755',
		skyColor: '#18243d',
		items: [
			box('store-wall', 'Brick shop', [0, 0, -8], [12, 4, 4], '#aa6348'),
			box('store-glass', 'Shop glass', [0, 1, -5.97], [8, 2, 0.08], '#539abe'),
			box('canopy', 'Lit canopy', [0, 4.4, 0], [13, 0.55, 5.6], '#dfb7a1'),
			box('support-pillar-west', 'Concrete support pillar', [-5.2, 0, 0], [0.5, 4.4, 0.5], '#adad9c'),
			box('support-pillar-east', 'Concrete support pillar', [5.2, 0, 0], [0.5, 4.4, 0.5], '#adad9c'),
			box('pump-west', 'Painted fuel pump', [-2.2, 0, 0], [0.8, 1.7, 0.55], '#ad3332', 'prop'),
			box('pump-east', 'Painted fuel pump', [2.2, 0, 0], [0.8, 1.7, 0.55], '#ad3332', 'prop'),
			box('parked-sedan', 'Sedan body', [4, 0, 3.6], [3.4, 0.8, 1.6], '#862d35', 'vehicle'),
			{ ...box('sedan-glass', 'Sedan cabin', [3.85, 0.8, 3.6], [1.7, 0.55, 1.45], '#539abe', 'vehicle'), anchor: 'bottom' },
			...[-1, 1].flatMap((x) => [-1, 1].map((z) => ({
				...box(`sedan-wheel-${x + 1}-${z + 1}`, 'Sedan wheel', [4 + x * 1.12, 0, 3.6 + z * 0.77], [0.57, 0.57, 0.27], '#20232a', 'vehicle'),
				kind: 'sphere'
			}))),
			box('drive-marking', 'Drive lane marking', [0, 0, 5.8], [9, 0.05, 0.45], '#e8d9a4', 'prop'),
			box('steel-bollard', 'Brushed steel bollard', [2.2, 0, 1], [0.23, 1.05, 0.23], '#9da8b3', 'prop'),
			box('hedge', 'Hedge', [-7.5, 0, -3.5], [1.2, 0.9, 4], '#64774b', 'scenery')
		]
	});
}

export function stripJsonCodeFence(raw: string): string {
	const trimmed = raw.trim();
	const fenced = trimmed.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i);
	if (fenced) return fenced[1]!.trim();
	// Also tolerate brief preamble/postamble if a single top-level JSON object is clearly delimited.
	const firstBrace = trimmed.indexOf('{');
	const lastBrace = trimmed.lastIndexOf('}');
	if (firstBrace >= 0 && lastBrace > firstBrace) {
		return trimmed.slice(firstBrace, lastBrace + 1);
	}
	return trimmed;
}

export function buildPromptBlockoutSystemPrompt(): string {
	return [
		'You convert a short scene description into a strict JSON 3D primitive blockout layout.',
		'Every object is an uncalibrated illustrative blockout placeholder — never invent identities, guilt, measurements, or case facts.',
		'Return ONE valid JSON object ONLY (no markdown, no explanation, no raw newlines inside strings) matching:',
		'{',
		'  "summary": "short description (<= 200 chars)",',
		'  "groundColor": "#rrggbb",',
		'  "skyColor": "#rrggbb",',
		'  "items": [',
		'    {',
		'      "id": "unique_slug",',
		'      "label": "Short human label",',
		`      "kind": "${SCENE_PRIMITIVE_KINDS_V1.join('|')}",`,
		`      "material": "${SCENE_MATERIAL_KEYS_V1.join('|')}",`,
		'      "color": "#rrggbb",',
		'      "position": [x, y, z],',
		'      "size": [width, height, depth],',
		'      "rotationYDeg": 0,',
		'      "anchor": "bottom|center",',
		`      "layer": "${PROMPT_BLOCKOUT_LAYERS_V1.join('|')}",`,
		'      "illustrative": false',
		'    }',
		'  ]',
		'}',
		'Coordinate convention: Y-up, ground plane at y = 0, camera looks toward origin [0, 2, 0].',
		'Use anchor="bottom" for ground-resting objects and set position.y = 0 (renderer snaps box.min.y to ground).',
		'Use explicit readable minimum dimensions:',
		'  - Pillar / pole / streetlight: width >= 0.35, depth >= 0.35, height 4.0-5.0, anchor="bottom".',
		'  - Canopy roof / awning: width = 12, depth = 8, height = 0.6, position.y = 4.2, anchor="bottom".',
		'  - Fuel pump: width = 0.9, height = 1.8, depth = 0.6, anchor="bottom".',
		'  - Sedan / car: width = 1.9, height = 1.4, depth = 4.4, color = "#cc2929", anchor="bottom".',
		'  - Block figure / person: width = 0.5, height = 1.75, depth = 0.4, anchor="bottom".',
		'Keep x and z in [-28, 28], y in [0, 20], sizes in [0.2, 24], and items count between 6 and 18.',
		'Mark trees, bushes, grass, clouds, hills, or ambient dressing as layer="scenery" and illustrative=true.',
		'Represent vehicles/buildings/tables/walls with composed box/cylinder/sphere/cone primitives.',
		'Ensure unique item ids.'
	].join('\n');
}

export function parsePromptBlockoutV1(
	rawText: string,
	meta: { modelId: string; prompt: string }
): PromptBlockoutPlanV1 {
	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(stripJsonCodeFence(rawText));
	} catch (err) {
		throw new Error(`BLOCKOUT_JSON_PARSE_FAILED:${err instanceof Error ? err.message : 'unknown'}`);
	}

	const rawValidated = RawPromptBlockoutResponseV1Schema.safeParse(parsedJson);
	if (!rawValidated.success) {
		const issues = rawValidated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
		throw new Error(`BLOCKOUT_SCHEMA_INVALID:${issues}`);
	}

	// Ensure item ids are unique deterministically (fail closed on duplicate slugs).
	const ids = new Set<string>();
	for (const item of rawValidated.data.items) {
		if (ids.has(item.id)) {
			throw new Error(`BLOCKOUT_DUPLICATE_ID:${item.id}`);
		}
		ids.add(item.id);
	}

	return PromptBlockoutPlanV1Schema.parse({
		schema: PROMPT_BLOCKOUT_SCHEMA_V1,
		registryRevision: SCENE_PRIMITIVE_REGISTRY_REVISION_V1,
		authority: PROMPT_BLOCKOUT_AUTHORITY_V1,
		modelId: meta.modelId,
		prompt: meta.prompt,
		summary: rawValidated.data.summary,
		groundColor: rawValidated.data.groundColor,
		skyColor: rawValidated.data.skyColor,
		items: rawValidated.data.items
	});
}
