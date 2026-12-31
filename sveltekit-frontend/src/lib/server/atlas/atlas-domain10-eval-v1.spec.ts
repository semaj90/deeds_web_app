import { describe, expect, it } from 'vitest';
import { evaluateGradedQrelsV1 } from './atlas-domain10-eval-v1.js';

describe('evaluateGradedQrelsV1 (TS/Python parity)', () => {
	it('matches Python Recall@K (grade>=2) and NDCG@K exactly', () => {
		const subOptimal = evaluateGradedQrelsV1(
			['c1', 'c2', 'c3'],
			{ c1: 3, c2: 2, c3: 0, c4: 1 },
			{ k: 3, minRelevantGrade: 2 }
		);
		expect(subOptimal.recallAtK).toBe(1);
		expect(subOptimal.ndcgAtK).toBe(0.946768);
		expect(subOptimal.relevantHits).toBe(2);
		expect(subOptimal.relevantTotal).toBe(2);

		const ideal = evaluateGradedQrelsV1(
			['c1', 'c2', 'c4'],
			{ c1: 3, c2: 2, c3: 0, c4: 1 },
			{ k: 3, minRelevantGrade: 2 }
		);
		expect(ideal.ndcgAtK).toBe(1);
	});
});
