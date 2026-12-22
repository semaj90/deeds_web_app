import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { buildEg2BatchExecutionReceiptV1 } from '../execution/topk-execution-receipt-v1.js';
import { readCanonicalEg2EvidenceV1 } from './canonical-eg2-evidence-reader-v1.js';
import { encodeRetrievalDocument, EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1 } from '../embedding/embeddinggemma-task-representation-v1.js';

const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
function vectorWireHex(values: readonly number[]): string {
	const wire = Buffer.alloc(4 + values.length * 4);
	wire.writeUInt16BE(values.length, 0);
	values.forEach((value, index) => wire.writeFloatBE(value, 4 + index * 4));
	return wire.toString('hex');
}
const sourceId = 'a8c7c089-31f8-4ce7-94d2-bc43d419e53a';
const runId = '6fae5981-2f79-4fb4-8e92-72fa53b4b7a1';
const batchRequestId = '38c98507-e6eb-4876-9b53-29d6efcfe438';
const sourceRevision = `sha256:${sha('source')}`;
const workspaceRevision = `sha256:${sha('workspace')}`;
const chunkContent = 'export const example = 1;';
const inputSha256 = encodeRetrievalDocument(chunkContent, 'src/example.ts').formattedTextChecksum;
const modelRevision = 'embeddinggemma2-trt-rtx-v1';
const representationId = 'semantic_768_eg2_trt_rtx_v1';
const recipe = {
	schema: 'atlas.eg2-embedding-input-recipe.v1' as const,
	modelId: 'google/embeddinggemma-2' as const,
	compileReceiptSha256: sha('compile'),
	sourceGraphSha256: sha('graph'),
	weightsSha256: sha('weights'),
	contextModelSha256: sha('context'),
	engineSha256: sha('engine'),
	ortVersion: '1.23.2',
	modelRevision,
	tokenizerSha256: sha('tokenizer'),
	representationId,
	maxTokens: 512,
	corpusPromptRevision: EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1,
	encoderRevision: 'embeddinggemma2-corpus-encoder-v1' as const,
};

function makeFixture() {
	const fp32Vector = new Array<number>(768).fill(0);
	fp32Vector[0] = 1;
	const receipt = buildEg2BatchExecutionReceiptV1({
		runId,
		batchRequestId,
		workerInstanceId: 'worker-eg2-test',
		profilePrefix: 'smoke',
		modelArtifactSha256: sha('model'),
		tokenizerSha256: recipe.tokenizerSha256,
		inputRecipe: recipe,
		admittedWorkspaceRevision: workspaceRevision,
		manifestSha256: sha('parent-manifest'),
		representationId,
		modelRevision,
		actorId: 'actor-test',
		taskId: 'task-test',
		rows: [{
			sourceId,
			sourceRef: 'src/example.ts',
			chunkId: 'chunk-1',
			sourceRevision,
			sourceFileSha256: sha('source'),
			chunkSha256: sha(chunkContent),
			storedChunkHash: sha(chunkContent),
			bindingChecksum: sha('binding'),
			hashMatchedBy: 'UTF8_CHUNK_BYTES_SHA256_V1',
			sourceByteLength: 10,
			startByte: 0,
			endByte: 5,
			sourceSpanSha256: sha(chunkContent),
			inputSha256,
			inputTruncated: false,
			fp32Vector,
			halfvecSendBytes: new Uint8Array(1540),
			precisionComparison: {
				policyRevision: 'atlas.eg2-fp32-halfvec-comparison-v1',
				status: 'DIAGNOSTIC_ONLY',
				cosineDistance: 0,
				l2Distance: 0,
			},
		}],
	});
	const chunks = [{
		chunkRowId: sourceId,
		packetKey: 'packet-1',
		sourceRef: 'src/example.ts',
		canonicalChunkId: 'chunk-1',
		sourceRevision,
		workspaceRevision,
		representationRevision: receipt.manifest.representationRevision!,
		contentHash: sha('chunk'),
		diskSha256Matched: true,
	}];
	const dbRow = {
		chunk_row_id: sourceId,
		canonical_chunk_id: 'chunk-1',
		packet_key: 'packet-1',
		source_ref: 'src/example.ts',
		chunk_content: chunkContent,
		source_revision: sourceRevision,
		workspace_revision: workspaceRevision,
		representation_id: representationId,
		model_revision: modelRevision,
		input_sha256: inputSha256,
		embedding_fp32_wire_hex: vectorWireHex(fp32Vector),
		...receipt,
		receipt_row: receipt.manifest.rows[0],
	};
	return { chunks, dbRow };
}

