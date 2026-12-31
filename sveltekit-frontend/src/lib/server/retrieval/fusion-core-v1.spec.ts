// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { FusionContributionV1 } from './fusion-contribution-v1.js';
import {
	FUSION_CORE_RRF_K,
	fuseContributionsV1,
	fuseContributionsWithRevisionGuardV1,
} from './fusion-core-v1.js';

function makeContribution(
	overrides: Partial<FusionContributionV1> & {
		sourceRevision?: string;
		workspaceRevision?: string;
		representationRevision?: string;
	},
): FusionContributionV1 {
	const canonicalId = overrides.canonicalId ?? 'chunk-1';
	return {
		canonicalId,
		logicalLane: overrides.logicalLane ?? 'dense',
		rank: overrides.rank ?? 1,
		weight: overrides.weight ?? 1,
		executorId: overrides.executorId ?? 'qdrant-eg2-768',
		provenanceRefs: overrides.provenanceRefs ?? ['ref:1'],
		identityEnvelope: overrides.identityEnvelope ?? {
			canonicalId,
			packetKey: canonicalId,
			sourceRef: 'src/a.ts',
			sourceRevision: overrides.sourceRevision ?? 'sha256:revA',
			workspaceRevision: overrides.workspaceRevision ?? 'sha256:ws1',
			representationId: 'semantic_768_eg2_trt_rtx_v1',
			representationRevision: overrides.representationRevision ?? 'rep:v1',
			identityResolutionSource: 'exact',
		},
	};
}

describe('fusion-core-v1 revision conflict guard', () => {
	it('deduplicates same-lane executors to one vote and preserves distinct chunks', () => {
		const res = fuseContributionsWithRevisionGuardV1(
			[
				makeContribution({ canonicalId: 'chunk-1', executorId: 'qdrant', rank: 1 }),
				makeContribution({ canonicalId: 'chunk-1', executorId: 'pg18-exact', rank: 3 }),
				makeContribution({ canonicalId: 'chunk-2', executorId: 'qdrant', rank: 2 }),
			],
			{ expectedWorkspaceRevision: 'sha256:ws1', expectedRepresentationRevision: 'rep:v1' },
		);

		expect(res.rejectedConflicts).toEqual([]);
		expect(res.candidates.map((c) => c.canonicalId)).toEqual(['chunk-1', 'chunk-2']);
		expect(res.candidates[0]!.laneVotes).toHaveLength(1);
		expect(res.candidates[0]!.fusionScore).toBeCloseTo(1 / (FUSION_CORE_RRF_K + 1), 10);
	});

	it('rejects conflicting sourceRevision BEFORE fusion arithmetic', () => {
		const res = fuseContributionsWithRevisionGuardV1(
			[
				makeContribution({ canonicalId: 'chunk-1', executorId: 'qdrant', sourceRevision: 'sha256:revA', rank: 2 }),
				makeContribution({ canonicalId: 'chunk-1', executorId: 'pg18-exact', sourceRevision: 'sha256:revSTALE', rank: 1 }),
			],
			{ expectedWorkspaceRevision: 'sha256:ws1', expectedRepresentationRevision: 'rep:v1' },
		);

		expect(res.rejectedConflicts).toEqual([
			{
				canonicalId: 'chunk-1',
				executorId: 'pg18-exact',
				logicalLane: 'dense',
				reason: 'SOURCE_REVISION_CONFLICT',
			},
		]);
		expect(res.candidates).toHaveLength(1);
		// Conflicting rank-1 hit must NOT win the lane over the admitted rank-2 hit.
		expect(res.candidates[0]!.laneVotes[0]!.rank).toBe(2);
		expect(res.candidates[0]!.laneVotes[0]!.executorId).toBe('qdrant');
	});

	it('throws on conflict when onConflict=throw and keeps fuseContributionsV1 intact', () => {
		const conflicting = [
			makeContribution({ canonicalId: 'chunk-1', executorId: 'qdrant', sourceRevision: 'sha256:revA' }),
			makeContribution({ canonicalId: 'chunk-1', executorId: 'pg18-exact', sourceRevision: 'sha256:revB' }),
		];
		expect(() =>
			fuseContributionsWithRevisionGuardV1(conflicting, { onConflict: 'throw' }),
		).toThrow('FUSION_SOURCE_REVISION_CONFLICT:chunk-1:pg18-exact');

		// Legacy helper remains unchanged
		expect(fuseContributionsV1(conflicting)).toHaveLength(1);
	});
});
