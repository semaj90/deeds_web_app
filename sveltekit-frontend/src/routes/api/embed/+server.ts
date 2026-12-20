import { json } from '@sveltejs/kit';

import type { RequestHandler } from './$types.js';
import { createHash } from 'node:crypto';
import { apiResponses } from '$lib/server/api/response-helper.js';
import { embedRateLimiter } from '$lib/server/middleware/rate-limiter.js';
import { acquireGpuLease } from '$lib/server/inference/gpu-arbiter.js';
import { embedTextWithResult } from '$lib/server/embedding/embed.js';
import { runEmbedding as runOnnxDirectMLEmbedding } from '$lib/server/ai/onnx-server.js';
import { traceEmbedding } from '$lib/server/observability/langfuse.js';
import { z } from 'zod';
import { ENV } from '$lib/server/env.server.js';
import { logError, categorizeError, categorizeSeverity } from '$lib/server/error-logging.js';
import { classifyEmbeddingError } from '$lib/server/embedding/embedding-backend-resolution.js';
import { digestSemanticEmbedding } from '$lib/server/embedding/semantic-lineage.js';
import { resolveEmbeddingProviderV1, checkVectorShapeV1 } from '$lib/server/embedding/embedding-provider-v1.js';
import { EMBEDDINGGEMMA_TASK_MODES_V1 } from '$lib/server/embedding/embedding-contract-768.js';
import {
	executeEmbeddingInputV1,
	type EmbeddingInputModeV1,
} from '$lib/server/embedding/embedding-execution-adapter-v1.js';

const OLLAMA_URL = ENV.OLLAMA_BASE_URL;
// EMBED-PROVIDER-CONVERGENCE-01: single resolver, not an independent
// interpretation of EMBEDDING_PROVIDER/EMBEDDING_BASE_URL/OLLAMA_BASE_URL.
const EMBEDDING_PROVIDER_V1 = resolveEmbeddingProviderV1();

const embedRequestSchema = z.object({
	text: z.string().min(1, 'Text is required').max(50000).refine((text) => text.trim().length > 0, 'Text cannot be blank'),
	model: z.enum(['embeddinggemma', 'mock']).optional().default('embeddinggemma'),
	taskMode: z.enum([...EMBEDDINGGEMMA_TASK_MODES_V1, 'unprompted_legacy']).optional(),
	title: z.string().max(500).nullable().optional(),
	dimensions: z.number().int().min(1).max(4096).optional()
}).superRefine((value, context) => {
	if (value.model === 'mock' && value.taskMode) {
		context.addIssue({ code: 'custom', path: ['taskMode'], message: 'Recipe modes require the EmbeddingGemma model' });
	}
	if (value.model === 'embeddinggemma' && value.dimensions !== undefined && value.dimensions !== 768) {
		context.addIssue({ code: 'custom', path: ['dimensions'], message: 'EmbeddingGemma returns native 768 dimensions; derive MRL projections separately' });
	}
	if (value.taskMode && value.dimensions !== undefined && value.dimensions !== 768) {
		context.addIssue({ code: 'custom', path: ['dimensions'], message: 'Recipe-qualified embeddings require native 768 dimensions' });
	}
});

type EmbedRequest = z.infer<typeof embedRequestSchema>;

interface EmbedResponse {
	embedding: number[];
	model: string;
	dimensions: number;
	tokens?: number;
	executionObservation?: {
		schema: 'atlas.embedding-execution-observation.v1';
		status: 'OBSERVED_NOT_VERIFIED';
		source: string;
		reportedModel: string;
		dimensions: number;
		cacheHit: boolean;
		inputChecksum: string;
		vectorChecksum: string;
	};
	inputRecipe?: {
		mode: EmbeddingInputModeV1;
		promptRevision: string;
		sourceTextDigest: string;
		formattedInputChecksum: string;
	};
}

