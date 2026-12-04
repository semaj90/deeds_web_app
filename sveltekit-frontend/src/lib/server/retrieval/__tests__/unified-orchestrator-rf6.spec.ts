import { describe, expect, it } from 'vitest';
import { rankCandidates } from '../unified-orchestrator.js';

describe('unified-orchestrator RF6 single semantic vote', () => {
	it('collapses qdrant_dense and turbovec hits for the same candidate into one semantic vote (stronger single contribution, not sum)', () => {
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
		const candA = ranked.find((r) => r.id === 'cand-a');
		const candB = ranked.find((r) => r.id === 'cand-b');

		expect(candA).toBeDefined();
		expect(candB).toBeDefined();
		// cand-a has only 1 logical lane ('semantic') -> stronger single contribution = 1.0 / (60 + 1)
		expect(candA!.score).toBeCloseTo(1.0 / 61, 6);
		// cand-b has 2 distinct logical lanes ('semantic' rank 2 + 'lexical' rank 1) -> beats cand-a
		expect(candB!.score).toBeCloseTo(1.0 / 62 + 0.6 / 61, 6);
		expect(ranked[0].id).toBe('cand-b');
	});
});
