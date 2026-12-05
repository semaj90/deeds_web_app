// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { combineRRFLanes, testRRFCombiner } from '../rrf-combiner-utils.js';

describe('rrf-combiner-utils inline self-test (RF6/RF7 FusionCoreV1 delegation check)', () => {
  it('all 6 built-in arithmetic cases pass after delegating to fuseContributionsV1', () => {
    const result = testRRFCombiner();
    for (const t of result.tests) {
      expect(t.pass, `case failed: ${t.name}`).toBe(true);
    }
    expect(result.pass).toBe(true);
  });
});

describe('combineRRFLanes id normalization (KERNEL-REAL-02 blocker 1)', () => {
	it('does not throw on numeric or missing ids and isolates unqualified IDs by lane', () => {
    const lane = (id: unknown) => ({ id: id as string, rank: 1, rrfContribution: 0.01 });
    const result = combineRRFLanes(
      new Map([
        ['dense_vector', [lane(42), lane(undefined), lane(null), lane('  ')]],
        ['turbovec', [lane('42')]],
      ]),
    );
		expect(result).toHaveLength(2);
		expect(result.every((r) => r.identityStatus === 'LANE_LOCAL_UNQUALIFIED')).toBe(true);
		expect(result.every((r) => r.sourceCount === 1)).toBe(true);
		expect(new Set(result.map((r) => r.fusionKey)).size).toBe(2);
  });

	it('does not merge same source paths when revision-qualified chunk identities differ', () => {
		const envelope = (canonicalId: string, chunkId: string) => ({
			canonicalId, packetKey: 'same-packet', chunkId, sourceRef: 'src/shared.ts',
			sourceRevision: `sha256:${'a'.repeat(64)}`, workspaceRevision: `sha256:${'b'.repeat(64)}`,
			representationId: 'semantic_768', representationRevision: 'eg2-v1',
			identityResolutionSource: 'fixture-lineage',
		});
		const result = combineRRFLanes(new Map([
			['qdrant_dense', [{ id: 'same-point', rank: 1, rrfContribution: 0.02, logicalLane: 'semantic', executorId: 'qdrant', identityEnvelope: envelope('chunk-a', 'chunk-a') }]],
			['turbovec', [{ id: 'same-point', rank: 1, rrfContribution: 0.02, logicalLane: 'semantic', executorId: 'turbovec', identityEnvelope: envelope('chunk-b', 'chunk-b') }]],
		]));
		expect(result).toHaveLength(2);
		expect(result.map((hit) => hit.identityStatus)).toEqual(['REVISION_QUALIFIED', 'REVISION_QUALIFIED']);
		expect(new Set(result.map((hit) => hit.fusionKey)).size).toBe(2);
	});
});
