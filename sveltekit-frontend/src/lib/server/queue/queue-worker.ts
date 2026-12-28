/**
 * QueueWorker — Typed Base Class for RabbitMQ Consumers
 *
 * Provides a reusable pattern for building strongly-typed message consumers
 * on top of the RabbitMQManager. Each worker declares its queue, message shape,
 * and handler — the base class handles consume lifecycle, ACK/NACK, retries,
 * DLQ routing, and error logging.
 *
 * WorkerRegistry manages all workers with startAll/stopAll/getStats.
 *
 * Usage:
 *   class MyWorker extends QueueWorker<{ documentId: string }> {
 *     queue = 'document.embed' as const;
 *     async process(data) { ... }
 *   }
 *   const worker = new MyWorker();
 *   await worker.start();
 */
import type { EvidenceSynthesisResultV1 } from '../evidence/synthesis/evidence-synthesis-v1.js';
import type { AnalysisJobProgressStageV1 } from '$lib/server/analysis/analysis-job-progress-events-v1.js';
import { ENV } from '$lib/server/env.server.js';

type QueueName =
	| 'cache.invalidate'
	| 'document.embed'
	| 'evidence.process'
	| 'vector.index'
	| 'chat.context'
	| 'analytics.track'
	| 'kb.ingest'
	| 'codebase.index';

export interface WorkerStats {
	processed: number;
	failed: number;
	retried: number;
	dlqCount: number;
	avgProcessingMs: number;
	lastProcessedAt: string | null;
	isRunning: boolean;
	readinessState: 'NOT_STARTED' | 'READY' | 'FAILED' | 'DISABLED';
	startError: string | null;
}

/**
 * Abstract base class for typed RabbitMQ queue workers
 * Subclasses implement `queue` and `process(data)`.
 */
export abstract class QueueWorker<TMessage> {
	/** The queue this worker consumes from */
	abstract readonly queue: QueueName;

	/** Maximum retries before dead-lettering (default 3) */
	protected maxRetries = 3;

	/** Concurrency: how many messages to prefetch (default 1) */
	protected prefetch = 1;

	private stats: WorkerStats = {
		processed: 0,
		failed: 0,
		retried: 0,
		dlqCount: 0,
		avgProcessingMs: 0,
		lastProcessedAt: null,
		isRunning: false,
		readinessState: 'NOT_STARTED',
		startError: null
	};

	private totalProcessingMs = 0;
	private stopping = false;
	private inFlightCount = 0;

	/**
	 * Process a single message — implement in subclass
	 * Throw to NACK (requeue). Return normally to ACK.
	 */
	abstract process(data: TMessage): Promise<void>;

	/**
	 * Start consuming messages from the queue
	 * Uses dynamic import to avoid bundling amqplib on client
	 */
	async start(): Promise<void> {
		if (this.stats.isRunning) {
			console.warn(`[Worker:${this.queue}] Already running`);
			return;
		}
		if (this.stats.readinessState === 'DISABLED') return;

		this.stopping = false;
		this.stats.startError = null;

		try {
			const { rabbitmq } = await import('./rabbitmq-manager-fixed.js');

			if (!rabbitmq) {
				throw new Error('RabbitMQ manager not available');
			}

			await rabbitmq.consume(this.queue, async (msg: unknown) => {
				if (this.stopping) return;

				this.inFlightCount++;
				const startMs = performance.now();
				const amqpMsg = msg as {
					content: Buffer;
					fields: { deliveryTag: number; redelivered: boolean };
					properties: { headers?: Record<string, unknown> };
				};

				try {
					const data = JSON.parse(amqpMsg.content.toString()) as TMessage;
					await this.process(data);

					const durationMs = performance.now() - startMs;
					this.stats.processed++;
					this.totalProcessingMs += durationMs;
					this.stats.avgProcessingMs = this.totalProcessingMs / this.stats.processed;
					this.stats.lastProcessedAt = new Date().toISOString();

					// ACK handled by manager
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					if (message.includes('module runner has been closed')) {
						console.warn(`[Worker:${this.queue}] Environment closed during processing — skipping retry/ack`);
						return;
					}

					const retryCount =
						(amqpMsg.properties?.headers?.['x-retry-count'] as number) ?? 0;

					if (retryCount < this.maxRetries) {
						this.stats.retried++;
						console.warn(
							`[Worker:${this.queue}] Retry ${retryCount + 1}/${this.maxRetries}:`,
							err
						);
						// NACK with requeue handled by manager
					} else {
						this.stats.failed++;
						this.stats.dlqCount++;
						console.error(
							`[Worker:${this.queue}] Max retries exceeded, routing to DLQ:`,
							err
						);

						// Publish to DLQ
						await this.publishToDLQ(amqpMsg, err);
					}
					throw err; // Re-throw for manager to NACK
				} finally {
					this.inFlightCount--;
				}
			});

			this.stats.isRunning = true;
			this.stats.readinessState = 'READY';
			console.log(
				`[Worker:${this.queue}] Started consuming (prefetch=${this.prefetch})`
			);
		} catch (err) {
			this.stats.isRunning = false;
			this.stats.readinessState = 'FAILED';
			this.stats.startError = err instanceof Error ? err.message : String(err);
			console.error(`[Worker:${this.queue}] Failed to start:`, err);
			throw err;
		}
	}

