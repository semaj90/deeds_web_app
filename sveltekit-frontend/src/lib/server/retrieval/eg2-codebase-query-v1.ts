import { createEmbeddingGemma2Onnx8094ExecutorV1 } from '$lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { encodeCodeRetrievalQuery } from '$lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';

/**
 * Query side of dense code search over `codebase_chunk_eg2_embeddings`.
 * Read-only. These vectors must never be compared with EmbeddingGemma 1 vectors
 * (`content_embedding_768`, TurboVec, the Qdrant code collections).
 */
export const EG2_CODEBASE_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

/** Stored corpus vectors the :8094 query encoder was checked against (cosine >= 0.9999, 60 chunks, 2026-12-17). */
export const EG2_STORED_MODEL_REVISION =
	'eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd';

/** The :8094 build that check ran against. A rebuilt worker needs the check re-run before this changes. */
export const EG2_VERIFIED_8094_MANIFEST_SHA256 = 'a25ef6d6cb982b1473105bfd8a0c7d6c4af9d8ff0266ca8a2d40f404fc7984f5';

export async function embedEg2CodeQueryV1(query: string): Promise<Float32Array> {
	const signal = AbortSignal.timeout(10_000);
	const executor = createEmbeddingGemma2Onnx8094ExecutorV1({
		artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256,
		fetchImpl: (url, init) => fetch(url, { ...init, signal }),
	});
	const { formattedText } = encodeCodeRetrievalQuery(query.slice(0, 1000));
	return new Float32Array((await executor.embedNative768(formattedText)).vector);
}
