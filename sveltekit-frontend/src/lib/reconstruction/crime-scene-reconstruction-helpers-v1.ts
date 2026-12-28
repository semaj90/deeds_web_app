/**
 * Crime Scene Reconstruction Helpers (v1) — Pure TS, Zero Three.js / DB Side Effects.
 *
 * Unifies existing canonical owners into one deterministic, SHA-256-hashed `.json` packet:
 *   - Parametric 3D recipes (`procedural-asset-factory-v1.ts`)
 *   - World environment taxonomy (`world-scene-taxonomy-v1.ts`)
 *   - Acyclic scene ontology linked tuples (`scene-ontology-bridge-v1.ts`)
 *   - Shader bindings: original primitives, custom GLSL/WGSL v1 shaders, and on-event shader alignments
 *   - Motion keyframe descriptors (`packed-pose-clip-v1.ts` / `scene-dynamics-v1.ts`)
 *   - Deterministic key-value linked list for 3D domain dictionaries (cycle & dangling-link validated)
 *   - 64-byte-stride BSP cache tier report (`bsp-tree-v1.ts`)
 *
 * Authority note:
 *   - Packets are strictly `GENERATED_ILLUSTRATIVE_BLOCKOUT` until linked to reviewed case evidence.
 *   - Zero database writes occur here; proposed multi-column PG18 indexes live in unapplied
 *     `drizzle/manual/20261228_3d_reconstruction_multicolumn_indexes_v1_PROPOSAL.sql`.
 */
import { z } from 'zod';
import {
	compileAssetBlueprintV1,
	type AssetBlueprintInputV1,
	type CompiledAssetBlueprintV1
} from './procedural-asset-factory-v1.js';
import {
	sceneLinkedTupleV1Schema,
	validateSceneOntologyGraphV1,
	type SceneLinkedTupleV1
} from './scene-ontology-bridge-v1.js';
import { sha256HexSync } from './sha256-sync-v1.js';
import {
	WORLD_SCENE_ENVIRONMENT_IDS_V1,
	WORLD_SCENE_ENVIRONMENTS_V1,
	type WorldSceneEnvironmentIdV1
} from './world-scene-taxonomy-v1.js';

export const CRIME_SCENE_MODEL_PACKET_SCHEMA_V1 = 'atlas.crime-scene-model-packet/v1' as const;

export const ORIGINAL_PRIMITIVE_SHADERS_V1 = [
	'mesh-lambert-flat',
	'crime-scene-wgsl-pointcloud',
	'crime-scene-wgsl-mesh'
] as const;

export const CUSTOM_SHADERS_V1 = [
	'retro-n64',
	'retro-toy',
	'retro-toon',
	'indexed-palette-4bpp',
	'ps1-postprocess',
	'crt-postprocess',
	'taau-resolve-v1'
] as const;

export const SHADER_EVENT_TRIGGERS_V1 = [
	'TRIGGER_ENTER',
	'AT_TIME',
	'CUE_TARGETS',
	'ON_SELECT',
	'ON_CONFLICT'
] as const;

export const shaderUniformOverridesV1Schema = z
	.object({
		uSteps: z.number().int().min(0).max(16).optional(),
		uDither: z.number().finite().min(0).max(1).optional(),
		uRim: z.number().finite().min(0).max(2).optional(),
		uSpecular: z.number().finite().min(0).max(2).optional(),
		uTintHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
	})
	.strict();

export const onEventShaderAlignmentV1Schema = z
	.object({
		alignmentId: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9._-]*$/i),
		trigger: z.enum(SHADER_EVENT_TRIGGERS_V1),
		eventRef: z.string().trim().min(1).max(120),
		targetPartIds: z.array(z.string().trim().min(1).max(64)).min(1).max(32),
		shaderId: z.enum([...ORIGINAL_PRIMITIVE_SHADERS_V1, ...CUSTOM_SHADERS_V1]),
		durationMs: z.number().int().positive().max(600_000).optional(),
		uniforms: shaderUniformOverridesV1Schema.default({})
	})
	.strict();

export type OnEventShaderAlignmentV1 = z.infer<typeof onEventShaderAlignmentV1Schema>;

export const shaderBindingSetV1Schema = z
	.object({
		originalPrimitiveShader: z.enum(ORIGINAL_PRIMITIVE_SHADERS_V1).default('mesh-lambert-flat'),
		customShader: z.enum(CUSTOM_SHADERS_V1).nullable().default('retro-n64'),
		onEventAlignments: z.array(onEventShaderAlignmentV1Schema).max(64).default([])
	})
	.strict();

export type ShaderBindingSetV1 = z.infer<typeof shaderBindingSetV1Schema>;

