import { createHash } from 'node:crypto';
import type pg from 'pg';
import { encodeRetrievalDocument, EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1 } from '../embedding/embeddinggemma-task-representation-v1.js';

import {
	validateEg2BatchExecutionReceiptV1,
	type Eg2BatchExecutionReceiptRowV1,
} from '../execution/topk-execution-receipt-v1.js';
import type {
	CanonicalEg2EvidenceV1,
	ProvenChunkReadbackV1,
} from './task-to-ace-vertical-slice-v1.js';

const STORED_RTX_REPRESENTATION = 'semantic_768_eg2_trt_rtx_v1';
const SHA256 = /^[a-f0-9]{64}$/;

function digest(bytes: Uint8Array): string {
	return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function parseStoredFp32(hex: unknown): { vectorBytes: Uint8Array; vectorSha256: string } | null {
	// pgvector vector_send emits a big-endian dimension/reserved header and FP32 values.
	if (typeof hex !== 'string' || hex.length !== (4 + 768 * 4) * 2 || !/^[0-9a-f]+$/i.test(hex)) return null;
	const wire = Buffer.from(hex, 'hex');
	if (wire.readUInt16BE(0) !== 768 || wire.readUInt16BE(2) !== 0) return null;
	const vectorBytes = Uint8Array.from(wire.subarray(4).swap32());
	const view = new DataView(vectorBytes.buffer);
	let normSquared = 0;
	for (let i = 0; i < 768; i += 1) {
		const value = view.getFloat32(i * 4, true);
		if (!Number.isFinite(value)) return null;
		normSquared += value * value;
	}
	if (!Number.isFinite(normSquared) || Math.abs(normSquared - 1) > 0.002) return null;
	return { vectorBytes, vectorSha256: digest(vectorBytes) };
}

/**
 * Read PG18's canonical EG2 FP32 vector together with the immutable inference
 * receipt that binds its exact float32 bytes to the original 768D model output. This is read-only;
 * missing, duplicate, stale, or mismatched rows are rejected as a whole.
 */
export async function readCanonicalEg2EvidenceV1(
	pool: Pick<pg.Pool, 'query'>,
	chunks: readonly ProvenChunkReadbackV1[],
): Promise<readonly CanonicalEg2EvidenceV1[]> {
	if (chunks.length === 0 || chunks.length > 8) throw new Error('EG2_CANONICAL_READBACK_CHUNK_COUNT_INVALID');
	const ids = chunks.map((chunk) => chunk.chunkRowId);
	if (new Set(ids).size !== ids.length) throw new Error('EG2_CANONICAL_READBACK_DUPLICATE_CHUNK_ID');
	let result: { rows: Record<string, unknown>[] };
	try {
		result = await pool.query<Record<string, unknown>>(
		`SELECT c.id::text AS chunk_row_id,
		        c.chunk_id::text AS canonical_chunk_id,
		        c.source_ref,
		        c.source_revision,
		        c.content AS chunk_content,
		        c.workspace_revision,
		        e.representation_id,
		        e.model_revision,
		        e.input_sha256,
		        encode(vector_send(e.embedding_fp32), 'hex') AS embedding_fp32_wire_hex,
		        r.execution_id, r.workflow_id, r.action_id, r.dag_node_id, r.stage,
		        r.logical_lane, r.algorithm_class, r.algorithm, r.geometry, r.metric,
		        r.compute_backend, r.compilation_mode, r.transport, r.serialization,
		        r.source_snapshot_revision, r.representation_revision,
		        r.graph_snapshot_revision, r.relationship_snapshot_revision,
		        r.input_checksum, r.output_checksum, r.manifest_checksum, r.manifest,
		        receipt_row.item AS receipt_row
		   FROM public.codebase_chunk_index c
	   JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id = c.id
	   JOIN public.atlas_algorithm_execution_receipts r
	     ON r.algorithm_class = 'embedding_inference'
	    AND r.algorithm = 'embeddinggemma2'
	    AND r.manifest->>'schema' = 'atlas.eg2-batch-row-provenance.v1'
	   CROSS JOIN LATERAL jsonb_array_elements(r.manifest->'rows') AS receipt_row(item)
	  WHERE c.id = ANY($1::uuid[])
	    AND receipt_row.item->>'sourceId' = c.id::text
	    AND e.representation_id = $2
	    AND e.embedding_fp32 IS NOT NULL
	    AND r.manifest->>'representationId' = e.representation_id
	    AND r.manifest->>'modelRevision' = e.model_revision
	    AND EXISTS (
		      SELECT 1 FROM public.atlas_workspace_source_bindings original
		      WHERE original.workspace_revision = r.source_snapshot_revision
		        AND original.canonical_source_ref = c.source_ref AND original.source_revision = c.source_revision
		        AND original.content_digest = c.file_content_hash
		        AND original.binding_checksum = receipt_row.item->>'bindingChecksum'
		        AND original.repo_id = ($4::text[])[array_position($1::uuid[], c.id)]
	    )
	    AND r.representation_revision = r.manifest->>'representationRevision'
		    AND (c.workspace_revision = ($3::text[])[array_position($1::uuid[], c.id)] OR EXISTS (
		      SELECT 1 FROM public.atlas_workspace_source_bindings b
		      WHERE b.repo_id = ($4::text[])[array_position($1::uuid[], c.id)]
		        AND b.workspace_revision = ($3::text[])[array_position($1::uuid[], c.id)]
		        AND b.canonical_source_ref = c.source_ref AND b.source_revision = c.source_revision
		        AND b.content_digest = c.file_content_hash
		    ))
	  ORDER BY c.id::text, r.execution_id`,
		[ids, STORED_RTX_REPRESENTATION, chunks.map(c => c.workspaceRevision), chunks.map(c => c.repositoryId ?? '')],
		);
	} catch (error) {
		if (typeof error === 'object' && error !== null && 'code' in error && error.code === '42703') {
			throw new Error('EG2_FP32_CANONICAL_STORAGE_UNAVAILABLE');
		}
		throw error;
	}
	const byId = new Map<string, Record<string, unknown>>();
	for (const row of result.rows) {
		const id = String(row.chunk_row_id ?? '');
		if (!id || byId.has(id)) throw new Error('EG2_CANONICAL_READBACK_RECEIPT_MISSING_OR_AMBIGUOUS');
		byId.set(id, row);
	}
	if (byId.size !== chunks.length) throw new Error('EG2_CANONICAL_READBACK_ROW_MISSING');

	const out: CanonicalEg2EvidenceV1[] = [];
	for (const chunk of chunks) {
		const row = byId.get(chunk.chunkRowId)!;
		const receipt = {
			execution_id: row.execution_id,
			workflow_id: row.workflow_id,
			action_id: row.action_id,
			dag_node_id: row.dag_node_id,
			stage: row.stage,
			logical_lane: row.logical_lane,
			algorithm_class: row.algorithm_class,
			algorithm: row.algorithm,
			geometry: row.geometry,
			metric: row.metric,
			compute_backend: row.compute_backend,
			compilation_mode: row.compilation_mode,
			transport: row.transport,
			serialization: row.serialization,
			source_snapshot_revision: row.source_snapshot_revision,
			representation_revision: row.representation_revision,
			graph_snapshot_revision: row.graph_snapshot_revision,
			relationship_snapshot_revision: row.relationship_snapshot_revision,
			input_checksum: row.input_checksum,
			output_checksum: row.output_checksum,
			manifest_checksum: row.manifest_checksum,
			manifest: row.manifest,
		} as unknown as Eg2BatchExecutionReceiptRowV1;
		validateEg2BatchExecutionReceiptV1(receipt);
		const manifest = receipt.manifest;
		const receiptRow = manifest.rows.find((item) => item.sourceId === chunk.chunkRowId);
		const recipe = manifest.inputRecipe;
		const vector = parseStoredFp32(row.embedding_fp32_wire_hex);
		const expectedFp32Sha = receiptRow?.fp32OutputSha256;
		// Reconstruct the exact document recipe used by the corpus builder. Matching
		// database and receipt digests alone cannot establish the input bytes.
		let actualInputSha256: string | null = null;
		if (typeof row.chunk_content === 'string' && row.chunk_content.trim()
			&& recipe?.corpusPromptRevision === EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1) {
			const formatted = encodeRetrievalDocument(row.chunk_content, chunk.sourceRef);
			actualInputSha256 = formatted.formattedTextChecksum;
		}
		if (vector && SHA256.test(String(expectedFp32Sha ?? ''))
			&& vector.vectorSha256 !== `sha256:${expectedFp32Sha}`) {
			throw new Error('EG2_CANONICAL_READBACK_FP32_DIGEST_MISMATCH');
		}
		if (!receiptRow || !recipe || !vector || !SHA256.test(String(expectedFp32Sha ?? ''))
			|| receiptRow.chunkId !== chunk.canonicalChunkId
			|| (chunk.sourceSpan != null && (receiptRow.startByte !== chunk.sourceSpan.start
				|| receiptRow.endByte !== chunk.sourceSpan.end))
			|| row.representation_id !== STORED_RTX_REPRESENTATION
			|| row.source_ref !== chunk.sourceRef
			|| row.source_revision !== chunk.sourceRevision || row.workspace_revision !== (chunk.embeddingWorkspaceRevision ?? chunk.workspaceRevision)
			|| receiptRow.sourceRef !== chunk.sourceRef || receiptRow.sourceRevision !== chunk.sourceRevision
			|| receiptRow.chunkId !== chunk.canonicalChunkId || row.input_sha256 !== receiptRow.inputSha256
			|| actualInputSha256 !== receiptRow.inputSha256
			|| typeof row.chunk_content !== 'string' || createHash('sha256').update(row.chunk_content, 'utf8').digest('hex') !== receiptRow.chunkSha256
			|| manifest.admittedWorkspaceRevision !== row.source_snapshot_revision
			|| (chunk.representationRevision !== null && manifest.representationRevision !== chunk.representationRevision)
			|| recipe.modelId !== 'google/embeddinggemma-2') {
			throw new Error('EG2_CANONICAL_READBACK_IDENTITY_OR_VECTOR_MISMATCH');
		}
		out.push({
			chunkRowId: chunk.chunkRowId,
			packetKey: chunk.packetKey,
			sourceRef: chunk.sourceRef,
			sourceRevision: chunk.sourceRevision,
			workspaceRevision: chunk.workspaceRevision,
			representationRevision: manifest.representationRevision!,
			modelId: 'google/embeddinggemma-2',
			modelArtifactSha256: `sha256:${manifest.modelArtifactSha256}`,
			modelRevision: String(row.model_revision),
			tokenizerSha256: `sha256:${manifest.tokenizerSha256}`,
			inputRecipeSha256: `sha256:${manifest.inputRecipeSha256}`,
			inputSha256: `sha256:${receiptRow.inputSha256}`,
			vectorSha256: vector.vectorSha256,
			vectorBytes: vector.vectorBytes,
			executionReceiptSha256: `sha256:${receipt.manifest_checksum}`,
			receiptVerified: true,
			recipeBinding: {
				engineSha256: `sha256:${recipe.engineSha256}`,
				contextModelSha256: `sha256:${recipe.contextModelSha256}`,
				corpusPromptRevision: recipe.corpusPromptRevision,
				maxTokens: recipe.maxTokens,
			},
		});
	}
	return out;
}
