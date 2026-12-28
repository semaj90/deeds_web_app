// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	CRIME_SCENE_MODEL_PACKET_SCHEMA_V1,
	buildCrimeSceneModelPacketV1,
	resolveOnEventShaderStateV1,
	validateDomainKvLinkedListV1
} from './crime-scene-reconstruction-helpers-v1.js';
import { STARTER_ASSET_BLUEPRINTS_V1 } from './procedural-asset-factory-v1.js';

describe('crime-scene-reconstruction-helpers-v1', () => {
	it('builds a deterministic JSON model packet tying recipe, shaders, motion, ontology tuples, and KV linked list', () => {
		const input = {
			blueprint: STARTER_ASSET_BLUEPRINTS_V1.sedan_140t,
			worldEnvId: 'gas_station' as const,
			shaders: {
				originalPrimitiveShader: 'mesh-lambert-flat' as const,
				customShader: 'retro-n64' as const,
				onEventAlignments: [
					{
						alignmentId: 'highlight-on-conflict',
						trigger: 'ON_CONFLICT' as const,
						eventRef: 'alibi-timestamp-clash',
						targetPartIds: ['body_hull', 'cabin_roof'],
						shaderId: 'retro-toon' as const,
						durationMs: 2500,
						uniforms: { uSteps: 4, uTintHex: '#b83d32', uRim: 0.8 }
					}
				]
			},
			motion: {
				encoding: 'packed_pose_16b_v1' as const,
				tickHz: 60,
				durationMs: 4000,
				sampleCount: 240
			}
		};

		const p1 = buildCrimeSceneModelPacketV1(input);
		const p2 = buildCrimeSceneModelPacketV1(input);

		expect(p1.schema).toBe(CRIME_SCENE_MODEL_PACKET_SCHEMA_V1);
		expect(p1.authority).toBe('GENERATED_ILLUSTRATIVE_BLOCKOUT');
		expect(p1.packetHash).toBe(p2.packetHash);
		expect(p1.model.estimatedTris).toBe(136);
		expect(p1.model.bspTier).toBe('L1D_FIT');
		expect(p1.shaders.onEventAlignments).toHaveLength(1);
		expect(p1.environment.ontologyConceptId).toBe('pa:space.outdoor-zone.parking-lot');
		expect(resolveOnEventShaderStateV1(p1, 'ON_CONFLICT', 'alibi-timestamp-clash')).toHaveLength(1);
		expect(resolveOnEventShaderStateV1(p1, 'ON_SELECT', 'other')).toHaveLength(0);
		expect(p1.motion.encoding).toBe('packed_pose_16b_v1');
		// 2 root tuples (LOCATED_IN, HAS_APPEARANCE) + 9*2 part tuples + 1 BOUND_TO_EVENT = 21
		expect(p1.linkedTuples).toHaveLength(21);

		const kvCheck = validateDomainKvLinkedListV1(p1.domainKvList);
		expect(kvCheck.valid).toBe(true);
		expect(kvCheck.headKey).toBe('asset.name');
		expect(kvCheck.tailKey).toBe('ontology.tuple_count');
		expect(kvCheck.length).toBe(11);
	});

	it('rejects unknown part IDs in on-event shader alignments and detects KV cycles or dangling links', () => {
		expect(() =>
			buildCrimeSceneModelPacketV1({
				blueprint: STARTER_ASSET_BLUEPRINTS_V1.oak_tree_ultra_low,
				shaders: {
					onEventAlignments: [
						{
							alignmentId: 'bad-target',
							trigger: 'TRIGGER_ENTER',
							eventRef: 'zone-1',
							targetPartIds: ['missing_part'],
							shaderId: 'ps1-postprocess'
						}
					]
				}
			})
		).toThrow(/SHADER_EVENT_UNKNOWN_PART/);

		const cycle = validateDomainKvLinkedListV1([
			{ index: 0, key: 'a', value: 1, domain: 'asset', conceptId: 'object.prop', tupleId: null, nextKey: 'b' },
			{ index: 1, key: 'b', value: 2, domain: 'shader', conceptId: 'rendering.lod', tupleId: null, nextKey: 'a' }
		]);
		expect(cycle.valid).toBe(false);
		expect(cycle.errors.some((e) => e.includes('cycle'))).toBe(true);

		const dangling = validateDomainKvLinkedListV1([
			{ index: 0, key: 'a', value: 1, domain: 'asset', conceptId: 'object.prop', tupleId: null, nextKey: 'missing' }
		]);
		expect(dangling.valid).toBe(false);
		expect(dangling.errors.some((e) => e.includes('dangling'))).toBe(true);
	});
});
