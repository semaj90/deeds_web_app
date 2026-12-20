/**
 * EmbeddingGemma 2 meaning-based search for case recommendations, side by side with the current lane.
 * Off unless RECOMMENDATIONS_SEMANTIC_PROFILE=eg2. It searches only its own collections, which are built by
 * scripts/atlas/build-legal-eg2-projection-v1.mts, so query and document vectors share one model.
 * Fails closed: it never falls back to vectors from another model.
 */
import {
	EG2_VERIFIED_8094_MANIFEST_SHA256,
	createEmbeddingGemma2Onnx8094ExecutorV1,
} from '$lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { encodeRetrievalQuery } from '$lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { requireDocumentEmbeddingV1 } from '$lib/server/workers/document-embedding-guard.js';
import { qdrant } from '$lib/server/vector/qdrant-manager.js';

export const LEGAL_EG2_REPRESENTATION_ID = 'legal_semantic_768_eg2_q8_doc_v1';
export const LEGAL_EG2_COLLECTIONS = {
	documents: 'legal_documents_eg2_768_v1',
	evidence: 'evidence_items_eg2_768_v1',
} as const;

export const isEg2RecommendationProfile = (value = process.env.RECOMMENDATIONS_SEMANTIC_PROFILE): boolean => value === 'eg2';

export interface Eg2CaseHit {
	id: string;
	title: string;
	score: number;
	collection: string;
}

interface Dependencies {
	embed?: (formattedQuery: string) => Promise<{ vector: ArrayLike<number>; modelRevision: string }>;
	search?: (params: { collection: string; queryVector: number[]; vectorName: string; filter: Record<string, string>; limit: number }) => Promise<{
		results?: Array<{ id: string | number; score: number; payload?: Record<string, unknown> | null }>;
	}>;
}

export async function searchEg2CaseCandidates(query: string, caseId: string, limit: number, deps: Dependencies = {}): Promise<Eg2CaseHit[]> {
	if (!query.trim() || !caseId) return [];
	const embed = deps.embed ?? ((text: string) => createEmbeddingGemma2Onnx8094ExecutorV1({ artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256 }).embedNative768(text));
	const search = deps.search ?? ((params) => qdrant.denseSearch(params as never));

	const embedded = await embed(encodeRetrievalQuery(query).formattedText);
	const queryVector = requireDocumentEmbeddingV1(Array.from(embedded.vector));

	const hits: Eg2CaseHit[] = [];
	for (const collection of Object.values(LEGAL_EG2_COLLECTIONS)) {
		const response = await search({ collection, queryVector, vectorName: 'content', filter: { case_id: caseId }, limit });
		for (const result of response.results ?? []) {
			const payload = result.payload ?? {};
			// Re-check what the filter promised, and refuse vectors made by another model or recipe.
			if (payload.case_id !== caseId) continue;
			if (payload.representation_id !== LEGAL_EG2_REPRESENTATION_ID || payload.model_revision !== embedded.modelRevision) continue;
			hits.push({ id: String(result.id), title: String(payload.title || 'Untitled'), score: result.score, collection });
		}
	}
	return hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit);
}