export const domainKvNodeV1Schema = z
	.object({
		index: z.number().int().nonnegative(),
		key: z.string().trim().min(1).max(96),
		value: z.union([z.string().max(400), z.number().finite(), z.boolean(), z.null()]),
		domain: z.enum(['asset', 'environment', 'shader', 'motion', 'bsp', 'ontology']),
		conceptId: z.string().trim().min(1).max(120),
		tupleId: z.string().uuid().nullable(),
		nextKey: z.string().trim().min(1).max(96).nullable()
	})
	.strict();

export type DomainKvNodeV1 = z.infer<typeof domainKvNodeV1Schema>;

export const motionBindingV1Schema = z
	.object({
		clipId: z.string().trim().min(1).max(80),
		encoding: z.enum(['packed_pose_16b_v1', 'spline_mover_60hz', 'keyframe_actor_60hz', 'static']),
		tickHz: z.number().int().min(1).max(120).default(60),
		durationMs: z.number().int().nonnegative().max(3_600_000).default(0),
		sampleCount: z.number().int().nonnegative().max(100_000).default(0),
		pivotNames: z.array(z.string().trim().min(1).max(48)).max(64).default([])
	})
	.strict();

export type MotionBindingV1 = z.infer<typeof motionBindingV1Schema>;

export interface DomainKvValidationResultV1 {
	readonly valid: boolean;
	readonly length: number;
	readonly headKey: string | null;
	readonly tailKey: string | null;
	readonly errors: readonly string[];
}

/** Validate a deterministic 3D domain key-value singly-linked list (no duplicates, dangling links, or cycles). */
export function validateDomainKvLinkedListV1(nodes: readonly DomainKvNodeV1[]): DomainKvValidationResultV1 {
	const errors: string[] = [];
	if (nodes.length === 0) {
		return Object.freeze({ valid: true, length: 0, headKey: null, tailKey: null, errors: Object.freeze([]) });
	}
	const byKey = new Map<string, DomainKvNodeV1>();
	for (const node of nodes) {
		const parsed = domainKvNodeV1Schema.safeParse(node);
		if (!parsed.success) {
			errors.push(`invalid node[${node.index}]: ${parsed.error.issues[0]?.message ?? 'schema error'}`);
			continue;
		}
		if (byKey.has(node.key)) errors.push(`duplicate key: ${node.key}`);
		byKey.set(node.key, node);
	}
	const headKey = nodes[0]!.key;
	const seen = new Set<string>();
	let cur: DomainKvNodeV1 | undefined = byKey.get(headKey);
	let tailKey: string | null = null;
	let steps = 0;
	while (cur) {
		if (seen.has(cur.key)) {
			errors.push(`cycle detected at key: ${cur.key}`);
			break;
		}
		seen.add(cur.key);
		tailKey = cur.key;
		steps++;
		if (cur.nextKey === null) break;
		const nxt = byKey.get(cur.nextKey);
		if (!nxt) {
			errors.push(`dangling nextKey: ${cur.key} -> ${cur.nextKey}`);
			break;
		}
		cur = nxt;
	}
	if (errors.length === 0 && seen.size !== byKey.size) {
		errors.push(`unreachable nodes: visited=${seen.size} != total=${byKey.size}`);
	}
	return Object.freeze({
		valid: errors.length === 0,
		length: steps,
		headKey,
		tailKey,
		errors: Object.freeze(errors)
	});
}