function sha256Text(value: string): string {
	return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		if (!locals.user) return apiResponses.unauthorized();

		// Rate limit: 60 requests/min per client
		const rateCheck = embedRateLimiter.check(request);
		if (!rateCheck.allowed) {
			return json({ error: 'Too many embedding requests' }, { status: 429 });
		}

		let raw: unknown;
		try {
			raw = await request.json();
		} catch {
			return apiResponses.badRequest('Invalid JSON body');
		}
		const parsed = embedRequestSchema.safeParse(raw);
		if (!parsed.success) {
			return apiResponses.badRequest('Invalid embedding request');
		}
		const { text, model, dimensions, taskMode, title } = parsed.data;

		// Acquire GPU lease for embedding generation (non-blocking)
		if (model !== 'mock') {
			await acquireGpuLease('ollama', 30).catch(() => null);
		}

		let result: EmbedResponse;

		switch (model) {
			case 'embeddinggemma': {
				let executionObservation: EmbedResponse['executionObservation'];
				// EMBED-PROVIDER-CONVERGENCE-01: whether this branch even runs comes
				// from the one resolver (EMBEDDING_PROVIDER_V1.provider, driven by
				// EMBEDDING_PROVIDER), not an independent process.env.EMBEDDING_BACKEND
				// check here. Note EMBEDDING_BACKEND is a DIFFERENT env var, read
				// separately inside onnx-server.ts's getServerOnnxSession() to decide
				// whether a DirectML failure may fall back to CPU within that one call
				// — setting only EMBEDDING_BACKEND=onnx_directml (e.g. via
				// `npm run dev:gpu`) does NOT make this branch execute; EMBEDDING_PROVIDER
				// must also be set to 'onnx_directml' for that (verified live 2026-09-07).
				// Corrected 2026-09-07: this comment previously claimed
				// runOnnxDirectMLEmbedding used a "codepoint-level fallback tokenizer,
				// not the model's real SentencePiece tokenizer" — that was stale.
				// Read directly: onnx-server.ts's ensureEmbeddingTokenizer() calls the
				// same @huggingface/transformers AutoTokenizer.from_pretrained() that
				// onnx-embed.ts's always-live CPU path uses; there is no codepoint
				// fallback anywhere in this file. Live-tested end to end (real
				// DirectML session + real tokenizer + real inference, not a mocked
				// tensor): 768-dim, all-finite, L2-normalized (norm=1.0) output. What
				// remains genuinely unverified is embedding *quality/correctness*
				// against a known-good reference — not the tokenizer mechanism.
				// Falls back to the standard embedText() cascade
				// (ONNX Tier-0 -> llama_cpp_gguf Tier-1 -> gRPC -> Ollama) on null.
				const execution = await executeEmbeddingInputV1({
					text,
					mode: taskMode,
					title,
					executor: async (embeddingInput) => {
						if (EMBEDDING_PROVIDER_V1.provider === 'onnx_directml') {
							const onnxEmbedding = await runOnnxDirectMLEmbedding(embeddingInput);
							if (onnxEmbedding) {
								executionObservation = {
									schema: 'atlas.embedding-execution-observation.v1',
									status: 'OBSERVED_NOT_VERIFIED',
									source: 'onnx-local',
									reportedModel: 'embeddinggemma-onnx-local',
									dimensions: onnxEmbedding.length,
									cacheHit: false,
									inputChecksum: sha256Text(embeddingInput),
									vectorChecksum: `sha256:${digestSemanticEmbedding(onnxEmbedding)}`,
								};
								return onnxEmbedding;
							}
						}
						const generated = await embedTextWithResult(embeddingInput);
						executionObservation = {
							schema: 'atlas.embedding-execution-observation.v1',
							status: 'OBSERVED_NOT_VERIFIED',
							source: generated.cacheHit ? 'cache' : generated.source,
							reportedModel: generated.model,
							dimensions: generated.dimension,
							cacheHit: generated.cacheHit === true,
							inputChecksum: sha256Text(embeddingInput),
							vectorChecksum: `sha256:${digestSemanticEmbedding(generated.vectors[0])}`,
						};
						return generated.vectors[0];
					},
				});
				const embedding = execution.embedding;
				// Fail-closed: reject wrong dimension, non-finite values, or a
				// zero/degenerate norm rather than returning it as success.
				const shapeCheck = checkVectorShapeV1(embedding);
				if (!shapeCheck.ok) {
					throw new Error(`EMBED_RECEIPT_SHAPE_INVALID:${shapeCheck.failures.join(',')}`);
				}
				result = {
					embedding,
					model: 'embeddinggemma:latest',
					dimensions: embedding.length,
					...(executionObservation && { executionObservation }),
					...(taskMode && {
						inputRecipe: execution.inputRecipe,
					}),
				};
				break;
			}
			case 'mock': {
				const targetDim = dimensions || 768;
				const hash = text.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
				const embedding = Array.from(
					{ length: targetDim },
					(_, i) => Math.sin((hash + i) / 100) * 0.5
				);
				result = { embedding, model: 'mock-embeddings', dimensions: targetDim, tokens: text.split(' ').length };
				break;
			}
			default:
				return apiResponses.badRequest('Unsupported embedding model');
		}

		if (dimensions && dimensions < result.embedding.length) {
			result.embedding = result.embedding.slice(0, dimensions);
			result.dimensions = dimensions;
		}

		return json(result);
	} catch (err) {
		if (String(err).includes('LEGACY_EMBEDDING_RETIRED')) {
			return json({ error: 'This embedding model is retired', failureKind: 'LEGACY_EMBEDDING_RETIRED' }, { status: 503 });
		}
		const category = categorizeError(err);
		const severity = categorizeSeverity(category);
		const failureKind = classifyEmbeddingError(String(err));

		console.error('Embedding error:', err);

		// Log error for P1 agentic error fixing
		await logError({
			category,
			severity,
			message: String(err),
			stack: err instanceof Error ? err.stack : undefined,
			routePath: '/api/embed',
			filePath: 'src/routes/api/embed/+server.ts',
			contextKey: `embed:${failureKind}`,
		});

		// A zero vector is not a valid embedding — returning HTTP 200 with one
		// here let this look like success while every real backend was down
		// (found live 2026-09-02: a taxonomy embed run would have silently
		// upserted 5,527 meaningless vectors into Qdrant). POST/action routes
		// return {error} on real failure per CLAUDE.md's Degraded Response
		// Contract — that rule's 200-with-empty-defaults carve-out is for GET
		// reads, not for a route that computes and returns a value.
		return json(
			{ error: 'Embedding generation failed — all backends unavailable', failureKind },
			{ status: 503 }
		);
	}
};

export const GET: RequestHandler = async () => {
		return apiResponses.ok({
			message: 'Embedding API endpoint',
			methods: ['POST'],
			models: ['embeddinggemma', 'mock'],
			taskModes: [...EMBEDDINGGEMMA_TASK_MODES_V1, 'unprompted_legacy'],
			maxTextLength: 50000,
			ollamaUrl: OLLAMA_URL,
			embeddingBackend: EMBEDDING_PROVIDER_V1,
		});
};