describe('readCanonicalEg2EvidenceV1', () => {
	it('keeps the original embedding receipt revision when a source is rebound', async () => {
		const { chunks, dbRow } = makeFixture();
		const requested = `sha256:${sha('new workspace')}`;
		const query = async (_sql: string, args: unknown[]) => {
			expect(args[2]).toEqual([requested]);
			expect(args[3]).toEqual(['repo']);
			return { rows: [dbRow] };
		};
		const result = await readCanonicalEg2EvidenceV1({ query } as never, [{ ...chunks[0]!,
			workspaceRevision: requested, embeddingWorkspaceRevision: workspaceRevision, repositoryId: 'repo' }]);
		expect(result[0]?.workspaceRevision).toBe(requested);
		await expect(readCanonicalEg2EvidenceV1({ query } as never, [{ ...chunks[0]!,
			workspaceRevision: requested, embeddingWorkspaceRevision: `sha256:${sha('wrong')}`, repositoryId: 'repo' }]))
			.rejects.toThrow('EG2_CANONICAL_READBACK_IDENTITY_OR_VECTOR_MISMATCH');
	});
	it('rejects source spans that differ from the inference receipt', async () => {
		const { chunks, dbRow } = makeFixture();
		await expect(readCanonicalEg2EvidenceV1({ query: async () => ({ rows: [dbRow] }) } as never,
			[{ ...chunks[0]!, sourceSpan: { unit: 'bytes', start: 1, end: 5 } }]))
			.rejects.toThrow('EG2_CANONICAL_READBACK_IDENTITY_OR_VECTOR_MISMATCH');
	});
	it('qualifies PG18 canonical FP32 vectors against the immutable inference receipt', async () => {
		const { chunks, dbRow } = makeFixture();
		const pool = { query: async () => ({ rows: [dbRow] }) } as never;
		const result = await readCanonicalEg2EvidenceV1(pool, chunks);
		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({
			chunkRowId: sourceId,
			packetKey: 'packet-1',
			modelId: 'google/embeddinggemma-2',
			receiptVerified: true,
			sourceRevision,
			workspaceRevision,
		});
		expect(result[0]!.vectorBytes.byteLength).toBe(768 * 4);
	});

	it('rejects altered document bytes even when stored input digests agree', async () => {
		const { chunks, dbRow } = makeFixture();
		for (const content of [undefined, '', 'export const example = 2;']) {
			const pool = { query: async () => ({ rows: [{ ...dbRow, chunk_content: content }] }) } as never;
			await expect(readCanonicalEg2EvidenceV1(pool, chunks)).rejects.toThrow('EG2_CANONICAL_READBACK_IDENTITY_OR_VECTOR_MISMATCH');
		}
	});

	it('rejects a PG18 FP32 vector whose exact float32 bytes differ from the immutable receipt', async () => {
		const { chunks, dbRow } = makeFixture();
		const values = new Array<number>(768).fill(0);
		values[0] = -1;
		const mutated = { ...dbRow, embedding_fp32_wire_hex: vectorWireHex(values) };
		const pool = { query: async () => ({ rows: [mutated] }) } as never;
		await expect(readCanonicalEg2EvidenceV1(pool, chunks)).rejects.toThrow('EG2_CANONICAL_READBACK_FP32_DIGEST_MISMATCH');
	});

	it('rejects malformed binary headers and nonfinite vector values', async () => {
		const { chunks, dbRow } = makeFixture();
		const invalidHeader = `00010000${dbRow.embedding_fp32_wire_hex.slice(8)}`;
		const values = new Array<number>(768).fill(0);
		values[0] = Number.NaN;
		for (const hex of [invalidHeader, 'zz', vectorWireHex(values)]) {
			const pool = { query: async () => ({ rows: [{ ...dbRow, embedding_fp32_wire_hex: hex }] }) } as never;
			await expect(readCanonicalEg2EvidenceV1(pool, chunks)).rejects.toThrow('EG2_CANONICAL_READBACK_IDENTITY_OR_VECTOR_MISMATCH');
		}
	});

	it('fails with a typed refusal while FP32 canonical storage is not installed', async () => {
		const { chunks } = makeFixture();
		const missingColumn = Object.assign(new Error('column e.embedding_fp32 does not exist'), { code: '42703' });
		const pool = { query: async () => { throw missingColumn; } } as never;
		await expect(readCanonicalEg2EvidenceV1(pool, chunks)).rejects.toThrow('EG2_FP32_CANONICAL_STORAGE_UNAVAILABLE');
	});
});
