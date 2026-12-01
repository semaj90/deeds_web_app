/**
 * Lightweight EmbeddingGemma 2 text recipe owner.
 * Kept separate from ONNX runtime loading so deterministic preparation and
 * token-boundary checks do not initialize image/audio/runtime dependencies.
 */
export const EMBEDDINGGEMMA2_ONNX_TEXT_RECIPES_V1 = {
	document: { prefix: 'title: none | text: ', revision: 'atlas.embeddinggemma2.text-document-title-none-q8.v1' },
	query: { prefix: 'task: search result | query: ', revision: 'atlas.embeddinggemma2.text-search-query-q8.v1' },
} as const;

export type EmbeddingGemma2TextKindV1 = keyof typeof EMBEDDINGGEMMA2_ONNX_TEXT_RECIPES_V1;