	/** Mark an intentionally unregistered consumer before startAll(). */
	markDisabled(): void {
		if (this.stats.isRunning) throw new Error(`Cannot disable running worker ${this.queue}`);
		this.stats.readinessState = 'DISABLED';
		this.stats.startError = null;
	}

	/**
	 * Graceful shutdown — stop accepting messages, await in-flight (5s timeout)
	 * Returns partial shutdown info
	 */
	async stop(): Promise<{ drained: boolean; inFlight: number }> {
		this.stopping = true;
		this.stats.isRunning = false;
		if (this.stats.readinessState === 'READY') this.stats.readinessState = 'NOT_STARTED';

		const deadline = Date.now() + 5000;
		while (this.inFlightCount > 0 && Date.now() < deadline) {
			await new Promise((r) => setTimeout(r, 100));
		}

		const drained = this.inFlightCount === 0;
		if (!drained) {
			console.warn(
				`[Worker:${this.queue}] Shutdown with ${this.inFlightCount} in-flight messages`
			);
		}

		return { drained, inFlight: this.inFlightCount };
	}

	/** Get worker statistics */
	getStats(): Readonly<WorkerStats> {
		return { ...this.stats };
	}

	/** Check if worker is running */
	get isRunning(): boolean {
		return this.stats.isRunning;
	}

	/**
	 * Publish failed message to dead letter queue
	 */
	private async publishToDLQ(
		originalMsg: { content: Buffer; properties: { headers?: Record<string, unknown> } },
		error: unknown
	): Promise<void> {
		try {
			const { rabbitmq } = await import('./rabbitmq-manager-fixed.js');
			if (!rabbitmq) return;

			const dlqData = {
				originalQueue: this.queue,
				payload: JSON.parse(originalMsg.content.toString()),
				error: error instanceof Error ? error.message : String(error),
				failedAt: new Date().toISOString(),
				retryCount: (originalMsg.properties?.headers?.['x-retry-count'] as number) ?? 0
			};

			// Use analytics exchange to route DLQ messages (existing infrastructure)
			await rabbitmq.publishAnalyticsEvent({
				eventType: `dlq.${this.queue}`,
				payload: dlqData
			});
		} catch (dlqErr) {
			// DLQ publish failure — log full message payload so it can be recovered manually
			console.error(
				`[Worker:${this.queue}] DLQ publish failed — MESSAGE LOST:`,
				dlqErr instanceof Error ? dlqErr.message : String(dlqErr),
				'\n  Payload:', originalMsg.content.toString().slice(0, 2000)
			);
		}
	}
}

// ─── WorkerRegistry ─────────────────────────────────────────────────────────

export interface RegistryStatus {
	total: number;
	running: number;
	failed: number;
	disabled: number;
	state: 'NOT_STARTED' | 'READY' | 'DEGRADED' | 'FAILED' | 'DISABLED';
	workers: Record<string, { running: boolean; state: WorkerStats['readinessState']; startError: string | null; stats: WorkerStats }>;
}

/**
 * WorkerRegistry — manages all queue workers with startAll/stopAll/getStats.
 * Partial startup failure = degraded mode, NOT crash.
 */
export class WorkerRegistry {
	private workers: QueueWorker<unknown>[] = [];