/** Deterministic UUIDv4-shape hash ID derived from SHA-256 (repeatable across runs, zero random drift). */
function deterministicUuidV1(seed: string): string {
	const hex = sha256HexSync(seed);
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function buildDomainKvChain(
	entries: ReadonlyArray<Omit<DomainKvNodeV1, 'index' | 'nextKey'>>
): DomainKvNodeV1[] {
	return entries.map((entry, idx) => ({
		...entry,
		index: idx,
		nextKey: idx + 1 < entries.length ? entries[idx + 1]!.key : null
	}));
}

export interface CrimeSceneModelPacketV1 {
	readonly schema: typeof CRIME_SCENE_MODEL_PACKET_SCHEMA_V1;
	readonly authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT';
	readonly packetHash: string;
	readonly model: {
		readonly name: string;
		readonly domain: CompiledAssetBlueprintV1['blueprint']['domain'];
		readonly blueprintHash: string;
		readonly estimatedTris: number;
		readonly triBudget: number;
		readonly focalShare: number;
		readonly partCount: number;
		readonly bspTier: CompiledAssetBlueprintV1['bsp']['tier'];
		readonly bspNodeStrideBytes: number;
		readonly bspPackedBytes: number;
	};
	readonly environment: {
		readonly id: WorldSceneEnvironmentIdV1;
		readonly conceptId: string;
		readonly ontologyConceptId: string;
		readonly tilePreset: {
			readonly pattern: 'speckle' | 'brick';
			readonly seed: number;
			readonly colors: readonly [number, number, number];
		};
	};
	readonly shaders: ShaderBindingSetV1;
	readonly motion: MotionBindingV1;
	readonly linkedTuples: readonly SceneLinkedTupleV1[];
	readonly domainKvList: readonly DomainKvNodeV1[];
}

export interface BuildCrimeSceneModelPacketInputV1 {
	blueprint: AssetBlueprintInputV1;
	worldEnvId?: WorldSceneEnvironmentIdV1;
	shaders?: Partial<z.input<typeof shaderBindingSetV1Schema>>;
	motion?: Partial<z.input<typeof motionBindingV1Schema>>;
	extraTuples?: readonly SceneLinkedTupleV1[];
}

/**
 * Compile a deterministic `.json` model packet tying together parametric 3D asset recipes,
 * shader bindings (original / custom / on-event), motion descriptors, acyclic ontology linked
 * tuples, a validated 3D domain key-value linked list, and 64 B BSP cache telemetry.
 */
export function buildCrimeSceneModelPacketV1(
	input: BuildCrimeSceneModelPacketInputV1
): CrimeSceneModelPacketV1 {
	const compiled = compileAssetBlueprintV1(input.blueprint);
	const envId: WorldSceneEnvironmentIdV1 =
		input.worldEnvId ??
		(compiled.blueprint.worldEnvId && WORLD_SCENE_ENVIRONMENT_IDS_V1.includes(compiled.blueprint.worldEnvId)
			? compiled.blueprint.worldEnvId
			: 'street_intersection');
	const env = WORLD_SCENE_ENVIRONMENTS_V1[envId];
	const shaders = shaderBindingSetV1Schema.parse(input.shaders ?? {});
	const motion = motionBindingV1Schema.parse({
		clipId: `${compiled.blueprint.name}.motion.v1`,
		encoding: compiled.jointPivots.length > 0 ? 'keyframe_actor_60hz' : 'static',
		pivotNames: compiled.jointPivots.map((p) => p.name),
		...(input.motion ?? {})
	});

	const validParts = new Set(compiled.blueprint.parts.map((p) => p.partId));
	for (const align of shaders.onEventAlignments) {
		for (const partId of align.targetPartIds) {
			if (!validParts.has(partId)) {
				throw new Error(`SHADER_EVENT_UNKNOWN_PART:${align.alignmentId}:${partId}`);
			}
		}
	}

	const rootSubject = `asset:${compiled.blueprint.name}`;
	const baseTuples: SceneLinkedTupleV1[] = [
		sceneLinkedTupleV1Schema.parse({
			schema: 'atlas.scene-linked-tuple.v1',
			tupleId: deterministicUuidV1(`${rootSubject}:LOCATED_IN:${env.ontologyConceptId}`),
			subjectId: rootSubject,
			predicate: 'LOCATED_IN',
			objectId: env.ontologyConceptId,
			origin: 'USER_AUTHORED'
		}),
		sceneLinkedTupleV1Schema.parse({
			schema: 'atlas.scene-linked-tuple.v1',
			tupleId: deterministicUuidV1(`${rootSubject}:HAS_APPEARANCE:${shaders.customShader ?? shaders.originalPrimitiveShader}`),
			subjectId: rootSubject,
			predicate: 'HAS_APPEARANCE',
			objectId: `shader:${shaders.customShader ?? shaders.originalPrimitiveShader}`,
			origin: 'USER_AUTHORED'
		})
	];

	for (const part of compiled.blueprint.parts) {
		baseTuples.push(
			sceneLinkedTupleV1Schema.parse({
				schema: 'atlas.scene-linked-tuple.v1',
				tupleId: deterministicUuidV1(`${rootSubject}:PART_OF:${part.partId}`),
				subjectId: `${rootSubject}#${part.partId}`,
				predicate: 'PART_OF',
				objectId: rootSubject,
				origin: 'USER_AUTHORED'
			})
		);
		baseTuples.push(
			sceneLinkedTupleV1Schema.parse({
				schema: 'atlas.scene-linked-tuple.v1',
				tupleId: deterministicUuidV1(`${part.partId}:USES_RECIPE:${part.primitiveSlug}`),
				subjectId: `${rootSubject}#${part.partId}`,
				predicate: 'USES_RECIPE',
				objectId: `primitive:${part.primitiveSlug}`,
				origin: 'USER_AUTHORED'
			})
		);
	}

	for (const align of shaders.onEventAlignments) {
		baseTuples.push(
			sceneLinkedTupleV1Schema.parse({
				schema: 'atlas.scene-linked-tuple.v1',
				tupleId: deterministicUuidV1(`${rootSubject}:BOUND_TO_EVENT:${align.alignmentId}`),
				subjectId: `shader:${align.shaderId}`,
				predicate: 'BOUND_TO_EVENT',
				objectId: `event:${align.trigger}:${align.eventRef}`,
				origin: 'USER_AUTHORED'
			})
		);
	}

	const linkedTuples = [...baseTuples, ...(input.extraTuples ?? [])];
	const graphValidation = validateSceneOntologyGraphV1(linkedTuples);
	if (!graphValidation.valid) {
		throw new Error(`SCENE_PACKET_ONTOLOGY_INVALID:${graphValidation.errors.join('; ')}`);
	}

	const envTupleId = baseTuples[0]!.tupleId;
	const shaderTupleId = baseTuples[1]!.tupleId;
	const domainKvList = buildDomainKvChain([
		{ key: 'asset.name', value: compiled.blueprint.name, domain: 'asset', conceptId: `object.${compiled.blueprint.domain}`, tupleId: envTupleId },
		{ key: 'asset.tris', value: compiled.estimatedTris, domain: 'asset', conceptId: 'rendering.geometry_instance', tupleId: null },
		{ key: 'asset.tri_budget', value: compiled.blueprint.triBudget, domain: 'asset', conceptId: 'rendering.lod', tupleId: null },
		{ key: 'env.id', value: env.id, domain: 'environment', conceptId: env.conceptId, tupleId: envTupleId },
		{ key: 'shader.original', value: shaders.originalPrimitiveShader, domain: 'shader', conceptId: 'rendering.visual_placeholder', tupleId: shaderTupleId },
		{ key: 'shader.custom', value: shaders.customShader, domain: 'shader', conceptId: 'rendering.visual_placeholder', tupleId: shaderTupleId },
		{ key: 'shader.on_event_count', value: shaders.onEventAlignments.length, domain: 'shader', conceptId: 'event.hypothetical_cue', tupleId: shaderTupleId },
		{ key: 'motion.encoding', value: motion.encoding, domain: 'motion', conceptId: 'actor.animation', tupleId: null },
		{ key: 'motion.tick_hz', value: motion.tickHz, domain: 'motion', conceptId: 'event.clock_interval', tupleId: null },
		{ key: 'bsp.cache_tier', value: compiled.bsp.tier, domain: 'bsp', conceptId: 'rendering.cell', tupleId: null },
		{ key: 'ontology.tuple_count', value: linkedTuples.length, domain: 'ontology', conceptId: 'provenance.artifact_hash', tupleId: null }
	]);

	const kvValidation = validateDomainKvLinkedListV1(domainKvList);
	if (!kvValidation.valid) {
		throw new Error(`DOMAIN_KV_LINKED_LIST_INVALID:${kvValidation.errors.join('; ')}`);
	}

	const body = {
		schema: CRIME_SCENE_MODEL_PACKET_SCHEMA_V1,
		authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT' as const,
		model: {
			name: compiled.blueprint.name,
			domain: compiled.blueprint.domain,
			blueprintHash: compiled.blueprintHash,
			estimatedTris: compiled.estimatedTris,
			triBudget: compiled.blueprint.triBudget,
			focalShare: Number(compiled.focalShare.toFixed(4)),
			partCount: compiled.blueprint.parts.length,
			bspTier: compiled.bsp.tier,
			bspNodeStrideBytes: compiled.bsp.nodeStrideBytes,
			bspPackedBytes: compiled.bsp.packedBytes
		},
		environment: {
			id: env.id,
			conceptId: env.conceptId,
			ontologyConceptId: env.ontologyConceptId,
			tilePreset: env.tilePreset
		},
		shaders,
		motion,
		linkedTuples,
		domainKvList
	};

	const packetHash = sha256HexSync(JSON.stringify(body));
	return Object.freeze({ ...body, packetHash });
}

/** Resolve active on-event shader alignments matching a given trigger/event reference. */
export function resolveOnEventShaderStateV1(
	packet: Pick<CrimeSceneModelPacketV1, 'shaders'>,
	trigger: (typeof SHADER_EVENT_TRIGGERS_V1)[number],
	eventRef: string
): readonly OnEventShaderAlignmentV1[] {
	return packet.shaders.onEventAlignments.filter(
		(align) => align.trigger === trigger && align.eventRef === eventRef
	);
}
