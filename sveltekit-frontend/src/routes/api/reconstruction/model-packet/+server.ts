import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import {
	CRIME_SCENE_MODEL_PACKET_SCHEMA_V1,
	buildCrimeSceneModelPacketV1,
	motionBindingV1Schema,
	shaderBindingSetV1Schema
} from '$lib/reconstruction/crime-scene-reconstruction-helpers-v1.js';
import {
	STARTER_ASSET_BLUEPRINTS_V1,
	assetBlueprintV1Schema
} from '$lib/reconstruction/procedural-asset-factory-v1.js';
import { WORLD_SCENE_ENVIRONMENT_IDS_V1 } from '$lib/reconstruction/world-scene-taxonomy-v1.js';

const starterKeys = ['oak_tree_ultra_low', 'sedan_140t', 'fox_low_poly'] as const;

const ModelPacketPostSchema = z
	.object({
		starterName: z.enum(starterKeys).optional(),
		blueprint: assetBlueprintV1Schema.optional(),
		worldEnvId: z.enum(WORLD_SCENE_ENVIRONMENT_IDS_V1).optional(),
		shaders: shaderBindingSetV1Schema.partial().optional(),
		motion: motionBindingV1Schema.partial().optional()
	})
	.strict()
	.refine((v) => Boolean(v.starterName) !== Boolean(v.blueprint), {
		message: 'Provide exactly one of starterName or blueprint.'
	});

/**
 * Stateless read-only compiler emitting an `atlas.crime-scene-model-packet/v1` JSON packet
 * linking parametric 3D asset recipes, canonical `pa:*` ontology IDs, shader bindings
 * (original / custom / on-event), motion descriptors, acyclic linked tuples, and KV linked lists.
 * Zero database writes.
 */
export const POST: RequestHandler = async ({ request }) => {
	const empty = {
		ok: false,
		schema: CRIME_SCENE_MODEL_PACKET_SCHEMA_V1,
		packet: null
	};

	let rawBody: unknown;
	try {
		rawBody = await request.json();
	} catch {
		return json({ ...empty, error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const parsed = ModelPacketPostSchema.safeParse(rawBody);
	if (!parsed.success) {
		return json(
			{ ...empty, error: parsed.error.issues[0]?.message ?? 'Invalid model packet request.' },
			{ status: 400 }
		);
	}

	try {
		const blueprint = parsed.data.starterName
			? STARTER_ASSET_BLUEPRINTS_V1[parsed.data.starterName]
			: parsed.data.blueprint!;
		const packet = buildCrimeSceneModelPacketV1({
			blueprint,
			worldEnvId: parsed.data.worldEnvId,
			shaders: parsed.data.shaders,
			motion: parsed.data.motion
		});
		return json({
			ok: true,
			schema: CRIME_SCENE_MODEL_PACKET_SCHEMA_V1,
			packet,
			error: null
		});
	} catch (err) {
		return json(
			{ ...empty, error: err instanceof Error ? err.message : 'Model packet compilation failed.' },
			{ status: 400 }
		);
	}
};