	register(worker: QueueWorker<unknown>, options: { enabled?: boolean } = {}): void {
		if (options.enabled === false) worker.markDisabled();
		this.workers.push(worker);
	}

	/**
	 * Start all registered workers. Partial failure is non-fatal.
	 * Returns count of successfully started workers.
	 */
	async startAll(): Promise<{ started: number; failed: number; disabled: number; state: RegistryStatus['state']; total: number; errors: string[] }> {
		const errors: string[] = [];
		const enabledWorkers = this.workers.filter((worker) => worker.getStats().readinessState !== 'DISABLED');
		const results = await Promise.allSettled(enabledWorkers.map((worker) => worker.start()));

		let started = 0;
		let failed = 0;

		for (let i = 0; i < results.length; i++) {
			const result = results[i];
			const worker = enabledWorkers[i];
			if (result.status === 'fulfilled' && worker?.getStats().readinessState === 'READY') {
				started++;
			} else {
				failed++;
				const queueName = worker?.queue ?? 'unknown';
				const errMsg = result.status === 'rejected'
					? result.reason instanceof Error ? result.reason.message : String(result.reason)
					: worker?.getStats().startError ?? 'start resolved without consumer readiness';
				errors.push(`${queueName}: ${errMsg}`);
			}
		}

		const status = this.getStatus();
		return { started, failed, disabled: status.disabled, state: status.state, total: status.total, errors };
	}

	/**
	 * Graceful stop of all workers. Awaits in-flight messages (5s each).
	 */
	async stopAll(): Promise<{ drained: number; timedOut: number }> {
		const results = await Promise.allSettled(this.workers.map((w) => w.stop()));

		let drained = 0;
		let timedOut = 0;

		for (const result of results) {
			if (result.status === 'fulfilled' && result.value.drained) {
				drained++;
			} else {
				timedOut++;
			}
		}
		return { drained, timedOut };
	}

	/**
	 * Get status of all workers
	 */
	getStatus(): RegistryStatus {
		const workerMap: RegistryStatus['workers'] = {};
		let running = 0;
		let failed = 0;
		let disabled = 0;
		let notStarted = 0;

		for (const worker of this.workers) {
			const q = (worker as { queue: string }).queue;
			const stats = worker.getStats();
			workerMap[q] = { running: stats.isRunning, state: stats.readinessState, startError: stats.startError, stats };
			if (stats.isRunning) running++;
			if (stats.readinessState === 'FAILED') failed++;
			if (stats.readinessState === 'DISABLED') disabled++;
			if (stats.readinessState === 'NOT_STARTED') notStarted++;
		}

		const state: RegistryStatus['state'] = this.workers.length === 0 || notStarted === this.workers.length
			? 'NOT_STARTED'
			: running === this.workers.length
				? 'READY'
				: running > 0
					? 'DEGRADED'
					: failed > 0
						? 'FAILED'
						: disabled === this.workers.length
							? 'DISABLED'
							: 'DEGRADED';

		return { total: this.workers.length, running, failed, disabled, state, workers: workerMap };
	}
}

// ─── Concrete Workers ────────────────────────────────────────────────────────

