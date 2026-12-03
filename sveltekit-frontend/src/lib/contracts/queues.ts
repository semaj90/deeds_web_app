import { z } from 'zod';

/**
 * Canonical RabbitMQ queue names aligned with
 * `src/lib/server/queue/rabbitmq-manager-fixed.ts`.
 */
export const QUEUE_NAMES = {
	CACHE_INVALIDATE: 'cache.invalidate',
	DOCUMENT_EMBED: 'document.embed',
	CHAT_DOCUMENT_EMBED: 'chat.document.embed',
	EVIDENCE_PROCESS: 'evidence.process',
	VECTOR_INDEX: 'vector.index',
	CHAT_CONTEXT: 'chat.context',
	ANALYTICS_TRACK: 'analytics.track',
	CODEBASE_INDEX: 'codebase.index',
	KB_INGEST: 'kb.ingest',
	ACE_EVALUATE: 'ace.evaluate',
	ERROR_EMBED: 'error.embed',
	SYNTHESIS_GENERATE: 'synthesis.generate',
	KNOWLEDGE_BACKFILL: 'knowledge.backfill',
	AUDIO_PROCESS: 'audio.process',
	GLYPH_TILE_REBUILD: 'glyph.tile.rebuild',
	QLORA_DISTILL: 'qlora.distill',
	MEDIA_DOWNLOAD: 'media.download',
	MEDIA_TRANSCRIBE: 'media.transcribe',
	CARDS_REFRESH: 'cards.refresh',
	REPAIR_WORKFLOW_RUN: 'repair.workflow.run',
	INFERENCE_LOG_FLUSH: 'inference.log.flush',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const EXCHANGES = {
	CACHE_INVALIDATION: 'cache.invalidation',
	DOCUMENT_PROCESSING: 'document.processing',
	VECTOR_UPDATES: 'vector.updates',
	ANALYTICS: 'analytics.events',
	CODEBASE_INDEXING: 'codebase.indexing',
	AUDIO_PROCESSING: 'audio.processing',
	MEDIA_PROCESSING: 'media.processing',
	LEGAL_MEDIA: 'legal.media',
	DLX: 'dlx.dead-letter',
} as const;

/**
 * Shared provenance & tenant/job envelope required on new worker payloads.
 */
export const jobEnvelopeSchema = z.object({
	workspaceId: z.string().min(1),
	actorId: z.string().min(1),
	analysisJobId: z.string().min(1),
	objectKey: z.string().min(1),
	correlationId: z.string().min(1).optional(),
	requestedAt: z.string().datetime().optional(),
});

export type JobEnvelope = z.infer<typeof jobEnvelopeSchema>;

export const audioProcessJobSchema = jobEnvelopeSchema.extend({
	queue: z.literal(QUEUE_NAMES.AUDIO_PROCESS).default(QUEUE_NAMES.AUDIO_PROCESS),
	evidenceId: z.string().min(1),
	caseId: z.string().min(1).optional(),
	mimeType: z.string().min(1).default('audio/wav'),
	language: z.string().min(2).max(16).optional(),
});

export type AudioProcessJob = z.infer<typeof audioProcessJobSchema>;

export const evidenceProcessJobSchema = jobEnvelopeSchema.extend({
	queue: z.literal(QUEUE_NAMES.EVIDENCE_PROCESS).default(QUEUE_NAMES.EVIDENCE_PROCESS),
	evidenceId: z.string().min(1),
	caseId: z.string().min(1),
	sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
});

export type EvidenceProcessJob = z.infer<typeof evidenceProcessJobSchema>;

export const documentEmbedJobSchema = jobEnvelopeSchema.extend({
	queue: z.literal(QUEUE_NAMES.DOCUMENT_EMBED).default(QUEUE_NAMES.DOCUMENT_EMBED),
	documentId: z.string().min(1),
	representationId: z.string().min(1).default('semantic_768'),
	chunkCount: z.number().int().nonnegative().optional(),
});

export type DocumentEmbedJob = z.infer<typeof documentEmbedJobSchema>;

export const vectorIndexJobSchema = jobEnvelopeSchema.extend({
	queue: z.literal(QUEUE_NAMES.VECTOR_INDEX).default(QUEUE_NAMES.VECTOR_INDEX),
	collectionName: z.string().min(1),
	pointIds: z.array(z.string().min(1)).min(1).max(1000),
	projectionRevision: z.string().min(1).optional(),
});

export type VectorIndexJob = z.infer<typeof vectorIndexJobSchema>;

export const queuePayloadSchemas = {
	[QUEUE_NAMES.AUDIO_PROCESS]: audioProcessJobSchema,
	[QUEUE_NAMES.EVIDENCE_PROCESS]: evidenceProcessJobSchema,
	[QUEUE_NAMES.DOCUMENT_EMBED]: documentEmbedJobSchema,
	[QUEUE_NAMES.VECTOR_INDEX]: vectorIndexJobSchema,
} as const;

export type ValidatedQueueName = keyof typeof queuePayloadSchemas;

export function parseQueuePayload<K extends ValidatedQueueName>(
	queue: K,
	raw: unknown
): z.infer<(typeof queuePayloadSchemas)[K]> {
	return queuePayloadSchemas[queue].parse(raw) as z.infer<(typeof queuePayloadSchemas)[K]>;
}
