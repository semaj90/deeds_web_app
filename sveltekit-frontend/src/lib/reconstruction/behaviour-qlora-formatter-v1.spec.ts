import { describe, expect, it } from 'vitest';
import type { BehaviourRegistryV1 } from '$lib/server/reconstruction/behaviour-training/behaviour-training-registry-v1.js';
import { formatBehaviourRegistryForQloraV1 } from './behaviour-qlora-formatter-v1';

describe('behaviour-qlora-formatter-v1', () => {
	const belowFloorRegistry: BehaviourRegistryV1 = {
		schema: 'atlas.behaviour-training-registry.v1',
		splitSeed: 'seed-1',
		examples: [
			{
				exampleId: 'ex-1',
				label: 'INSPECT',
				provenanceClass: 'LICENSED_DATASET',
				sourceSha256: 'sha256:' + 'a'.repeat(64),
				trackId: 'track-1',
				frameCount: 12,
				sequenceSha256: 'sha256:' + 'b'.repeat(64),
				split: 'train',
			},
		],
		rejected: [],
		coverage: {
			IDLE: { train: 0, validation: 0, test: 0, total: 0, nonSynthetic: 0 },
			WALK: { train: 0, validation: 0, test: 0, total: 0, nonSynthetic: 0 },
			INSPECT: { train: 1, validation: 0, test: 0, total: 1, nonSynthetic: 1 },
			REACH: { train: 0, validation: 0, test: 0, total: 0, nonSynthetic: 0 },
		},
		readiness: { status: 'BELOW_FLOOR', reviewedNonSynthetic: 1, shortfalls: ['total:1/200'] },
		manifestSha256: 'sha256:' + 'c'.repeat(64),
	};

	it('fails closed below readiness floor unless allowBelowFloorDryRun is set', () => {
		expect(() => formatBehaviourRegistryForQloraV1(belowFloorRegistry)).toThrow(
			'BEHAVIOUR_REGISTRY_BELOW_FLOOR:1',
		);

		const dry = formatBehaviourRegistryForQloraV1(belowFloorRegistry, { allowBelowFloorDryRun: true });
		expect(dry.dryRunOnly).toBe(true);
		expect(dry.records).toHaveLength(1);
		expect(dry.records[0].output.label).toBe('INSPECT');
		expect(dry.canonicalAuthority).toBe(false);
	});
});