/** Cache invalidation worker */
export class CacheInvalidateWorker extends QueueWorker<{
	key?: string;
	pattern?: string;
}> {
	readonly queue = 'cache.invalidate' as const;

	async process(data: { key?: string; pattern?: string }): Promise<void> {
		try {
			const { getRedis } = await import('$lib/server/redis.js');
			const redis = getRedis();
			if (!redis) return;

			if (data.key) {
				await redis.del(data.key);
			} else if (data.pattern) {
				const keys = await redis.keys(data.pattern);
				if (keys.length > 0) await redis.del(...keys);
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			if (message.includes('module runner has been closed')) {
				// Expected during hot reload — return silently
				return;
			}
			throw err;
		}
	}
}

/** Document embedding worker */
export class DocumentEmbedWorker extends QueueWorker<{
	documentId: string;
	text: string;
	collection?: string;
	metadata?: Record<string, unknown>;
}> {
	readonly queue = 'document.embed' as const;

	async process(data: {
		documentId: string;
		text: string;
		collection?: string;
		metadata?: Record<string, unknown>;
	}): Promise<void> {
		if (data.collection === 'evidence_items') {
			const { processEvidenceDocumentCanonicalV1 } = await import(
				'$lib/server/evidence/process-evidence-document-v1.js'
			);
			await processEvidenceDocumentCanonicalV1({
				evidenceId: data.documentId,
				text: data.text,
				fileName:
					(typeof data.metadata?.fileName === 'string' && data.metadata.fileName) ||
					(typeof data.metadata?.title === 'string' && data.metadata.title) ||
					undefined,
				contentType:
					(typeof data.metadata?.contentType === 'string' && data.metadata.contentType) ||
					(typeof data.metadata?.fileType === 'string' && data.metadata.fileType) ||
					undefined,
				metadata: data.metadata,
			});
			return;
		}

		const { generateSingleEmbedding } = await import(
			'$lib/server/grpc/embedding-client.js'
		);
		const embedding = await generateSingleEmbedding(data.text.slice(0, 2048));
		if (!embedding) throw new Error('Embedding generation failed');

		// Chain to vector.index — uses dispatch utility so inline fallback works
		const { dispatchOrExecuteInline } = await import('./dispatch-inline.js');
		await dispatchOrExecuteInline('vector.index', {
			documentId: data.documentId,
			embedding,
			collection: data.collection ?? 'legal_documents',
			metadata: {
				documentId: data.documentId,
				text: data.text.slice(0, 500)
			}
		});
	}
}

/** Evidence processing worker */

export class EvidenceProcessWorker extends QueueWorker<{
	evidenceId: string;
	text: string;
	contentType?: string;
	caseId?: string;
	metadata?: Record<string, unknown>;
	sourceRevision?: string;
	skipEmbedding?: boolean;
}> {
	readonly queue = 'evidence.process' as const;

	async process(data: {
		evidenceId: string;
		text: string;
		contentType?: string;
		caseId?: string;
		metadata?: Record<string, unknown>;
		sourceRevision?: string;
		skipEmbedding?: boolean;
	}): Promise<void> {
		void data;
		throw new Error('EVIDENCE_PROCESS_REQUIRES_DURABLE_ANALYSIS_JOB');
	}

	async processCanonical(data: {
		evidenceId: string;
		text: string;
		contentType?: string;
		caseId?: string;
		metadata?: Record<string, unknown>;
		sourceRevision?: string;
		skipEmbedding?: boolean;
	}, onProgress?: (stage: AnalysisJobProgressStageV1) => Promise<void> | void): Promise<{
		chunkCount: number;
		persistedCount: number;
		sourceRevision: string;
		synthesis?: EvidenceSynthesisResultV1;
		representationId?: string;
		canonicalStore?: string;
		canonicalStores?: string[];
		analysis?: unknown;
		vectorId?: string;
		qdrantPointId?: string;
		outputSha256?: string;
		canonicalReceiptVerified?: boolean;
	} | null> {
		let processedText = data.text;
		let sourceBytes: Buffer | undefined;
		let extractionMethod: string | undefined;
		let pageSpans: Array<{ pageNumber: number; start: number; end: number }> | undefined;
		let imageResult: Awaited<ReturnType<typeof import('$lib/server/evidence/process-evidence-image-canonical-v1.js').processEvidenceImageCanonicalV1>> | null = null;
		const meta = data.metadata ?? {};
		// The uploader turned embeddings off: keep the extracted text, write no vectors.
		const embeddingsDisabled = meta.enableEmbeddings === false;
		const mimeType =
			typeof meta.fileType === 'string' && meta.fileType.includes('/')
				? meta.fileType
				: data.contentType && data.contentType.includes('/')
					? data.contentType
					: undefined;
		const objectKey =
			(typeof meta.objectKey === 'string' && meta.objectKey) ||
			(typeof meta.object_name === 'string' && meta.object_name) ||
			undefined;
		const expectedSourceSha256 =
			(typeof meta.sourceSha256 === 'string' && meta.sourceSha256) ||
			(typeof meta.source_revision === 'string' && meta.source_revision) ||
			(typeof data.sourceRevision === 'string' && data.sourceRevision) ||
			undefined;
		const bucket =
			(typeof meta.object_bucket === 'string' && meta.object_bucket) ||
			ENV.SEAWEED_EVIDENCE_BUCKET;

		if (objectKey) {
			await onProgress?.('source_fetch');
			if (
				bucket !== ENV.SEAWEED_EVIDENCE_BUCKET ||
				!objectKey.startsWith('evidence/') ||
				objectKey.includes('\\') ||
				objectKey.split('/').some((segment) => segment === '.' || segment === '..')
			) {
				throw new Error('EVIDENCE_OBJECT_REFERENCE_INVALID');
			}

			const { getSeaweedFile } = await import('$lib/server/seaweed-client.js');
			const { processDocument } = await import('$lib/server/document-processor.js');
			const { checkSourceSha256 } = await import('$lib/server/evidence/source-sha256-check.js');

			if (!expectedSourceSha256 || !/^sha256:[a-f0-9]{64}$/.test(expectedSourceSha256)) {
				throw new Error('EVIDENCE_SOURCE_SHA256_REQUIRED');
			}

			const { withBoundedRetry } = await import('$lib/server/evidence/transient-retry.js');
			sourceBytes = await withBoundedRetry(() => getSeaweedFile(bucket, objectKey), {
				attempts: 3,
				baseDelayMs: 500
			});
			const sourceCheck = checkSourceSha256(sourceBytes, expectedSourceSha256);
			if (!sourceCheck.ok) {
				const failed = sourceCheck as { code: string; computed: string };
				throw new Error(
					failed.code === 'EVIDENCE_SOURCE_SHA256_MISMATCH'
						? `EVIDENCE_SOURCE_SHA256_MISMATCH: expected ${expectedSourceSha256}, got ${failed.computed}`
						: failed.code
				);
			}
			await onProgress?.('text_extraction');
			const normalizedMime = mimeType?.trim().toLowerCase();
			const isImage = !!normalizedMime && /^image\/(png|jpeg|tiff|bmp|webp)$/.test(normalizedMime);
			const isVideo = !!normalizedMime && /^video\/(mp4|mov|webm|avi|mkv|quicktime)$/.test(normalizedMime) || (typeof meta.fileName === 'string' && /\.(mp4|mov|webm|avi|mkv)$/i.test(meta.fileName));
			if (isVideo) {
				const caseId = data.caseId ?? (typeof meta.caseId === 'string' ? meta.caseId : undefined);
				if (!caseId) throw new Error('EVIDENCE_VIDEO_CASE_ID_REQUIRED');
				await onProgress?.('content_analysis');
				const { processCanonicalVideoAnalysisV1 } = await import(
					'$lib/server/features/evidence/video/durable-video-analysis-v1.js'
				);
				return processCanonicalVideoAnalysisV1({
					evidenceId: data.evidenceId,
					caseId,
					analysisJobId: String(meta.jobId ?? ''),
					uploadedBy: Number(meta.uploadedBy),
					sourceRevision: expectedSourceSha256,
					fileName: typeof meta.fileName === 'string' ? meta.fileName : 'evidence-video.mp4',
						onFrameProgress: async (frameProgress) => {
							// Coarse job percentage only; ETA stays in the progress payload and is not persisted.
							const jobId = String(meta.jobId ?? '');
							if (!jobId) return;
							const { updateAnalysisJobProgressV1 } = await import('$lib/server/analysis/analysis-jobs.js');
							const bandStart = frameProgress.phase === 'frame_ocr' ? 0 : 50;
							try {
								await updateAnalysisJobProgressV1(jobId, bandStart + frameProgress.percent / 2);
							} catch {
								// Progress is advisory; a failed write must not fail video analysis.
							}
						},
					bytes: sourceBytes,
					onProgress,
				});
			} else {
				const extracted = await processDocument({
					buffer: sourceBytes,
					fileName:
						typeof meta.fileName === 'string' ? meta.fileName : 'evidence-file',
					mimeType: mimeType ?? 'application/octet-stream',
					evidenceId: data.evidenceId,
					skipEmbedding: true,
				});
				extractionMethod = extracted.extractionMethod;
				if (extracted.rawText && extracted.rawText.trim().length > 0) {
					processedText = extracted.rawText;
					pageSpans = extracted.pageSpans;
				} else if (isImage) {
					processedText = '';
				} else {
					throw new Error('EVIDENCE_TEXT_EXTRACTION_EMPTY');
				}
			}
			if (isImage && !data.skipEmbedding && !embeddingsDisabled) {
				const caseId = data.caseId ?? (typeof meta.caseId === 'string' ? meta.caseId : undefined);
				if (!caseId) throw new Error('EVIDENCE_IMAGE_CASE_ID_REQUIRED');
				await onProgress?.('content_analysis');
				const { processEvidenceImageCanonicalV1 } = await import(
					'$lib/server/evidence/process-evidence-image-canonical-v1.js'
				);
				imageResult = await processEvidenceImageCanonicalV1({
					evidenceId: data.evidenceId,
					caseId,
					sourceRevision: expectedSourceSha256,
					contentType: normalizedMime,
					fileName: typeof meta.fileName === 'string' ? meta.fileName : 'evidence-image',
					bytes: sourceBytes,
				});
			}
		}

    // Granite-Docling enrichment: if text is short/empty and evidence is a document,
    // try to re-extract via Granite-Docling for better structure
		if (data.contentType !== 'audio_transcription' && processedText.trim().length > 0) {
      try {
        const { isGraniteDoclingAvailable } = await import(
          '$lib/server/analysis/granite-docling.js'
        );
        if (await isGraniteDoclingAvailable()) {
          console.log(`[EvidenceProcess] Granite-Docling available for ${data.evidenceId}`);
        }
      } catch {
        // Non-fatal — proceed with existing text
      }
    }

    const { extractEntities } = await import('$lib/server/analysis/entity-extraction.js');
    const { detectForensicPatterns } = await import('$lib/server/analysis/forensics.js');
		if (!imageResult) await onProgress?.('content_analysis');

		const [entities, forensics] = processedText.trim().length > 0
			? await Promise.all([
				extractEntities(processedText).catch(() => []),
				Promise.resolve(detectForensicPatterns(processedText)),
			])
			: [[], []];

		if (data.skipEmbedding) return null;
		if (!objectKey) throw new Error('EVIDENCE_SOURCE_OBJECT_REFERENCE_REQUIRED');
		if (embeddingsDisabled) {
			const text = processedText.trim() ? processedText : '';
			if (text) {
				const { db } = await import('$lib/server/db/client');
				const { evidence } = await import('$lib/server/db/schema-postgres.js');
				const { eq, sql } = await import('drizzle-orm');
				await db
					.update(evidence)
					.set({
						extractedText: text.slice(0, 200_000),
						aiSummary: sql`coalesce(nullif(${evidence.aiSummary}, ''), ${text.replace(/\s+/g, ' ').slice(0, 240)})`,
					})
					.where(eq(evidence.id, data.evidenceId));
			}
			return {
				chunkCount: 0,
				persistedCount: 0,
				sourceRevision: expectedSourceSha256!,
				canonicalReceiptVerified: true,
				representationId: 'none',
				canonicalStore: 'postgresql.evidence',
			};
		}
		if (!processedText.trim()) {
			if (!imageResult) throw new Error('EVIDENCE_TEXT_EXTRACTION_EMPTY');
			if (imageResult.sourceRevision !== expectedSourceSha256) {
				throw new Error('EVIDENCE_CANONICAL_PERSISTENCE_RECEIPT_INVALID');
			}
			return imageResult;
		}

    const { processEvidenceDocumentCanonicalV1 } = await import(
      '$lib/server/evidence/process-evidence-document-v1.js'
    );
		await onProgress?.('canonical_indexing');
		const safeMetadata = { ...meta };
		delete safeMetadata.objectKey;
		delete safeMetadata.object_name;
		delete safeMetadata.object_bucket;
		delete safeMetadata.sourceSha256;
		const result = await processEvidenceDocumentCanonicalV1({
      evidenceId: data.evidenceId,
      text: processedText,
      sourceBytes,
      ...(pageSpans ? { pageSpans } : {}),
      fileName: typeof meta.fileName === 'string' ? meta.fileName : undefined,
      contentType: mimeType,
      metadata: {
        ...safeMetadata,
        extractionMethod,
        caseId: data.caseId ?? meta.caseId,
        source_revision: expectedSourceSha256 ?? data.sourceRevision ?? meta.source_revision,
        entities,
        forensics: { flags: forensics },
        contentType: data.contentType,
      },
			...(imageResult ? { visualAnalysis: imageResult.analysis } : {}),
    });
		if (
			!Number.isSafeInteger(result.chunkCount) ||
			result.chunkCount <= 0 ||
			result.persistedCount !== result.chunkCount ||
			result.sourceRevision !== expectedSourceSha256
		) {
			throw new Error('EVIDENCE_CANONICAL_PERSISTENCE_RECEIPT_INVALID');
		}
		if (!imageResult) return result;
		return {
			...result,
			chunkCount: result.chunkCount + imageResult.chunkCount,
			persistedCount: result.persistedCount + imageResult.persistedCount,
			representationId: 'semantic_768+evidence_multimodal_semantic_768',
			canonicalStore: 'postgresql.evidence_vectors+postgresql.evidence_multimodal_vectors',
			canonicalStores: ['postgresql.evidence_vectors', 'postgresql.evidence_multimodal_vectors'],
		};
	}
}

/** Analytics tracking worker */
export class AnalyticsTrackWorker extends QueueWorker<{
	eventType: string;
	payload: Record<string, unknown>;
}> {
	readonly queue = 'analytics.track' as const;

	/** Recommendation-relevant event types that should feed UserHistoryTracker */
	private static readonly TRACKABLE_EVENTS = new Set([
		'case_created', 'case_create', 'case_updated', 'evidence_uploaded',
		'rag_search', 'chat_query', 'document_indexed', 'report_create'
	]);

	async process(data: {
		eventType: string;
		payload: Record<string, unknown>;
	}): Promise<void> {
		const { getRedis } = await import('$lib/server/redis.js');
		const redis = getRedis();
		if (!redis) return;

		const key = `analytics:${data.eventType}`;
		const score = Date.now();
		await redis.zadd(
			key,
			score,
			JSON.stringify({ ...data.payload, timestamp: score })
		);
		await redis.zremrangebyrank(key, 0, -10001); // Keep last 10,000

		// Feed recommendation system: record user interaction for topic affinity tracking
		const userId = data.payload.userId as string | undefined;
		if (userId && AnalyticsTrackWorker.TRACKABLE_EVENTS.has(data.eventType)) {
			try {
				const { UserHistoryTracker } = await import('$lib/server/ml/user-history.js');
				const tracker = new UserHistoryTracker(userId);
				const documentId = ((data.payload.documentId ?? data.payload.evidenceId) || '') as string;
				const caseId = (data.payload.caseId || '') as string;
				await tracker.recordView(documentId, caseId, 0, undefined, undefined, { eventType: data.eventType, sourceEvent: data.eventType });
			} catch {
				// Non-fatal — recommendation tracking is best-effort
			}
		}
	}
}

/** Vector index worker — upserts embeddings into Qdrant */
export class VectorIndexWorker extends QueueWorker<{
	documentId: string;
	embedding: number[];
	collection?: string;
	metadata?: Record<string, unknown>;
}> {
	readonly queue = 'vector.index' as const;

	async process(data: {
		documentId: string;
		embedding: number[];
		collection?: string;
		metadata?: Record<string, unknown>;
	}): Promise<void> {
		if (data.collection === 'evidence_items') {
			throw new Error('EVIDENCE_QDRANT_DIRECT_INDEX_FORBIDDEN: use evidence_vectors and its projection outbox');
		}
		const { qdrant } = await import('$lib/server/vector/qdrant-manager.js');
		const collection = data.collection ?? 'legal_documents';

		await qdrant.batchUpsert({
			collection: collection as Parameters<typeof qdrant.batchUpsert>[0]['collection'],
			points: [
				{
					id: data.documentId,
					vector: data.embedding,
					payload: {
						documentId: data.documentId,
						...(data.metadata ?? {})
					}
				}
			]
		});
	}
}

/** Chat context worker — stores chat message embeddings for retrieval */
export class ChatContextWorker extends QueueWorker<{
	sessionId: string;
	message?: string;
	embedding?: number[];
	role?: string;
}> {
	readonly queue = 'chat.context' as const;

	async process(data: {
		sessionId: string;
		message?: string;
		embedding?: number[];
		role?: string;
		metadata?: Record<string, unknown>;
	}): Promise<void> {
		if (!data.message) return;

		// Generate embedding if not provided by producer
		let embedding = data.embedding;
		if (!embedding) {
			try {
				const { generateSingleEmbedding } = await import('$lib/server/grpc/embedding-client.js');
				embedding = await generateSingleEmbedding(data.message.slice(0, 2048));
			} catch {
				// Embedding generation failed — skip indexing
				return;
			}
		}

		if (!embedding?.length) return;

		// Route through the canonical chat-memory indexer so writes land in the
		// Qdrant `chat_messages` collection with the `message` named vector —
		// matching what ACE's recallPastChats() reads from.
		const { indexChatMessage } = await import('$lib/server/ace/chat-memory.js');
		const id = Math.floor(Math.random() * 0x1fffffffffffff);
		await indexChatMessage(
			{
				id,
				sessionId: data.sessionId,
				role: data.role ?? 'user',
				content: data.message.slice(0, 2000),
				timestamp: Date.now(),
			},
			embedding,
		);
	}
}

/** Codebase index worker — AST chunking + dual embedding for code search */
export class CodebaseIndexWorker extends QueueWorker<{
	scope: string;
	incremental?: boolean;
}> {
	readonly queue = 'codebase.index' as const;
	protected maxRetries = 1; // Expensive operation, limit retries

	async process(data: { scope: string; incremental?: boolean }): Promise<void> {
		const { chunkFiles } = await import('$lib/server/indexer/ast-chunker.js');
		const { indexChunks } = await import('$lib/server/indexer/dual-embedder.js');
		const { resolve } = await import('path');
		const { readdir } = await import('fs/promises');

		const ROOT = resolve(process.cwd());
		const SCOPE_GLOBS: Record<string, string[]> = {
			routes: ['src/routes'],
			lib: ['src/lib'],
			tests: ['tests'],
			all: ['src/routes', 'src/lib', 'tests']
		};
		const INDEXABLE_EXTENSIONS = new Set(['.ts', '.js', '.mts', '.mjs']);
		const SKIP_DIRS = new Set([
			'node_modules',
			'.svelte-kit',
			'archives',
			'backups',
			'phase104-backups'
		]);

		const collectFiles = async (dir: string): Promise<string[]> => {
			const files: string[] = [];
			try {
				const entries = await readdir(dir, { withFileTypes: true });
				for (const entry of entries) {
					if (SKIP_DIRS.has(entry.name)) continue;
					const full = resolve(dir, entry.name);
					if (entry.isDirectory()) {
						files.push(...(await collectFiles(full)));
					} else if (
						entry.isFile() &&
						INDEXABLE_EXTENSIONS.has(
							entry.name.slice(entry.name.lastIndexOf('.'))
						)
					) {
						if (
							full.includes('lib/services/') &&
							!full.includes('lib/server/services/')
						)
							continue;
						files.push(full);
					}
				}
			} catch {
				/* directory missing */
			}
			return files;
		};

		const dirs = SCOPE_GLOBS[data.scope] ?? SCOPE_GLOBS.all;
		const allFiles: string[] = [];
		for (const dir of dirs) {
			allFiles.push(...(await collectFiles(resolve(ROOT, dir))));
		}

		const chunks = await chunkFiles(allFiles, ROOT);
		await indexChunks(chunks);
		console.log(
			`[Worker:codebase.index] Indexed ${allFiles.length} files, ${chunks.length} chunks`
		);
	}
}

/** Web search ingestion worker — embeddings + Qdrant push for external research */
export class WebIngestWorker extends QueueWorker<import('../retrieval/web-ingest.js').WebIngestMessage> {
	readonly queue = 'kb.ingest' as const;

	async process(data: import('../retrieval/web-ingest.js').WebIngestMessage): Promise<void> {
		const { processWebIngestMessage } = await import('../retrieval/web-ingest.js');
		await processWebIngestMessage(data);
	}
}

// ─── Default Registry ────────────────────────────────────────────────────────

/**
 * Create a pre-configured registry with all 7 workers.
 * Call `registry.startAll()` at boot time.
 */
export function createDefaultRegistry(): WorkerRegistry {
	const registry = new WorkerRegistry();
	registry.register(new CacheInvalidateWorker() as QueueWorker<unknown>);
	registry.register(new DocumentEmbedWorker() as QueueWorker<unknown>);
	registry.register(new EvidenceProcessWorker() as QueueWorker<unknown>);
	registry.register(new AnalyticsTrackWorker() as QueueWorker<unknown>);
	registry.register(new VectorIndexWorker() as QueueWorker<unknown>);
	registry.register(new ChatContextWorker() as QueueWorker<unknown>);
	registry.register(new WebIngestWorker() as QueueWorker<unknown>);
	registry.register(new CodebaseIndexWorker() as QueueWorker<unknown>);
	return registry;
}
