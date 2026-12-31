/**
 * TypeScript parity helper for graded QRELS evaluation (Recall@K with grade>=2
 * + NDCG@K preserving 3 > 2 > 1 > 0). Matches Python
 * `shortlist_rescore_paginate_v1.evaluate_graded_qrels_v1`.
 */
export interface GradedQrelsMetricsV1 {
	readonly recallAtK: number;
	readonly ndcgAtK: number;
	readonly relevantHits: number;
	readonly relevantTotal: number;
}

export function evaluateGradedQrelsV1(
	rankedIds: readonly string[],
	grades: Readonly<Record<string, number>>,
	options: { k?: number; minRelevantGrade?: number } = {}
): GradedQrelsMetricsV1 {
	const k = options.k ?? 10;
	const minRelevantGrade = options.minRelevantGrade ?? 2;
	const top = rankedIds.slice(0, k);
	const relevantTotal = Object.values(grades).filter((g) => g >= minRelevantGrade).length;
	const relevantHits = top.filter((id) => (grades[id] ?? 0) >= minRelevantGrade).length;
	const recallAtK = relevantTotal > 0 ? Number((relevantHits / relevantTotal).toFixed(6)) : 0;

	const dcg = (ids: readonly string[]) =>
		ids.reduce((acc, id, idx) => acc + (2 ** Math.max(0, grades[id] ?? 0) - 1) / Math.log2(idx + 2), 0);

	const idealGrades = Object.values(grades)
		.filter((g) => g > 0)
		.sort((a, b) => b - a)
		.slice(0, k);
	const idcg = idealGrades.reduce((acc, g, idx) => acc + (2 ** g - 1) / Math.log2(idx + 2), 0);
	const ndcgAtK = idcg > 0 ? Number((dcg(top) / idcg).toFixed(6)) : 0;

	return { recallAtK, ndcgAtK, relevantHits, relevantTotal };
}
