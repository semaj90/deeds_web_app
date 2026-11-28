import { describe, expect, it } from 'vitest';
import {
	buildFrozenOakPromptPrefixV1,
	buildSaltedOakCacheKeyV1,
	filterSupersededCandidatesV1,
	pruneMbvh4Nodes4dV1,
} from './oak-cache-salt-mbvh4-v1';

describe('oak-cache-salt-mbvh4-v1', () => {
	it('salts OaK cache keys, stabilizes frozen prefix, and filters superseded/retired candidates', () => {
		const k1 = buildSaltedOakCacheKeyV1({
			oakKernelHash: 'sha256:' + '1'.repeat(64),
			workspaceRevision: 'sha256:' + 'a'.repeat(64),
			representationId: 'eg2_768',
			tasksId: 'task-42',
			featureLabel: 'retrieval_fusion',
		});
		const k2 = buildSaltedOakCacheKeyV1({
			oakKernelHash: 'sha256:' + '2'.repeat(64),
			workspaceRevision: 'sha256:' + 'a'.repeat(64),
			representationId: 'eg2_768',
			tasksId: 'task-42',
			featureLabel: 'retrieval_fusion',
		});
		expect(k1).not.toBe(k2);

		const p1 = buildFrozenOakPromptPrefixV1({
			oakKernelHash: 'sha256:' + '1'.repeat(64),
			schemaTerms: ['ATLASDOM:retrieval'],
			typedFunctions: ['search_dense'],
			dynamicEvidenceJson: '{"hit":"a.ts"}',
		});
		const p2 = buildFrozenOakPromptPrefixV1({
			oakKernelHash: 'sha256:' + '1'.repeat(64),
			schemaTerms: ['ATLASDOM:retrieval'],
			typedFunctions: ['search_dense'],
			dynamicEvidenceJson: '{"hit":"b.ts"}',
		});
		expect(p1.prefixSha256).toBe(p2.prefixSha256);

		const filtered = filterSupersededCandidatesV1(
			[
				{ id: 'keep', status: 'active', workspaceRevision: 'rev-1', tasksId: 't-active' },
				{ id: 'sup', status: 'superseded', workspaceRevision: 'rev-1', tasksId: 't-active' },
				{ id: 'old-rev', status: 'active', workspaceRevision: 'rev-0', tasksId: 't-active' },
				{ id: 'done-task', status: 'active', workspaceRevision: 'rev-1', tasksId: 't-done' },
			],
			'rev-1',
			['t-done'],
		);
		expect(filtered.map((c) => c.id)).toEqual(['keep']);
	});

	it('prunes non-overlapping MBVH4 4-wide cluster boxes', () => {
		const hits = pruneMbvh4Nodes4dV1(
			[
				{
					nodeId: 0,
					children: [
						{ clusterId: 1, featureLabel: 'hot', min4d: [0, 0, 0, 0], max4d: [1, 1, 1, 1] },
						{ clusterId: 2, featureLabel: 'far', min4d: [5, 5, 5, 5], max4d: [6, 6, 6, 6] },
					],
				},
			],
			[0.5, 0.5, 0.5, 0.5],
			[1.5, 1.5, 1.5, 1.5],
		);
		expect(hits.map((h) => h.clusterId)).toEqual([1]);
	});
});
