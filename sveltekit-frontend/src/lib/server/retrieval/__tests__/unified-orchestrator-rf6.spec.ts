import { describe, expect, it } from 'vitest';
import { rankCandidates } from '../unified-orchestrator.js';

describe('unified-orchestrator RF6 single semantic vote', () => {
	it('fuses Qdrant and TurboVec only through the same canonical Postgres workspace binding', () => {
		const fusionIdentity = {
			canonicalId: 'chunk-canonical-1',
			chunkId: 'chunk-canonical-1',
			packetKey: 'packet-1',
			sourceRef: 'src/a.ts',
			sourceRevision: `sha256:${'a'.repeat(64)}`,
			workspaceRevision: `sha256:${'b'.repeat(64)}`,
			representationId: 'semantic_768',
			representationRevision: 'eg2-rev-1',
			identityResolutionSource: 'POSTGRES_CANONICAL_WORKSPACE_BINDING_V1',
		};
		const binding = {
			candidateId: 'chunk-canonical-1',
			qdrantPointId: 'qdrant-point-1',
			relative_path: 'src/a.ts',
			symbol: 'lookup',
			kind: 'function',
			packetKey: 'packet-1',
			sourceRef: 'src/a.ts',
			sourceRevision: fusionIdentity.sourceRevision,
			workspaceRevision: fusionIdentity.workspaceRevision,
			representationRevision: 'eg2-rev-1',
			evidenceRefs: [],
			revisionBinding: 'EXACT_BINDING' as const,
			packetBinding: 'LINEAGE_PROVEN' as const,
			fusionIdentity,
		};
		const ranked = rankCandidates(
			[{ id: 'qdrant-point-1', score: 0.91, payload: {} }],
			[{ id: 'chunk-canonical-1', score: 0.89, rank: 1 }],
			[],
			new Map([
				['qdrant-point-1', binding],
				['chunk-canonical-1', binding],
			]),
		);

		expect(ranked).toHaveLength(1);
		expect(ranked[0]?.id).toBe('chunk-canonical-1');
		expect(ranked[0]?.candidateId).toBe('chunk-canonical-1');
		expect(ranked[0]?.identity).toMatchObject({
			identitySource: 'POSTGRES_CANONICAL_V1',
			packetKey: 'packet-1',
			sourceRef: 'src/a.ts',
			sourceRevision: fusionIdentity.sourceRevision,
			workspaceRevision: fusionIdentity.workspaceRevision,
		});
		expect(ranked[0]?.ranks.qdrant_dense).toBe(1);
		expect(ranked[0]?.ranks.turbovec).toBe(1);
	});

	it('preserves TurboVec identity as explicitly unqualified provenance', () => {
		const ranked = rankCandidates(
			[],
			[{
				id: 'candidate-local-1',
				score: 0.91,
				rank: 1,
				identity: {
					packetKey: 'packet-advisory-only',
					sourceRef: 'src/a.ts',
					sourceRevision: 'sha256:source',
					workspaceRevision: 'sha256:workspace',
				},
			}],
			[],
			new Map(),
		);

		expect(ranked).toHaveLength(1);
		expect(ranked[0]?.identity).toMatchObject({
			packetKey: null,
			sourceRef: null,
			identitySource: 'NOT_AVAILABLE',
		});
		expect(ranked[0]?.qdrantPointId).toBeNull();
		expect(ranked[0]?.executorProvenance).toEqual({
			executor: 'turbovec',
			authority: 'PROPOSAL_ONLY',
			fusionEligibility: 'UNQUALIFIED',
			identity: {
				packetKey: 'packet-advisory-only',
				sourceRef: 'src/a.ts',
				sourceRevision: 'sha256:source',
				workspaceRevision: 'sha256:workspace',
			},
		});
	});

	it('does not fuse equal lane-local IDs across executors without a qualified identity envelope', () => {
		const qdrantHits = [
			{
				id: 'cand-a',
				score: 0.91,
				payload: { relative_path: 'src/a.ts', source_ref: 'src/a.ts' }
			},
			{
				id: 'cand-b',
				score: 0.85,
				payload: { relative_path: 'src/b.ts', source_ref: 'src/b.ts' }
			}
		];
		// cand-a appears in BOTH qdrant (rank 1) and turbovec (rank 1)
		const turboVecHits = [{ id: 'cand-a', score: 0.94, rank: 1 }];
		// cand-b appears in qdrant (rank 2) AND lexical (rank 1) -> two distinct logical lanes
		const rgLexicalHits = [{ id: 'cand-b', file: 'src/b.ts', line: 1, score: 10, rank: 1 }];

		const postgresMap = new Map<string, Record<string, unknown>>([
			['cand-a', { candidateId: 'cand-a', relative_path: 'src/a.ts', symbol: 'fnA', kind: 'fn' }],
			['cand-b', { candidateId: 'cand-b', relative_path: 'src/b.ts', symbol: 'fnB', kind: 'fn' }]
		]);

		const ranked = rankCandidates(qdrantHits, turboVecHits, rgLexicalHits, postgresMap, 10);
		const candA = ranked.filter((r) => r.id === 'cand-a');
		const candB = ranked.filter((r) => r.id === 'cand-b');

		expect(candA).toHaveLength(2);
		expect(candB).toHaveLength(2);
		const candBDense = candB.find((r) => r.ranks.qdrant_dense !== undefined)!;
		const candBLexical = candB.find((r) => r.ranks.rg_lexical !== undefined)!;
		expect(candBDense.score).toBeCloseTo(1.0 / 62, 6);
		expect(candBLexical.score).toBeCloseTo(0.6 / 61, 6);
		expect(candBDense.identity.identitySource).toBe('QDRANT_PAYLOAD_V1');
		expect(candBLexical.identity.identitySource).toBe('NOT_AVAILABLE');
	});
});
