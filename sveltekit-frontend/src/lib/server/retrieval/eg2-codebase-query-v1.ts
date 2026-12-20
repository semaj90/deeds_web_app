import { createHash } from 'node:crypto';
import {
	EG2_VERIFIED_8094_MANIFEST_SHA256,
	createEmbeddingGemma2Onnx8094ExecutorV1,
} from '$lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { encodeCodeRetrievalQuery } from '$lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';

/**
 * Query side of dense code search over `codebase_chunk_eg2_embeddings`.
 * Read-only. These vectors must never be compared with EmbeddingGemma 1 vectors
 * (`content_embedding_768`, TurboVec, Qdrant `codebase_chunks_768` and `_768_v2`).
 */
export const EG2_CODEBASE_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

/** Stored corpus vectors the :8094 query encoder was checked against (cosine >= 0.9999, 60 chunks, 2026-12-17). */
export const EG2_STORED_MODEL_REVISION =
	'eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd';

export { EG2_VERIFIED_8094_MANIFEST_SHA256 };

/** `task: code retrieval | query: {text}`. Change this whenever the formatted query bytes change. */
export const EG2_CODE_QUERY_RECIPE_REVISION = 'embeddinggemma2.code-query.v1';

/** UTF-16 code units of the caller's query that are embedded. Longer queries are cut and reported. */
export const EG2_CODE_QUERY_MAX_CHARS = 1000;

export interface Eg2CodeQueryEvidenceV1 {
	representationId: string;
	documentModelRevision: string;
	queryModelRevision: string;
	workerManifestSha256: string;
	queryRecipeRevision: string;
	/** `sha256:` over the exact UTF-8 bytes sent to the encoder. */
	formattedQueryChecksum: string;
	/** `sha256:` over the 768 components as little-endian float32, the same bytes Go's `vectorChecksum` hashes. */
	vectorSha256: string;
	queryChars: number;
	truncated: boolean;
	executorId: string;
	executorRevision: string;
	executionMs: number;
}

export interface Eg2CodeQueryResultV1 extends Eg2CodeQueryEvidenceV1 {
	vector: Float32Array;
}

export function eg2VectorSha256V1(vector: Float32Array): string {
	const bytes = new DataView(new ArrayBuffer(vector.length * 4));
	vector.forEach((value, index) => bytes.setFloat32(index * 4, value, true));
	return `sha256:${createHash('sha256').update(new Uint8Array(bytes.buffer)).digest('hex')}`;
}

/** The only EG2 code-query embedding path: the worker identity is re-verified on every call. */
export async function embedEg2CodeQueryV1(
	query: string,
	options: { signal?: AbortSignal; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<Eg2CodeQueryResultV1> {
	const timeout = AbortSignal.timeout(options.timeoutMs ?? 10_000);
	const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
	const fetchImpl = options.fetchImpl ?? fetch;
	const executor = createEmbeddingGemma2Onnx8094ExecutorV1({
		artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256,
		fetchImpl: (url, init) => fetchImpl(url, { ...init, signal }),
	});
	let kept = query.slice(0, EG2_CODE_QUERY_MAX_CHARS);
	// Do not leave half of a surrogate pair at the cut.
	if (kept.length < query.length && /[\uD800-\uDBFF]$/.test(kept)) kept = kept.slice(0, -1);
	const formatted = encodeCodeRetrievalQuery(kept);
	const embedded = await executor.embedNative768(formatted.formattedText);
	const vector = new Float32Array(embedded.vector);
	return {
		vector,
		representationId: EG2_CODEBASE_REPRESENTATION_ID,
		documentModelRevision: EG2_STORED_MODEL_REVISION,
		queryModelRevision: embedded.modelRevision,
		workerManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256,
		queryRecipeRevision: EG2_CODE_QUERY_RECIPE_REVISION,
		formattedQueryChecksum: `sha256:${formatted.formattedTextChecksum}`,
		vectorSha256: eg2VectorSha256V1(vector),
		queryChars: query.length,
		truncated: kept.length < query.length,
		executorId: embedded.executor,
		executorRevision: embedded.executorRevision,
		executionMs: embedded.execMs,
	};
}
