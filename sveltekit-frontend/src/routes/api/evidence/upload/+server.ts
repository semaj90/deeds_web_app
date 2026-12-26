import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import crypto from 'crypto';
import { deleteSeaweedFile as deleteFile } from '$lib/server/seaweed-client.js';
import { putFileToSeaweed } from '$lib/server/storage/seaweed.js';
import { assertArtifactBucket, assertEvidenceBucket } from '$lib/server/storage/storage-buckets.js';
import { db } from '$lib/server/db/client';
import { eq, sql } from 'drizzle-orm';
import { evidence } from '$lib/server/db/schema-postgres.js';
import { createJob, updateJob } from '$lib/server/evidence-progress';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import {
  classifyUploadReplay,
  parseUploadIdempotencyKey,
  uploadIdentityFromKey,
} from '$lib/server/evidence-upload-idempotency-v1.js';
import {
  admitEvidenceCaseV1,
  EvidenceCaseNotFoundError,
} from '$lib/server/evidence-case-admission-v1.js';
import { formatEvidenceSourceRevisionV1 } from '$lib/server/evidence-source-revision-v1.js';
import {
  buildEvidenceIndexingReceiptV1,
  canProjectEvidenceEmbeddingToQdrantV1,
  validateEvidenceEmbeddingV1,
} from '$lib/server/evidence-indexing-receipt-v1.js';
import { qdrant } from '$lib/server/vector/qdrant-manager.js';
import { extractTextHybrid } from '$lib/server/ocr/hybrid.js';
import { chunkLegalDocument, type LegalChunk } from '$lib/server/indexer/legal-chunker.js';
import { extractEntities } from '$lib/server/analysis/entity-extraction.js';
import { extractAudioTrackToWav } from '$lib/server/analysis/media-processing.js';
import { detectForensicPatterns } from '$lib/server/analysis/forensics.js';
import { summarizeDocument } from '$lib/server/analysis/summarizer.js';
import { createAnalysisJob, enqueueJob, getAnalysisJob, updateAnalysisJob, completeAnalysisJob, failAnalysisJob } from '$lib/server/analysis/analysis-jobs.js';
import { registerPdfOcrFollowupAfterQueueV1 } from '$lib/server/evidence/evidence-upload-followup-v1.js';
import { embedGate, entityGate, forensicsGate, summarizeGate, gated, EMBED_BATCH_SIZE } from '$lib/server/analysis/concurrency-gate.js';
import { buildCodeFeatureRegistryEnqueueResult } from '$lib/server/analysis/code-feature-registry-enqueue.js';
import { heavyRateLimiter } from '$lib/server/middleware/rate-limiter.js';
import { detectEvidenceType, inferLegalClassification } from '$lib/server/evidence/type-detector.js';
import { invalidateEvidenceCache, invalidateCaseCache, invalidateACEChunksCache } from '$lib/server/cache/invalidation.js';
import { triggerEvidenceGpuAnalysis } from '$lib/server/gpu/background-analyzer.js';
import { extractSectionsFromText, detectSectionsHeuristic, type LangExtractSection } from '$lib/server/services/langextract-service.js';
import {
  serializeEvidenceMetadataBase64,
  type EvidenceMetadataProto,
} from '$lib/server/evidence/proto-serializer.js';
import { batchStoreEntities } from '$lib/server/features/evidence/index.js';
import { batchEmbedAndStoreEntities } from '$lib/server/evidence/batch-entity-embedder.js';
import { summarizeDoclingStructure } from '$lib/server/evidence/docling-structure.js';
import {
  registerPdfOcrWorkflowRun,
} from '$lib/server/workflows/pdf-ocr-workflow.js';

import { ENV } from '$lib/server/env.server.js';
import { resolveEvidenceUploaderId } from '$lib/server/evidence/evidence-upload-identity.js';
import { z } from 'zod';
import { getRedis } from '$lib/server/redis.js';
import { storeEvidenceImagePreviewV1 } from '$lib/server/rendering/evidence-image-preview-v1.js';
import { classifyDocument } from '$lib/server/nlp/analyzer.js';
import { createYOLOService } from '$lib/server/yolo.js';
import { LLAMA_SERVER_BASE_URL, LOCAL_VLM_MODEL } from '$lib/server/ai/local-llama-provider.js';
import { createUploadedFile } from '$lib/server/files/upload-file-service.js';

import { insertEvidenceSchema } from '$lib/server/db/zod-schemas.js';
import {
  evidenceQdrantPointId,
  type EvidenceEmbeddingProvenance,
} from '$lib/server/evidence/evidence-embedding-contract.js';
import {
  persistEvidenceVectorForProjectionV1,
  type EvidenceVectorDatabaseV1,
} from '$lib/server/evidence/evidence-vector-persistence-v1.js';
import { isEvidenceVectorOutboxAvailableV1 } from '$lib/server/evidence/evidence-vector-outbox-readiness-v1.js';
import { createEvidenceEmbeddingProducer } from '$lib/server/evidence/evidence-embedding-producer.js';

// Strict llama.cpp lane (:8081) bound to the EMB-PROV-01 receipt; re-probed on every call, fails closed.
const produceEvidenceEmbedding = createEvidenceEmbeddingProducer(ENV.EMBEDDING_STRICT_BASE_URL ?? 'http://127.0.0.1:8081');

const evidenceUploadSchema = z.object({
  title: insertEvidenceSchema.shape.title.optional(),
  description: insertEvidenceSchema.shape.description,
  caseId: insertEvidenceSchema.shape.caseId.optional(),
  evidenceType: insertEvidenceSchema.shape.evidenceType,
});

const BUCKET = ENV.SEAWEED_EVIDENCE_BUCKET;
const DERIVED_ARTIFACT_BUCKET = ENV.SEAWEED_ARTIFACTS_BUCKET;
const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 MB

async function updateUploadProgress(jobId: string, update: Parameters<typeof updateJob>[1]): Promise<void> {
  updateJob(jobId, update);

  const status = update.step === 'complete' ? 'completed' : update.step === 'error' ? 'failed' : 'running';
  try {
    await updateAnalysisJob(jobId, {
      status,
      progress: String(update.progress ?? 0),
      ...(update.error ? { error: update.error } : {}),
      ...(status === 'completed' || status === 'failed' ? { completedAt: new Date() } : {}),
    });
  } catch (error) {
    console.warn('[Upload] Failed to persist progress update:', error);
  }
}

/** Min text length before we try OCR fallback for scanned PDFs */
const MIN_PDF_TEXT_LENGTH = 50;

/** Extraction cache TTL: 7 days — stable results keyed by file hash */
const EXTRACTION_CACHE_TTL = 7 * 24 * 60 * 60;
const EXTRACTION_CACHE_PREFIX = 'extraction:text:';

type StageStatus = 'pending' | 'success' | 'warning' | 'skipped' | 'failed';

type StageRecord = {
  status: StageStatus;
  detail?: string;
  metrics?: Record<string, unknown>;
  updatedAt: string;
};

type ProcessingDiagnostics = {
  startedAt: string;
  completedAt: string | null;
  stages: Record<string, StageRecord>;
  warnings: Array<{ stage: string; detail: string; at: string }>;
};

const FALLBACK_UPLOAD_CASE_TITLE = 'General Evidence Uploads';
const FALLBACK_UPLOAD_CASE_DESCRIPTION =
  'Auto-created catchall case for evidence uploaded outside a specific case context.';

function getResultRows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) {
    return result as Record<string, unknown>[];
  }

  if (result && typeof result === 'object' && 'rows' in result) {
    const rows = (result as { rows?: Record<string, unknown>[] }).rows;
    return Array.isArray(rows) ? rows : [];
  }

  return [];
}

function createProcessingDiagnostics(): ProcessingDiagnostics {
  return {
    startedAt: new Date().toISOString(),
    completedAt: null,
    stages: {},
    warnings: [],
  };
}

function markStage(
  diagnostics: ProcessingDiagnostics,
  stage: string,
  status: StageStatus,
  detail?: string,
  metrics?: Record<string, unknown>
): void {
  diagnostics.stages[stage] = {
    status,
    detail,
    metrics,
    updatedAt: new Date().toISOString(),
  };
  if (status === 'warning' || status === 'failed') {
    diagnostics.warnings.push({
      stage,
      detail: detail ?? status,
      at: diagnostics.stages[stage].updatedAt,
    });
  }
}

async function persistProcessingDiagnostics(
  evidenceId: string,
  diagnostics: ProcessingDiagnostics,
  extraMetadata: Record<string, unknown> = {}
): Promise<void> {
  await db.execute(sql`
		UPDATE evidence SET ai_analysis = COALESCE(ai_analysis, '{}'::jsonb) || ${JSON.stringify({
      processingDiagnostics: diagnostics,
      ...extraMetadata,
    })}::jsonb
		WHERE id = ${evidenceId}
	`);
}

async function resolveEvidenceCaseId(requestedCaseId: string | null, ownerId: number): Promise<string> {
  return admitEvidenceCaseV1(requestedCaseId, ownerId, {
    findOwnedCase: async (caseId, userId) => {
      const row = await getAuthorizedCase(caseId, userId);
      return typeof row?.id === 'string' ? row.id : null;
    },
    findOwnedFallbackCase: async (userId) => {
      const row = getResultRows(await db.execute(sql`
        SELECT id
        FROM cases
        WHERE title = ${FALLBACK_UPLOAD_CASE_TITLE}
          AND (user_id = ${userId} OR assigned_attorney = ${userId})
        ORDER BY created_at ASC
        LIMIT 1
      `))[0];
      return typeof row?.id === 'string' ? row.id : null;
    },
    createFallbackCase: async (userId) => {
      const row = getResultRows(await db.execute(sql`
        INSERT INTO cases (title, description, user_id, status, priority)
        VALUES (
          ${FALLBACK_UPLOAD_CASE_TITLE},
          ${FALLBACK_UPLOAD_CASE_DESCRIPTION},
          ${userId},
          'open',
          'medium'
        )
        RETURNING id
      `))[0];
      return typeof row?.id === 'string' ? row.id : null;
    },
  });
}

/** Check Redis for cached extraction result by file SHA-256 hash. */
async function getCachedExtraction(
  fileHash: string
): Promise<{ text: string; method: string; doclingBlocks?: Record<string, unknown>[] } | null> {
  try {
    const redis = getRedis();
    const cached = await redis.get(`${EXTRACTION_CACHE_PREFIX}${fileHash}`);
    if (cached) return JSON.parse(cached);
  } catch {
    /* cache unavailable */
  }
  return null;
}

/** Cache extraction result in Redis keyed by file SHA-256 hash. */
async function setCachedExtraction(
  fileHash: string,
  result: { text: string; method: string; doclingBlocks?: Record<string, unknown>[] }
): Promise<void> {
  try {
    // Only cache results with meaningful text (>50 chars)
    if (result.text.length < 50) return;
    const redis = getRedis();
    await redis.set(
      `${EXTRACTION_CACHE_PREFIX}${fileHash}`,
      JSON.stringify({
        text: result.text,
        method: result.method,
        doclingBlocks: result.doclingBlocks?.slice(0, 50),
      }),
      'EX',
      EXTRACTION_CACHE_TTL
    );
  } catch {
    /* cache unavailable */
  }
}

/**
 * POST /api/evidence/upload
 * Pipeline: SeaweedFS S3 → PostgreSQL → text extraction (pdf-parse + OCR fallback) → chunk → embed → pgvector + Qdrant
 */
/** Answer a repeated idempotency key from the stored rows; null means the key is new. */
async function readUploadReplay(
  ids: { evidenceId: string; jobId: string },
  caseId: string,
  buffer: Buffer
): Promise<Response | null> {
  const rows = getResultRows(await db.execute(sql`
    SELECT hash, file_name, file_url, deleted_at IS NOT NULL AS deleted
    FROM evidence
    WHERE id = ${ids.evidenceId}::uuid AND case_id = ${caseId}::uuid
  `));
  const row = rows[0];
  if (!row) return null;

  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const replay = classifyUploadReplay({
    storedHash: typeof row.hash === 'string' ? row.hash : null,
    deleted: row.deleted === true,
    requestHash: `sha256:${fileHash}`,
    evidenceId: ids.evidenceId,
    caseId,
    job: await getAnalysisJob(ids.jobId),
  });
  if (replay.kind === 'CONFLICT') {
    return json({ success: false, error: replay.error }, { status: 409 });
  }
  const responseData = {
    id: ids.evidenceId,
    evidenceId: ids.evidenceId,
    fileId: null,
    caseId,
    jobId: ids.jobId,
    status: replay.status,
    processingStatus: replay.status,
    fileName: row.file_name,
    minioKey: String(row.file_url ?? '').replace(/^seaweed:\/\/[^/]+\//, ''),
    hash: fileHash,
  };
  return json({ success: true, idempotentReplay: true, ...responseData, data: responseData }, { status: 200 });
}

export const POST: RequestHandler = async ({ request, locals }) => {
  const uploaderUserId = resolveEvidenceUploaderId(locals.user?.id);

  // The centralized dev bypass populates locals.user in development. Never
  // invent an uploader identity here; uploads must remain attributable.
  if (!uploaderUserId) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  // evidence.uploaded_by is INTEGER (FK to users.id INTEGER), but locals.user.id may be a
  // UUID string under DEV_BYPASS_AUTH or Lucia v3 sessions. Coerce to integer if possible,
  // otherwise null (column is nullable). Schema drift between Drizzle declaration (uuid)
  // and actual DB (integer) — see drift cleanup TODO.
  const uploaderIntId = (() => {
    const n = Number(uploaderUserId);
    return Number.isFinite(n) && Number.isInteger(n) && n > 0 ? n : null;
  })();
  if (uploaderIntId === null) {
    return json(
      { success: false, error: 'Authenticated user has no valid evidence-owner identity' },
      { status: 403 }
    );
  }

  // Rate limit: 10 uploads/min per client (heavy operation)
  const rateCheck = heavyRateLimiter.check(request);
  if (!rateCheck.allowed) {
    return json(
      {
        success: false,
        error: `Rate limit exceeded. Try again in ${Math.ceil((rateCheck.resetTime - Date.now()) / 1000)}s`,
      },
      { status: 429 }
    );
  }

  let idempotencyKey: string | null;
  try {
    idempotencyKey = parseUploadIdempotencyKey(request.headers.get('idempotency-key'));
  } catch {
    return json({ success: false, error: 'INVALID_IDEMPOTENCY_KEY' }, { status: 400 });
  }

  let jobId: string = crypto.randomUUID();
  let uploadedObjectKey: string | null = null;
  let persistedEvidenceId: string | null = null;
  let persistedCaseId: string | null = null;
  let persistedFileName: string | null = null;
  let persistedFileHash: string | null = null;
  let persistedFileId: string | null = null;

  try {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch (parseErr) {
      console.error('[Upload] FormData parsing failed:', parseErr);
      return json(
        {
          success: false,
          error: 'Failed to parse multipart form data. Ensure Content-Type is multipart/form-data.',
        },
        { status: 400 }
      );
    }

    const file = formData.get('file') as File | null;

    if (!file || typeof file.arrayBuffer !== 'function') {
      console.warn('[Upload] No file in FormData. Keys:', Array.from(formData.keys()));
      return json({ success: false, error: 'No file provided' }, { status: 400 });
    }

    // Validate form fields with Zod
    const formFields = {
      title: formData.get('title')?.toString()?.trim() || undefined,
      description: formData.get('description')?.toString()?.trim() || undefined,
      caseId:
        formData.get('caseId')?.toString()?.trim() ||
        formData.get('case_id')?.toString()?.trim() ||
        undefined,
      evidenceType: formData.get('evidenceType')?.toString()?.trim() || undefined,
    };
    const parsed = evidenceUploadSchema.safeParse(formFields);
    if (!parsed.success) {
      return json(
        { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' },
        { status: 400 }
      );
    }
    const requestedCaseId = parsed.data.caseId ?? null;
    const title = parsed.data.title ?? '';
    const description = parsed.data.description ?? null;
    const userType = parsed.data.evidenceType;
    const autoType = detectEvidenceType(file.type, file.name);
    const evidenceType = userType && userType !== 'UNKNOWN' ? userType : autoType;
    let caseId: string;
    try {
      caseId = await resolveEvidenceCaseId(requestedCaseId, uploaderIntId);
    } catch (err) {
      if (err instanceof EvidenceCaseNotFoundError) {
        return json({ success: false, error: 'Case not found' }, { status: 404 });
      }
      throw err;
    }
    persistedCaseId = caseId;
    persistedFileName = file.name;
    const parseBooleanField = (key: string, defaultValue: boolean = false): boolean => {
      const val = formData.get(key);
      if (val === null) return defaultValue;
      const s = String(val).toLowerCase();
      return s === 'on' || s === 'true' || s === '1';
    };
    const enableAiAnalysis = parseBooleanField('enableAiAnalysis', true);
    const enableOcr = parseBooleanField('enableOcr', true);
    const enableEmbeddings = parseBooleanField('enableEmbeddings', true);
    const enableSummarization = parseBooleanField('enableSummarization', true);

    if (enableEmbeddings && !(await isEvidenceVectorOutboxAvailableV1())) {
      return json({ success: false, error: 'EVIDENCE_PROCESSING_SCHEMA_UNAVAILABLE' }, { status: 503 });
    }

    if (file.size > MAX_FILE_SIZE) {
      return json(
        { success: false, error: `File too large. Maximum ${MAX_FILE_SIZE / 1024 / 1024}MB.` },
        { status: 400 }
      );
    }

    // 1. Read file into buffer
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const admitted = idempotencyKey ? uploadIdentityFromKey(uploaderIntId, caseId, idempotencyKey) : null;
    if (admitted) {
      const replay = await readUploadReplay(admitted, caseId, buffer);
      if (replay) return replay;
      jobId = admitted.jobId;
    }

    // Register job for progress tracking
    createJob(jobId, String(uploaderUserId));
    updateJob(jobId, { step: 'uploading', progress: 10, message: `Uploading ${file.name}...` });

    // 2. Compute SHA-256 hash
    updateJob(jobId, { step: 'hashing', progress: 20, message: 'Computing file hash...' });
    const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
    persistedFileHash = fileHash;

    // 3. Upload to SeaweedFS S3
    updateJob(jobId, { step: 'storing', progress: 30, message: 'Storing in SeaweedFS...' });
    const ext = file.name.split('.').pop() ?? 'bin';
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const objectKey = `evidence/${caseId ?? 'default'}/${timestamp}-${crypto.randomBytes(4).toString('hex')}.${ext}`;

    uploadedObjectKey = objectKey;

    const storageUrl = `seaweed://${BUCKET}/${objectKey}`;

    // 4. Insert into PostgreSQL via Drizzle ORM
    updateJob(jobId, { step: 'db-insert', progress: 50, message: 'Saving to database...' });

    const evidenceNumber = `EV-${Date.now().toString(36).toUpperCase()}`;
    const VALID_EVIDENCE_TYPES = [
      'document',
      'photo',
      'video',
      'audio',
      'physical',
      'digital',
      'witness_statement',
      'forensic',
      'documentary',
      'testimonial',
      'demonstrative',
      'real',
      'circumstantial',
      'hearsay',
      'expert',
      'scientific',
      'real',
    ] as const;
    type EvidenceTypeVal = (typeof VALID_EVIDENCE_TYPES)[number];
    // evidence_type is NOT NULL in PostgreSQL. A missing or unknown submitted type
    // falls back to a MIME-derived default instead of inserting null.
    const mimeDefaultEvidenceType: EvidenceTypeVal = file.type.startsWith('image/')
      ? 'photo'
      : file.type.startsWith('video/')
        ? 'video'
        : file.type.startsWith('audio/')
          ? 'audio'
          : 'document';
    const safeEvidenceType: EvidenceTypeVal = VALID_EVIDENCE_TYPES.includes(
      evidenceType as EvidenceTypeVal
    )
      ? (evidenceType as EvidenceTypeVal)
      : mimeDefaultEvidenceType;

    const insertEvidence = db
      .insert(evidence)
      .values({
        ...(admitted ? { id: admitted.evidenceId } : {}),
        caseId,
        evidenceNumber,
        title: title || file.name,
        type: 'document',
        summary: description || `Uploaded file: ${file.name}`,
        description,
        evidenceType: safeEvidenceType,
        fileType: file.type,
        mimeType: file.type || null,
        fileUrl: storageUrl,
        fileName: file.name,
        fileSize: file.size,
        hash: 'sha256:' + fileHash,
        uploadedAt: new Date().toISOString(),
        aiAnalysis: {
          textLength: null,
          extractionMethod: null,
          extractionStatus: 'pending',
          uploadedVia: 'api',
          analysisRequested: enableAiAnalysis,
          processingOptions: {
            enableAiAnalysis,
            enableOcr,
            enableEmbeddings,
            enableSummarization,
          },
        },
        userId: uploaderIntId,
        uploadedBy: uploaderIntId,
      });
    const [inserted] = await (
      admitted ? insertEvidence.onConflictDoNothing({ target: evidence.id }) : insertEvidence
    ).returning({ id: evidence.id });

    if (!inserted) {
      // A parallel request with the same key inserted first. Nothing was stored by this one.
      uploadedObjectKey = null;
      return (
        (admitted && (await readUploadReplay(admitted, caseId, buffer))) ??
        json({ success: false, error: 'UPLOAD_IN_PROGRESS' }, { status: 409 })
      );
    }
    const evidenceId = inserted.id;
    persistedEvidenceId = evidenceId;
    const uploadedFile = await createUploadedFile({
      file,
      bytes: buffer,
      objectKey,
      bucket: BUCKET,
      storageBackend: 'seaweed',
      upload: async ({ objectKey, bytes, contentType }) => {
        assertEvidenceBucket(BUCKET);
        await putFileToSeaweed({
          bucket: BUCKET,
          objectKey,
          bytes: Buffer.from(bytes),
          contentType,
          metadata: { 'X-Evidence-Hash': fileHash },
        });
      },
      metadata: {
        evidenceId,
        caseId,
        jobId,
        source: 'evidence-upload',
      },
      allowInsertFailure: true,
    });
    const uploadedFileId = uploadedFile.file?.id ?? null;
    persistedFileId = uploadedFileId;

    await enqueueJob({
      id: jobId,
      evidenceId,
      caseId,
      jobType: 'upload_pipeline',
      result: {
        evidenceId,
        caseId,
        objectKey,
        object_bucket: BUCKET,
        sourceSha256: formatEvidenceSourceRevisionV1(fileHash),
        fileName: file.name,
        contentType: file.type,
        uploadedBy: uploaderIntId,
        enableEmbeddings,
      },
    });
    updateJob(jobId, {
      evidenceId,
      step: 'queued',
      progress: 0,
      message: 'Document stored; durable processing job queued',
    });

    const pdfOcrFollowup = await registerPdfOcrFollowupAfterQueueV1(
      enableOcr && evidenceType === 'PDF',
      () => registerPdfOcrWorkflowRun({
        workflowRunId: jobId,
        evidenceId,
        fileName: file.name,
        mimeType: file.type || 'application/pdf',
        ownerId: String(uploaderUserId),
      }),
    );
    if (pdfOcrFollowup === 'FAILED') {
      console.warn('[Upload] PDF OCR follow-up registration failed; upload_pipeline remains queued', {
        jobId,
        evidenceId,
      });
    }

    // 128px indexed preview for image uploads. Runs after the job is queued, so it cannot
    // affect the upload or its cleanup. It is derived only and never OCR or detector input.
    if (file.type.startsWith('image/')) {
      const preview = await storeEvidenceImagePreviewV1({
        evidenceId,
        sourceRevision: formatEvidenceSourceRevisionV1(fileHash),
        bytes: buffer,
        originalObjectKey: objectKey,
        put: ({ objectKey, bytes, contentType }) =>
          putFileToSeaweed({ bucket: BUCKET, objectKey, bytes, contentType, metadata: { 'X-Evidence-Hash': fileHash } }),
      });
      if (preview.status === 'UNAVAILABLE') {
        console.warn('[Upload] 128px preview unavailable', { evidenceId, reason: preview.reason });
      }
    }

    // 4b. Audit log — chain of custody
    import('$lib/server/features/evidence/audit/evidence-audit.js')
      .then(({ logEvidenceAction }) => {
        logEvidenceAction(evidenceId, 'uploaded', {
          changes: {
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type,
            hash: fileHash,
            caseId,
          },
        });
      })
      .catch(() => {
        /* audit is non-critical */
      });

    // 7. Invalidate evidence and case caches
    await Promise.all([
      invalidateEvidenceCache(evidenceId, caseId, 'evidence_create'),
      caseId ? invalidateCaseCache(caseId, 'evidence_create') : Promise.resolve(),
      caseId ? invalidateACEChunksCache(caseId, 'evidence_create') : Promise.resolve(),
    ]).catch((err) => console.warn('[Upload] Cache invalidation failed:', err));

    // 8. Sync case to Neo4j graph (non-blocking) — includes new evidence relationships
    if (caseId) {
      import('$lib/server/graph/pg-neo4j-sync.js')
        .then(({ syncCaseToGraph }) =>
          syncCaseToGraph(caseId).catch((err) => console.warn('[neo4j-sync] evidence upload:', err))
        )
        .catch(() => {});
    }

    const responseData = {
      id: evidenceId,
      evidenceId,
      fileId: uploadedFileId,
      caseId,
      jobId,
      status: 'queued',
      processingStatus: 'queued',
      fileName: file.name,
      minioKey: objectKey,
      hash: fileHash,
    };

    return json(
      {
        success: true,
        ...responseData,
        data: responseData,
      },
      { status: 201 }
    );
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Unknown error';
    const errorStack = err instanceof Error ? err.stack : '';

    console.error('[Upload] Pipeline error:', {
      message: errorMessage,
      stack: errorStack,
      jobId,
      uploadedObjectKey,
      timestamp: new Date().toISOString(),
    });

    // The INSERT may have committed even if the client lost its response. Read
    // the existing durable owner before compensating, or cleanup could orphan
    // a queued job by deleting its evidence row and object.
    if (persistedEvidenceId && uploadedObjectKey) {
      try {
        const durableJob = await getAnalysisJob(jobId);
        if (durableJob) {
          const jobMatchesUpload =
            durableJob.evidenceId === persistedEvidenceId &&
            durableJob.caseId === persistedCaseId &&
            durableJob.jobType === 'upload_pipeline';
          if (!jobMatchesUpload) {
            return json(
              { success: false, error: 'UPLOAD_JOB_IDENTITY_UNCERTAIN', jobId, evidenceId: persistedEvidenceId, data: null },
              { status: 503 },
            );
          }

          const responseData = {
            id: persistedEvidenceId,
            evidenceId: persistedEvidenceId,
            fileId: persistedFileId,
            caseId: persistedCaseId,
            jobId,
            status: durableJob.status,
            processingStatus: durableJob.status,
            fileName: persistedFileName,
            minioKey: uploadedObjectKey,
            hash: persistedFileHash,
          };
          return json({ success: true, ...responseData, data: responseData }, { status: 202 });
        }
      } catch (readbackError) {
        console.error('[Upload] Could not resolve durable job outcome; preserving upload artifacts:', {
          jobId,
          evidenceId: persistedEvidenceId,
          error: readbackError instanceof Error ? readbackError.message : 'readback failed',
        });
        return json(
          { success: false, error: 'UPLOAD_OUTCOME_UNCERTAIN', jobId, evidenceId: persistedEvidenceId, data: null },
          { status: 503 },
        );
      }
    }

    if (uploadedObjectKey) {
      await deleteFile(BUCKET, uploadedObjectKey).catch(() => false);
    }
    if (persistedEvidenceId) {
      try {
        await db.delete(evidence).where(eq(evidence.id, persistedEvidenceId));
      } catch (cleanupError) {
        console.error('[Upload] Failed to roll back evidence row after upload failure:', cleanupError);
      }
    }
    await updateUploadProgress(jobId, { step: 'error', progress: 0, message: 'Upload processing failed' });
    return json(
      {
        success: false,
        error: 'Evidence upload processing failed',
        jobId,
        data: null,
      },
      { status: 500 }
    );
  }
};

/**
 * Extract text from a file buffer based on extension.
 * PDF: pdf-parse first, then OCR fallback if text is too short (scanned PDFs).
 * Images: OCR via Tesseract (native CLI) → tesseract.js fallback.
 * Text files: UTF-8 decode.
 */
async function extractText(
  fileName: string,
  buffer: Buffer,
  mimeType?: string
): Promise<{ text: string; method: string; doclingBlocks?: Record<string, unknown>[] }> {
  // Video uploads: extract the audio track (ffmpeg → WAV) and reuse the audio ASR tiers below.
  // A failed or track-less extraction keeps the original file, so behaviour is unchanged there.
  const isVideoUpload =
    /\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(fileName) || (mimeType?.startsWith('video/') ?? false);
  if (isVideoUpload) {
    try {
      buffer = await extractAudioTrackToWav(buffer, fileName);
      fileName = 'audio-track.wav';
      mimeType = 'audio/wav';
    } catch (err) {
      console.warn(
        '[Upload] Video audio extraction skipped:',
        err instanceof Error ? err.message : err
      );
    }
  }

  const isPDF = /\.pdf$/i.test(fileName);
  const isImage = /\.(png|jpg|jpeg|tiff|tif|bmp|webp)$/i.test(fileName);
  const isAudio =
    /\.(mp3|wav|m4a|ogg|flac|aac|wma)$/i.test(fileName) ||
    (mimeType?.startsWith('audio/') ?? false);

  // Audio files: transcribe via Docling ASR → Whisper fallback
  if (isAudio) {
    // Tier 1: Specialized MediaProcessing (faster-whisper GPU)
    try {
      const { transcribeAudio } = await import('$lib/server/analysis/media-processing.js');
      const { writeFile: writeTmp, unlink: unlinkTmp } = await import('fs/promises');
      const { tmpdir } = await import('os');
      const { join } = await import('path');
      const { randomUUID } = await import('crypto');
      const ext = '.' + (fileName.split('.').pop()?.toLowerCase() ?? 'wav');
      const tmpPath = join(tmpdir(), `transcribe-upload-${randomUUID()}${ext}`);

      await writeTmp(tmpPath, buffer);
      try {
        const result = await transcribeAudio(tmpPath, `upload-${Date.now()}`);
        if (result.text.trim().length > 0) {
          return {
            text: result.text,
            method: `faster-whisper-${result.language}`,
            doclingBlocks: result.chunks.map((c: any) => ({
              type: 'transcript_segment',
              text: c.text,
              start: c.start,
              end: c.end,
            })),
          };
        }
      } finally {
        await unlinkTmp(tmpPath).catch(() => {});
      }
    } catch (err) {
      console.warn('[Upload] MediaProcessing ASR failed, trying Docling:', err);
    }

    // Tier 2: Docling ASR
    try {
      const { isDoclingAvailable, transcribeAudio } = await import('$lib/server/docling.js');
      if (await isDoclingAvailable()) {
        const result = await transcribeAudio(buffer, mimeType || 'audio/wav');
        if (result.fullText.trim().length > 0) {
          return { text: result.fullText, method: 'docling-asr', doclingBlocks: result.blocks };
        }
      }
    } catch (err) {
      console.warn(
        '[Upload] Docling ASR failed, trying nodejs-whisper:',
        err instanceof Error ? err.message : err
      );
    }
    // Tier 2: Whisper (nodejs-whisper) — multilingual base model
    try {
      const {
        writeFile: writeTmp,
        unlink: unlinkTmp,
        readFile: readTmp,
      } = await import('fs/promises');
      const { tmpdir } = await import('os');
      const { join } = await import('path');
      const { randomUUID } = await import('crypto');
      const ext = '.' + (fileName.split('.').pop()?.toLowerCase() ?? 'wav');
      const tmpPath = join(tmpdir(), `whisper-evidence-${randomUUID()}${ext}`);
      await writeTmp(tmpPath, buffer);
      try {
        const { nodewhisper } = await import('nodejs-whisper');
        const whisperModel = process.env.WHISPER_MODEL ?? 'base';
        const transcript = await nodewhisper(tmpPath, {
          modelName: whisperModel,
          removeWavFileAfterTranscription: false,
          withCuda: (process.env.WHISPER_CUDA ?? 'true') === 'true',
          whisperOptions: { outputInText: true, outputInJsonFull: true },
        });
        const text = Array.isArray(transcript)
          ? transcript
              .map((t: any) => t.speech ?? t.text ?? '')
              .join(' ')
              .trim()
          : String(transcript ?? '').trim();
        // Try reading JSON output for language + segments
        const wavBase = tmpPath.replace(/\.[^.]+$/, '.wav');
        const jsonPath = wavBase + '.json';
        let detectedLang: string | null = null;
        try {
          const jsonData = await readTmp(jsonPath, 'utf-8');
          const parsed = JSON.parse(jsonData);
          detectedLang = parsed?.result?.language ?? parsed?.params?.language ?? null;
          await unlinkTmp(jsonPath).catch(() => {});
        } catch {
          /* no JSON output */
        }
        await unlinkTmp(tmpPath).catch(() => {});
        const txtPath = wavBase + '.txt';
        await unlinkTmp(txtPath).catch(() => {});
        if (wavBase !== tmpPath) await unlinkTmp(wavBase).catch(() => {});
        if (text.length > 0) {
          return {
            text,
            method: `whisper-${whisperModel}${detectedLang ? `-${detectedLang}` : ''}`,
          };
        }
      } finally {
        await writeTmp(tmpPath, '').catch(() => {}); // ensure cleanup
        await (await import('fs/promises')).unlink(tmpPath).catch(() => {});
      }
    } catch (err) {
      console.warn(
        '[Upload] Whisper transcription failed:',
        err instanceof Error ? err.message : err
      );
    }
    return { text: `Audio evidence file: ${fileName}`, method: 'audio-placeholder' };
  }

  if (isPDF) {
    // Try Docling first for layout-aware PDF extraction (IBM granite-docling-258m)
    try {
      const { isDoclingAvailable, analyzeDocumentWithDocling } = await import(
        '$lib/server/docling.js'
      );
      if (await isDoclingAvailable()) {
        const doclingResult = await analyzeDocumentWithDocling({
          fileBuffer: buffer,
          mimeType: 'application/pdf',
        });
        if (doclingResult.fullText.trim().length >= MIN_PDF_TEXT_LENGTH) {
          return {
            text: doclingResult.fullText,
            method: 'docling',
            doclingBlocks: doclingResult.blocks,
          };
        }
        console.log(
          `[Upload] Docling text too short (${doclingResult.fullText.trim().length} chars), falling back`
        );
      }
    } catch (err) {
      console.warn('[Upload] Docling failed, falling back to pdf-parse:', err);
    }

    try {
      const { parsePdfBuffer } = await import('$lib/server/pdf/pdf-parser.js');
      const parsed = await parsePdfBuffer(buffer);
      const text = parsed.text ?? '';

      // If pdf-parse got enough text, use it
      if (text.trim().length >= MIN_PDF_TEXT_LENGTH) {
        return { text, method: 'pdf-parse' };
      }

      // Scanned PDF — pdf-parse returned near-empty text, try Granite-Docling (renders pages to images)
      console.log(
        `[Upload] PDF text too short (${text.trim().length} chars), trying Granite-Docling for ${fileName}`
      );
      try {
        const { isGraniteDoclingAvailable, analyzePdfWithGraniteDocling } = await import(
          '$lib/server/analysis/granite-docling.js'
        );
        if (await isGraniteDoclingAvailable()) {
          const gdResult = await analyzePdfWithGraniteDocling(buffer);
          if (gdResult.fullText.trim().length >= MIN_PDF_TEXT_LENGTH) {
            return {
              text: gdResult.fullText,
              method: 'granite-docling-pdf',
              doclingBlocks: gdResult.blocks,
            };
          }
          console.log(
            `[Upload] Granite-Docling PDF text too short (${gdResult.fullText.trim().length} chars), falling back to OCR`
          );
        }
      } catch (gdErr) {
        console.warn('[Upload] Granite-Docling PDF failed, falling back to OCR:', gdErr);
      }

      const ocrResult = await extractTextHybrid(buffer, fileName);
      if (ocrResult.text.trim().length > text.trim().length) {
        return { text: ocrResult.text, method: `ocr-${ocrResult.method}` };
      }

      // OCR didn't improve — return whatever pdf-parse gave us
      return { text, method: 'pdf-parse' };
    } catch (err) {
      console.warn('[Upload] PDF parse failed, trying OCR:', err);
      try {
        const ocrResult = await extractTextHybrid(buffer, fileName);
        return { text: ocrResult.text, method: `ocr-${ocrResult.method}` };
      } catch {
        return { text: '', method: 'failed' };
      }
    }
  }

  if (isImage) {
    // First: scan for legacy LegalAI metadata embedded in the PNG by a prior
    // analysis pass. If found, the buffer is a "portable evidence artifact"
    // and we can recover its prior analysis without re-running OCR/VLM.
    if (/\.png$/i.test(fileName)) {
      try {
        const { extractLegalMetadata } = await import('$lib/server/png-embed-extractor.js');
        const dataUrl = `data:image/png;base64,${buffer.toString('base64')}`;
        const embedded = extractLegalMetadata(dataUrl);
        if (embedded?.analysis_results) {
          console.log(
            `[Upload] Recovered embedded LegalAI metadata from PNG (evidence_id=${embedded.evidence_id})`
          );
          // Surface the prior analysis as a fast-path; OCR still runs below for fresh text.
          // Caller can compare freshOcr vs embedded.analysis_results to detect tampering.
        }
      } catch (err) {
        // Non-fatal — proceed to normal extraction
      }
    }

    // Try Granite-Docling first for layout-aware document understanding (tables, equations, structure)
    try {
      const { isGraniteDoclingAvailable, analyzeImageWithGraniteDocling } = await import(
        '$lib/server/analysis/granite-docling.js'
      );
      if (await isGraniteDoclingAvailable()) {
        const gdResult = await analyzeImageWithGraniteDocling(buffer);
        if (gdResult.fullText.trim().length >= MIN_PDF_TEXT_LENGTH) {
          return {
            text: gdResult.fullText,
            method: 'granite-docling',
            doclingBlocks: gdResult.blocks,
          };
        }
        console.log(
          `[Upload] Granite-Docling text too short (${gdResult.fullText.trim().length} chars), falling back to OCR`
        );
      }
    } catch (err) {
      console.warn('[Upload] Granite-Docling failed, falling back to OCR:', err);
    }

    // Resize large images before OCR (max 1280px — Tesseract quality sweet-spot)
    let processBuffer = buffer;
    try {
      const sharp = (await import('sharp')).default;
      const meta = await sharp(buffer).metadata();
      if (meta.width && meta.width > 1280) {
        processBuffer = await sharp(buffer)
          .resize(1280, null, { fit: 'inside', withoutEnlargement: true })
          .toBuffer();
        console.log(
          `[Upload] Resized image ${meta.width}x${meta.height} -> 1280px for ${fileName}`
        );
      }
    } catch {
      /* sharp unavailable, use original buffer */
    }

    const ocrResult = await extractTextHybrid(processBuffer, fileName);

    // If OCR returned meaningful text, use it
    if (ocrResult.text.trim().length >= MIN_PDF_TEXT_LENGTH) {
      return { text: ocrResult.text, method: `ocr-${ocrResult.method}` };
    }

    // VLM fallback: when OCR fails or returns too little text, use the Ornith 1.5 VLM on llama-server :8090 to describe the image
    console.log(
      `[Upload] OCR text too short (${ocrResult.text.trim().length} chars), trying VLM for ${fileName}`
    );
    try {
      const { analyzeEvidenceImage } = await import(
        '$lib/server/analysis/vlm-evidence-analyzer.js'
      );
      const vlmResult = await analyzeEvidenceImage({
        buffer,
        fileName,
        promptOverride: `Extract ALL visible text from this image. Include every word, number, date, name, and label you can read. If this is a document, preserve the structure (headings, paragraphs, lists). If text is not clearly readable, describe what the image contains in detail for legal evidence purposes.\n\nRespond in JSON format:\n{"extractedText": "...", "description": "...", "confidence": 0.0}`,
      });
      // Combine VLM description with any partial OCR text
      const vlmText = vlmResult.summary || '';
      if (vlmText.length > ocrResult.text.trim().length) {
        const combined = ocrResult.text.trim()
          ? `${ocrResult.text.trim()}\n\n[VLM Analysis]\n${vlmText}`
          : vlmText;
        return { text: combined, method: `vlm-ocr-fallback (${vlmResult.model})` };
      }
    } catch (err) {
      console.warn('[Upload] VLM OCR fallback failed:', err);
    }

    // Return whatever OCR gave us (may be empty)
    return { text: ocrResult.text, method: `ocr-${ocrResult.method}` };
  }

  const isTextBased = /\.(txt|md|docx|html|csv|json|xml|log)$/i.test(fileName);
  if (isTextBased) {
    return { text: buffer.toString('utf-8'), method: 'utf8' };
  }

  return { text: `Evidence file: ${fileName}`, method: 'filename-only' };
}

/**
 * Find the best-matching legal section type for a chunk based on character offset overlap.
 * Returns the section_type with the greatest overlap, or null if no overlap.
 */
function findChunkSectionType(
  chunkStart: number,
  chunkEnd: number,
  sections: LangExtractSection[]
): string | null {
  let bestType: string | null = null;
  let bestOverlap = 0;
  for (const s of sections) {
    const overlapStart = Math.max(chunkStart, s.start_offset);
    const overlapEnd = Math.min(chunkEnd, s.end_offset);
    const overlap = overlapEnd - overlapStart;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestType = s.section_type;
    }
  }
  return bestType;
}

/**
 * Background processing: extract text → legal-aware chunk → embed → pgvector + Qdrant + graph nodes.
 */
async function processAndEmbed(
  jobId: string,
  evidenceId: string,
  fileName: string,
  buffer: Buffer,
  caseId: string | null,
  evidenceType: string = 'document'
): Promise<void> {
  const diagnostics = createProcessingDiagnostics();
  let depthAnalysis: {
    depthMapUrl: string;
    depthSha256: string;
    sourceRevision: string;
    modelId: string;
    modelRevision: string;
    modelRevisionStatus: 'VERIFIED' | 'UNVERIFIED';
    modelLicense: string;
    depthType: string;
    width: number;
    height: number;
    processingTimeMs: number;
  } | null = null;
  markStage(diagnostics, 'extraction', 'pending', 'Awaiting text extraction');
  markStage(diagnostics, 'chunking', 'pending', 'Awaiting chunk generation');
  markStage(diagnostics, 'embedding', 'pending', 'Awaiting chunk embeddings');
  markStage(diagnostics, 'vector_storage', 'pending', 'Awaiting pgvector persistence');
  markStage(diagnostics, 'qdrant_index', 'pending', 'Awaiting Qdrant upsert');
  markStage(diagnostics, 'graph', 'pending', 'Awaiting graph node generation');
  markStage(diagnostics, 'entities', 'pending', 'Awaiting entity extraction');
  markStage(diagnostics, 'forensics', 'pending', 'Awaiting forensic analysis');
  markStage(diagnostics, 'vision', 'pending', 'Awaiting image analysis');
  markStage(
    diagnostics,
    'classification',
    'pending',
    'Awaiting LangExtract and NLP classification'
  );
  markStage(diagnostics, 'summary', 'pending', 'Awaiting summary generation');
  markStage(diagnostics, 'summary_embedding', 'pending', 'Awaiting summary embedding');
  markStage(diagnostics, 'auto_tagging', 'pending', 'Awaiting auto-tagging');
  markStage(diagnostics, 'metadata_persist', 'pending', 'Awaiting metadata persistence');
  markStage(diagnostics, 'gpu_analysis', 'pending', 'Awaiting background GPU analysis');
  markStage(diagnostics, 'pipeline_job', 'pending', 'Awaiting pipeline job creation');
  markStage(
    diagnostics,
    'docling_enrichment',
    'pending',
    'Awaiting Granite-Docling structural analysis'
  );
  markStage(diagnostics, 'docling_vlm_rerank', 'pending', 'Awaiting VLM section reranking');
  markStage(
    diagnostics,
    'scene_reconstruction',
    'pending',
    'Awaiting monocular depth and 3D scene reconstruction'
  );

  await updateUploadProgress(jobId, { step: 'extracting', progress: 65, message: 'Extracting text...' });

  // Check extraction cache by file hash (SHA-256 keyed, 7-day TTL)
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const sourceRevision = formatEvidenceSourceRevisionV1(fileHash);
  let extractionResult = await getCachedExtraction(fileHash);
  if (extractionResult) {
    console.log(
      `[Upload] Extraction cache HIT for ${fileName} (hash=${fileHash.slice(0, 8)}, method=${extractionResult.method})`
    );
    markStage(
      diagnostics,
      'extraction',
      'success',
      `Extraction cache hit via ${extractionResult.method}`,
      {
        cacheHit: true,
        method: extractionResult.method,
      }
    );
  } else {
    extractionResult = await extractText(fileName, buffer);
    setCachedExtraction(fileHash, extractionResult).catch(() => {});
    markStage(
      diagnostics,
      'extraction',
      'success',
      `Extracted text via ${extractionResult.method}`,
      {
        cacheHit: false,
        method: extractionResult.method,
        textLength: extractionResult.text.length,
      }
    );
  }

  const { text: fullText, method: extractionMethod } = extractionResult;
  let { doclingBlocks } = extractionResult;
  if (!fullText.trim()) {
    markStage(diagnostics, 'chunking', 'skipped', 'No text extracted');
    markStage(diagnostics, 'embedding', 'skipped', 'No text extracted');
    markStage(diagnostics, 'vector_storage', 'skipped', 'No text extracted');
    markStage(diagnostics, 'qdrant_index', 'skipped', 'No text extracted');
    markStage(diagnostics, 'graph', 'skipped', 'No text extracted');
    markStage(diagnostics, 'entities', 'skipped', 'No text extracted');
    markStage(diagnostics, 'forensics', 'skipped', 'No text extracted');
    markStage(
      diagnostics,
      'vision',
      /\.(png|jpg|jpeg|tiff|tif|bmp|webp)$/i.test(fileName) ? 'warning' : 'skipped',
      'Image analysis unavailable because OCR returned no text'
    );
    markStage(diagnostics, 'classification', 'skipped', 'No text extracted');
    markStage(diagnostics, 'summary', 'skipped', 'No text extracted');
    markStage(diagnostics, 'summary_embedding', 'skipped', 'No summary produced');
    markStage(diagnostics, 'auto_tagging', 'skipped', 'No text extracted');
    diagnostics.completedAt = new Date().toISOString();
    await persistProcessingDiagnostics(evidenceId, diagnostics, {
      extractionMethod,
      textLength: 0,
      analysisTimestamp: diagnostics.completedAt,
    });
    // Update status so it doesn't stay 'pending' forever
    await db
      .execute(
        sql`
      UPDATE evidence
      SET ai_analysis = COALESCE(ai_analysis, '{}'::jsonb) || ${JSON.stringify({
        textLength: 0,
        extractionMethod,
        note: 'No text extracted from file',
      })}::jsonb
      WHERE id = ${evidenceId}
    `
      )
      .catch(() => {});
    await updateUploadProgress(jobId, {
      step: 'complete',
      progress: 100,
      message: 'Upload complete (no text to embed)',
    });
    return;
  }

  console.log(
    `[Upload] Extracted ${fullText.length} chars via ${extractionMethod} from ${fileName}`
  );

  const codeFeatureEnqueue = buildCodeFeatureRegistryEnqueueResult({
    evidenceId,
    caseId,
    fileName,
    fileHash,
    fullText,
  });
  if (codeFeatureEnqueue) {
    try {
      const codeFeatureJobId = await enqueueJob({
        evidenceId,
        caseId,
        jobType: codeFeatureEnqueue.jobType,
        result: codeFeatureEnqueue.result,
      });
      await updateAnalysisJob(codeFeatureJobId, { progress: '25' });
      markStage(diagnostics, 'code_feature_registry', 'pending', 'Queued code feature registry job', {
        sourceKind: 'code',
        jobId: codeFeatureJobId,
      });
    } catch (err) {
      console.warn('[Upload] Code feature registry enqueue failed (non-fatal):', err);
      markStage(diagnostics, 'code_feature_registry', 'warning', 'Code feature registry enqueue failed');
    }
  }

  // Persist extracted text + method to evidence row (was missing — caused textLength: 0)
  try {
    await db.execute(sql`
      UPDATE evidence
      SET ai_analysis = COALESCE(ai_analysis, '{}'::jsonb) || ${JSON.stringify({
        textLength: fullText.length,
        extractionMethod,
        extractedTextPreview: fullText.slice(0, 4000),
      })}::jsonb,
          ai_summary = COALESCE(ai_summary, ${fullText.slice(0, 2000)})
      WHERE id = ${evidenceId}
    `);
  } catch (err) {
    console.warn('[Upload] Failed to persist extracted text:', err);
  }

  // ── Granite-Docling structural enrichment (PRIMARY — runs on ALL PDFs + images) ───
  // When initial extraction came from pdf-parse/OCR/etc., Granite-Docling adds structural
  // DocTags (headings, tables, lists, equations, sections) that feed into legal-chunker
  // for richer metadata, Qdrant tagged vector indexing, and ACE contextual chat.
  const isPdfOrImage = /\.(pdf|png|jpg|jpeg|tiff|tif|bmp|webp)$/i.test(fileName);
  let doclingQualityScore: number | null = null;
  let doclingVlmSections: string[] = [];

  if (!doclingBlocks && isPdfOrImage) {
    await updateUploadProgress(jobId, {
      step: 'structuring',
      progress: 67,
      message: 'Running structural document analysis (Granite-Docling)...',
    });
    try {
      const {
        isGraniteDoclingAvailable,
        analyzeImageWithGraniteDocling,
        analyzePdfWithGraniteDocling,
      } = await import('$lib/server/analysis/granite-docling.js');
      if (await isGraniteDoclingAvailable()) {
        const isPDF = /\.pdf$/i.test(fileName);
        const gdResult = isPDF
          ? await analyzePdfWithGraniteDocling(buffer, 10)
          : await analyzeImageWithGraniteDocling(buffer);
        if (gdResult.blocks.length > 0) {
          doclingBlocks = gdResult.blocks;
          console.log(
            `[Upload] Granite-Docling enrichment: ${gdResult.blocks.length} structural blocks for ${fileName} (${gdResult.processingTimeMs}ms)`
          );
          markStage(
            diagnostics,
            'docling_enrichment',
            'success',
            `Granite-Docling extracted ${gdResult.blocks.length} structural block(s)`,
            {
              blockCount: gdResult.blocks.length,
              processingTimeMs: gdResult.processingTimeMs,
              blockTypes: [...new Set(gdResult.blocks.map((b: any) => b.type))],
            }
          );
        } else {
          markStage(
            diagnostics,
            'docling_enrichment',
            'warning',
            'Granite-Docling returned no blocks'
          );
        }
      } else {
        markStage(
          diagnostics,
          'docling_enrichment',
          'skipped',
          'Granite-Docling model not available in Ollama'
        );
      }
    } catch (err) {
      console.warn('[Upload] Granite-Docling enrichment failed (non-fatal):', err);
      markStage(
        diagnostics,
        'docling_enrichment',
        'warning',
        'Granite-Docling enrichment failed; proceeding without structural metadata'
      );
    }
  } else if (doclingBlocks) {
    markStage(
      diagnostics,
      'docling_enrichment',
      'skipped',
      `DocTags already present from primary extraction (${extractionMethod})`
    );
  } else {
    markStage(
      diagnostics,
      'docling_enrichment',
      'skipped',
      'File type not suitable for Granite-Docling structural analysis'
    );
  }

  // ── VLM section reranking via Gemma4 ──────────────────────────────────────
  // Validates Granite-Docling structural sections with Gemma4 VLM for legal
  // relevance scoring. Acts as a safety net when LangExtract misses sections.
  // Produces quality score + section type labels for Qdrant payload enrichment.
  if (doclingBlocks && (doclingBlocks as any[]).length > 0) {
    try {
      const blocks = doclingBlocks as Array<{ type: string; text: string; page?: number }>;
      const sectionSummary = blocks
        .slice(0, 25)
        .map((b, i) => `${i + 1}. [${b.type}] ${b.text.slice(0, 150)}`)
        .join('\n');

      const vlmRerankRes = await fetch(`${LLAMA_SERVER_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: LOCAL_VLM_MODEL,
          messages: [
            {
              role: 'system',
              content: 'You are a legal document analyst. Return only valid JSON.',
            },
            {
              role: 'user',
              content: `You are a legal document analyst. Below are sections extracted from an evidence document via structural analysis.\n\nFor each section, assess its legal relevance. Output a JSON object with:\n- "quality": overall document structural quality score 0.0 to 1.0\n- "sections": array of detected legal section types from this list: FACTS, LEGAL_AUTHORITY, CLAIMS, PROCEDURAL_HISTORY, EVIDENCE, PRAYER_HOLDING, TESTIMONY, FINANCIAL, CONTRACT, CORRESPONDENCE, OTHER\n\nSections:\n${sectionSummary}\n\nRespond with ONLY the JSON object, no explanation.`,
            },
          ],
          stream: false,
          temperature: 0,
          max_tokens: 512,
        }),
        signal: AbortSignal.timeout(45_000),
      });

      if (vlmRerankRes.ok) {
        const vlmData = await vlmRerankRes.json();
        const rawResponse: string = vlmData.choices?.[0]?.message?.content ?? '';
        const jsonMatch = rawResponse.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            const parsed = JSON.parse(jsonMatch[0]);
            if (typeof parsed.quality === 'number') {
              doclingQualityScore = Math.min(1, Math.max(0, parsed.quality));
            }
            if (Array.isArray(parsed.sections)) {
              doclingVlmSections = parsed.sections
                .filter((s: unknown) => typeof s === 'string')
                .slice(0, 20);
            }
          } catch {
            /* JSON parse failed */
          }
        }

        if (doclingQualityScore !== null || doclingVlmSections.length > 0) {
          console.log(
            `[Upload] VLM rerank: quality=${doclingQualityScore}, sections=[${doclingVlmSections.join(', ')}] for ${fileName}`
          );
          markStage(
            diagnostics,
            'docling_vlm_rerank',
            'success',
            `VLM scored quality=${doclingQualityScore?.toFixed(2)}, ${doclingVlmSections.length} section types`,
            {
              qualityScore: doclingQualityScore,
              sectionTypes: doclingVlmSections,
            }
          );
        } else {
          markStage(
            diagnostics,
            'docling_vlm_rerank',
            'warning',
            'VLM response did not contain parseable scores'
          );
        }
      } else {
        markStage(
          diagnostics,
          'docling_vlm_rerank',
          'warning',
          `VLM returned status ${vlmRerankRes.status}`
        );
      }
    } catch (err) {
      console.warn('[Upload] VLM section reranking failed (non-fatal):', err);
      markStage(
        diagnostics,
        'docling_vlm_rerank',
        'warning',
        'VLM reranking failed; LangExtract results will be used as primary'
      );
    }
  } else {
    markStage(
      diagnostics,
      'docling_vlm_rerank',
      'skipped',
      'No DocTags blocks available for VLM reranking'
    );
  }

  // Structure-aware chunking: uses DocTags blocks if available (Granite-Docling),
  // otherwise detects ARTICLE/SECTION/§ headings and preserves section paths
  const typedDoclingBlocks = doclingBlocks as
    | Array<{ type: string; text: string; page: number; bbox?: [number, number, number, number] }>
    | undefined;
  const doclingStructure = summarizeDoclingStructure(
    (typedDoclingBlocks ?? []) as Array<{
      type:
        | 'paragraph'
        | 'heading'
        | 'table'
        | 'list'
        | 'equation'
        | 'image'
        | 'transcription'
        | 'other';
      text: string;
      page: number;
      bbox?: [number, number, number, number];
    }>
  );
  const legalChunks = chunkLegalDocument(fullText, {
    maxTokens: 512,
    overlap: 128,
    doclingBlocks: typedDoclingBlocks,
  });
  const hasStructure = legalChunks.some((c) => c.sectionPath.length > 0);
  const hasDocTags = legalChunks.some((c) => c.doctagTypes && c.doctagTypes.length > 0);
  console.log(
    `[Upload] ${legalChunks.length} chunks, structure=${hasStructure ? 'legal' : 'flat'}, docTags=${hasDocTags}`
  );
  markStage(diagnostics, 'chunking', 'success', `Generated ${legalChunks.length} legal chunk(s)`, {
    chunkCount: legalChunks.length,
    hasStructure,
    hasDocTags,
    doclingSectionCount: doclingStructure.sections.length,
  });

  // Extract legal sections via LangExtract (facts, issues, holdings, etc.) for chunk tagging
  let semanticSectionMap: LangExtractSection[] = [];
  let chunkSectionMap: LangExtractSection[] = doclingStructure.sections;
  let sectionMapSource: 'none' | 'docling' | 'langextract' | 'langextract+docling' | 'heuristic' =
    chunkSectionMap.length > 0 ? 'docling' : 'none';
  try {
    const result = await extractSectionsFromText(fullText.slice(0, 50_000), evidenceId, 'case');
    semanticSectionMap = result.sections;
    console.log(
      `[Upload] LangExtract: ${semanticSectionMap.length} sections extracted for ${fileName}`
    );
    if (chunkSectionMap.length === 0) {
      chunkSectionMap = semanticSectionMap;
      sectionMapSource = 'langextract';
    } else {
      sectionMapSource = 'langextract+docling';
    }
  } catch {
    if (chunkSectionMap.length > 0) {
      console.log(
        `[Upload] LangExtract unavailable, Docling structure fallback: ${chunkSectionMap.length} sections for ${fileName}`
      );
    } else {
      try {
        semanticSectionMap = detectSectionsHeuristic(
          fullText.slice(0, 50_000),
          evidenceId
        ).sections;
        chunkSectionMap = semanticSectionMap;
        sectionMapSource = 'heuristic';
        console.log(
          `[Upload] LangExtract unavailable, heuristic: ${chunkSectionMap.length} sections for ${fileName}`
        );
      } catch {
        /* proceed without sections */
      }
    }
  }
  const persistedSectionMap = semanticSectionMap.length > 0 ? semanticSectionMap : chunkSectionMap;

  await updateUploadProgress(jobId, {
    step: 'embedding',
    progress: 70,
    message: `Generating embeddings for ${legalChunks.length} chunk(s)...`,
  });

  let embeddedCount = 0;
  let pgVectorStored = 0;
  let vectorStoreFailures = 0;
  let qdrantQueuedCount = 0;

  // Track unique sections for graph node creation
  const sectionsSeen = new Map<string, { heading: string; path: string[]; chunkIds: string[] }>();

  // Batch-embed chunks for parallelism (EMBED_BATCH_SIZE chunks per Ollama /api/embed call)
  for (let batchStart = 0; batchStart < legalChunks.length; batchStart += EMBED_BATCH_SIZE) {
    const batch = legalChunks.slice(batchStart, batchStart + EMBED_BATCH_SIZE);
    const texts = batch.map((c) => c.text.slice(0, 8000));

    // Canonical evidence lane: every vector comes from the strict llama.cpp producer, bound to the live GGUF via
    // the EMB-PROV-01 receipt. No Ollama/cache/pseudo-vector path: an unbound runtime fails the chunk closed.
    // Store results for each chunk in this batch
    for (let i = 0; i < batch.length; i++) {
      const chunk = batch[i];
      let produced: Awaited<ReturnType<typeof produceEvidenceEmbedding>>;
      try {
        produced = await gated(embedGate, () => produceEvidenceEmbedding(texts[i]));
      } catch (err) {
        console.warn(`[Upload] Chunk ${chunk.chunkIndex} canonical embedding unavailable:`, err);
        vectorStoreFailures++;
        continue;
      }
      const embedding = produced.vector;

      embeddedCount++;
      const embeddingStatus = validateEvidenceEmbeddingV1(embedding);
      if (embeddingStatus !== 'valid') {
        console.warn(`[Upload] Chunk ${chunk.chunkIndex} embedding rejected: ${embeddingStatus}`);
        vectorStoreFailures++;
        continue;
      }

      const sectionType = findChunkSectionType(chunk.startOffset, chunk.endOffset, chunkSectionMap);
      let postgresStored = false;
      let postgresEmbedding: number[] | null = null;
      const embeddingProvenance: EvidenceEmbeddingProvenance = produced.provenance;

      try {
        postgresEmbedding = await storeChunkVector(evidenceId, chunk.chunkIndex, texts[i], embedding, produced.outputChecksum, {
          source_revision: sourceRevision,
          model: produced.model,
          embedding_provenance: embeddingProvenance,
          extractionMethod,
          fileName,
          sectionPath: chunk.sectionPath,
          heading: chunk.heading,
          citations: chunk.citations,
          startOffset: chunk.startOffset,
          endOffset: chunk.endOffset,
          tokenCount: chunk.tokenCount,
          sectionType,
        });
        pgVectorStored++;
        postgresStored = true;
      } catch (err) {
        console.warn(`[Upload] Chunk ${chunk.chunkIndex} pgvector store failed:`, err);
        vectorStoreFailures++;
      }

      if (!canProjectEvidenceEmbeddingToQdrantV1(embedding, postgresStored)) continue;
      if (!embeddingProvenance || !postgresEmbedding) continue;

      const chunkUUID = await evidenceQdrantPointId({
        evidenceId,
        sourceRevision,
        chunkIndex: chunk.chunkIndex,
        modelArtifactSha256: embeddingProvenance.modelArtifactSha256,
      });
      qdrantQueuedCount++;

      if (chunk.sectionPath.length > 0) {
        const sectionKey = chunk.sectionPath.join(' > ');
        const existing = sectionsSeen.get(sectionKey);
        if (existing) {
          existing.chunkIds.push(chunkUUID);
        } else {
          sectionsSeen.set(sectionKey, {
            heading: chunk.heading,
            path: chunk.sectionPath,
            chunkIds: [chunkUUID],
          });
        }
      }
    }

    const pct = 70 + Math.round((embeddedCount / legalChunks.length) * 15);
    await updateUploadProgress(jobId, {
      step: 'embedding',
      progress: pct,
      message: `Embedded ${embeddedCount}/${legalChunks.length} chunks`,
    });
  }

  markStage(
    diagnostics,
    'embedding',
    embeddedCount === legalChunks.length ? 'success' : 'warning',
    `Embedded ${embeddedCount} of ${legalChunks.length} chunk(s)`,
    {
      chunkCount: legalChunks.length,
      embeddedCount,
    }
  );
  const vectorStorageStatus =
    embeddedCount === 0 ? 'skipped' : vectorStoreFailures > 0 ? 'warning' : 'success';
  markStage(
    diagnostics,
    'vector_storage',
    vectorStorageStatus,
    vectorStoreFailures > 0
      ? `${vectorStoreFailures} chunk vector store operation(s) failed`
      : embeddedCount === 0
        ? 'No embeddings were available to store in PostgreSQL'
        : `Stored ${pgVectorStored} of ${embeddedCount} chunk vector(s) in PostgreSQL`,
    { embeddedCount, stored: pgVectorStored, failures: vectorStoreFailures }
  );
  await updateUploadProgress(jobId, {
    step: 'vector-storage',
    progress: 87,
    message: qdrantQueuedCount > 0
      ? `Canonical vectors stored; ${qdrantQueuedCount} projection event(s) queued`
      : 'Canonical vector storage finished; no projection events queued',
  });

  if (qdrantQueuedCount > 0) {
    markStage(
      diagnostics,
      'qdrant_index',
      'pending',
      'Committed evidence vectors and reference-only Qdrant projection events to PostgreSQL',
      { queuedCount: qdrantQueuedCount, indexedCount: 0 }
    );
  } else {
    markStage(diagnostics, 'qdrant_index', 'skipped', 'No canonical evidence vectors were queued for projection');
  }

  // Create graph nodes in yorha_evidence_nodes for each section
  if (sectionsSeen.size > 0 && caseId) {
    await updateUploadProgress(jobId, {
      step: 'graph',
      progress: 92,
      message: `Building graph (${sectionsSeen.size} sections)...`,
    });
    try {
      await createGraphNodes(evidenceId, caseId, fileName, sectionsSeen);
      console.log(`[Upload] Created ${sectionsSeen.size} graph nodes for ${fileName}`);
      markStage(diagnostics, 'graph', 'success', `Created ${sectionsSeen.size} graph node(s)`, {
        sectionCount: sectionsSeen.size,
      });
    } catch (err) {
      console.warn('[Upload] Graph node creation failed (vectors are safe):', err);
      markStage(
        diagnostics,
        'graph',
        'warning',
        'Graph node creation failed; vector data remains available',
        {
          sectionCount: sectionsSeen.size,
        }
      );
    }
  } else {
    markStage(
      diagnostics,
      'graph',
      'skipped',
      sectionsSeen.size === 0
        ? 'No section graph nodes detected'
        : 'Missing caseId for graph node creation',
      {
        sectionCount: sectionsSeen.size,
      }
    );
  }

  // Collect all unique citations for cross-referencing
  const allCitations = [...new Set(legalChunks.flatMap((c) => c.citations))];

  // Create pipeline job in analysis_jobs table (Drizzle ORM)
  markStage(diagnostics, 'pipeline_job', 'success', 'Using the upload progress job as the pipeline job');

  // 6. Entity extraction: LLM structured (primary) + regex (fallback) + dedup
  await updateUploadProgress(jobId, { step: 'entity-extraction', progress: 93, message: 'Extracting entities...' });
  let entityJobId: string | null = null;
  try {
    entityJobId = await createAnalysisJob({ evidenceId, caseId, jobType: 'entity_extraction' });
  } catch {
    /* non-fatal */
  }

  const [entities, forensicFlags] = await Promise.all([
    gated(entityGate, () => extractEntities(fullText.slice(0, 50_000))),
    gated(forensicsGate, () => Promise.resolve(detectForensicPatterns(fullText.slice(0, 50_000)))),
  ]);
  console.log(
    `[Upload] ${entities.length} entities, ${forensicFlags.length} forensic flags for ${fileName}`
  );
  markStage(diagnostics, 'entities', 'success', `Extracted ${entities.length} entities`, {
    entityCount: entities.length,
  });
  markStage(
    diagnostics,
    'forensics',
    'success',
    `Detected ${forensicFlags.length} forensic flag(s)`,
    { flagCount: forensicFlags.length }
  );

  if (entityJobId) {
    try {
      await completeAnalysisJob(entityJobId, {
        entityCount: entities.length,
        types: [...new Set(entities.map((e) => e.label))],
      });
    } catch {
      /* non-fatal */
    }
  }

  // Record forensics job
  try {
    const forensicsJobId = await createAnalysisJob({ evidenceId, caseId, jobType: 'forensics' });
    await completeAnalysisJob(forensicsJobId, {
      flagCount: forensicFlags.length,
      types: forensicFlags.map((f) => f.type),
    });
  } catch {
    /* non-fatal */
  }

  // 6a-ii. Persist entities to normalized table using batch storer (Drizzle multi-row INSERT)
  if (entities.length > 0) {
    try {
      const batchResult = await batchStoreEntities(entities, evidenceId, caseId);
      console.log(
        `[Upload] Batch stored ${batchResult.inserted} entities in ${batchResult.durationMs}ms for ${fileName}`
      );
      if (batchResult.failed > 0) {
        console.warn(`[Upload] ${batchResult.failed} entities failed to store`);
      }
    } catch (err) {
      console.warn('[Upload] Entity normalization failed (non-fatal, JSONB fallback intact):', err);
      markStage(
        diagnostics,
        'entities',
        'warning',
        'Entity normalization failed; JSON metadata fallback retained',
        { entityCount: entities.length }
      );
    }

    // 6a-iii. Embed entities and upsert to Qdrant for semantic entity search (non-fatal)
    batchEmbedAndStoreEntities(entities, evidenceId, caseId)
      .then((embedResult) => {
        console.log(
          `[Upload] Entity embeddings upserted: ${embedResult.inserted} points in ${embedResult.durationMs}ms for ${fileName}`
        );
      })
      .catch((err) => {
        console.warn('[Upload] Entity embedding to Qdrant failed (non-fatal):', err);
      });
  }

  if (forensicFlags.length > 0) {
    try {
      const flagRows = forensicFlags.map((f) => ({
        evidenceId,
        caseId: caseId ?? null,
        flagType: f.type.slice(0, 50),
        description: f.description.slice(0, 5000),
        severity: f.severity ?? 'medium',
        metadata: f.metadata ?? null,
      }));
      await db.execute(sql`
				INSERT INTO evidence_forensic_flags (evidence_id, case_id, flag_type, description, severity, metadata)
				SELECT * FROM jsonb_to_recordset(${JSON.stringify(flagRows)}::jsonb)
				AS t(evidence_id uuid, case_id uuid, flag_type varchar, description text, severity varchar, metadata jsonb)
			`);
      console.log(
        `[Upload] Persisted ${forensicFlags.length} forensic flags to evidence_forensic_flags for ${fileName}`
      );
    } catch (err) {
      console.warn(
        '[Upload] Forensic flag normalization failed (non-fatal, JSONB fallback intact):',
        err
      );
      markStage(
        diagnostics,
        'forensics',
        'warning',
        'Forensic flag normalization failed; JSON metadata fallback retained',
        { flagCount: forensicFlags.length }
      );
    }
  }

  // 6b. YOLO + VLM + LLM analysis pipeline (Redis-cached, LLM escalation, graph connections)
  const isImage = /\.(png|jpg|jpeg|tiff|tif|bmp|webp)$/i.test(fileName);
  let yoloDetections: {
    objects: { class: string; confidence: number }[];
    layout: Record<string, unknown>;
    modelType: string;
  } | null = null;
  let visionAnalysis: {
    summary?: string;
    keyFindings?: string[];
    suggestedTags?: string[];
    model?: string;
    cached?: boolean;
    resizeMeta?: {
      resized: boolean;
      originalWidth: number;
      originalHeight: number;
      vlmSize: number;
    };
  } | null = null;
  let analysisPipelineResult: Awaited<
    ReturnType<
      typeof import('$lib/server/analysis/evidence-analysis-pipeline.js').runEvidenceAnalysisPipeline
    >
  > | null = null;

  if (isImage) {
    const [pipelineResult, vlmResult, depthResult] = await Promise.allSettled([
      // Full analysis pipeline: YOLO (Redis-cached) → LLM escalation → graph connections → DB cache
      (async () => {
        const { runEvidenceAnalysisPipeline } = await import(
          '$lib/server/analysis/evidence-analysis-pipeline.js'
        );
        return runEvidenceAnalysisPipeline({
          evidenceId,
          caseId,
          fileName,
          buffer,
          existingText: fullText,
        });
      })(),
      // VLM vision analysis: direct server call (Triton → Ollama fallback), cached by SHA256
      (async () => {
        const { analyzeEvidenceImage } = await import(
          '$lib/server/analysis/vlm-evidence-analyzer.js'
        );
        return analyzeEvidenceImage({ buffer, fileName });
      })(),
      // DepthAnything v2 depth estimation from the image-synthesis container
      (async () => {
        if (!ENV.IMAGE_SYNTHESIS_URL) {
          return null;
        }
        const base64Image = buffer.toString('base64');
        const resp = await fetch(`${ENV.IMAGE_SYNTHESIS_URL}/depth`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image_base64: base64Image }),
          signal: AbortSignal.timeout(60_000),
        });
        if (!resp.ok) {
          throw new Error(`Depth estimation service returned status ${resp.status}`);
        }
        const data = await resp.json();
        if (!data.depth_base64) {
          throw new Error('Depth estimation response missing depth_base64');
        }

        // Store the generated depth map in SeaweedFS S3.
        const depthBuffer = Buffer.from(data.depth_base64, 'base64');
        const depthSha256 = crypto.createHash('sha256').update(depthBuffer).digest('hex');
        // Digest-keyed so a regenerated depth map is written to a new object, never over the old one.
        const depthKey = `evidence/${caseId ?? 'default'}/${evidenceId}-depth-${depthSha256}.png`;
        assertArtifactBucket(DERIVED_ARTIFACT_BUCKET);
        await putFileToSeaweed({
          bucket: DERIVED_ARTIFACT_BUCKET,
          objectKey: depthKey,
          bytes: depthBuffer,
          contentType: 'image/png',
          metadata: {
            'X-Evidence-Id': evidenceId,
            'X-Analysis-Type': 'depth_map',
            'X-Depth-Sha256': depthSha256,
          },
        });

        return {
          depthMapUrl: `seaweed://${DERIVED_ARTIFACT_BUCKET}/${depthKey}`,
          depthSha256,
          sourceRevision: formatEvidenceSourceRevisionV1(fileHash),
          modelId: typeof data.model_id === 'string' ? data.model_id : 'unknown',
          modelRevision: typeof data.model_revision === 'string' && data.model_revision.length > 0
            ? data.model_revision
            : 'UNVERIFIED',
          modelRevisionStatus: data.model_revision_status === 'VERIFIED' &&
            typeof data.model_revision === 'string' && /^[a-f0-9]{40}$/i.test(data.model_revision)
            ? ('VERIFIED' as const)
            : ('UNVERIFIED' as const),
          modelLicense: data.model_license === 'Apache-2.0' &&
            data.model_id === 'depth-anything/Depth-Anything-V2-Small-hf' &&
            data.model_revision_status === 'VERIFIED'
            ? 'Apache-2.0'
            : 'UNVERIFIED',
          depthType: data.depth_type === 'relative_monocular' ? 'relative_monocular' : 'UNVERIFIED',
          width: data.width,
          height: data.height,
          processingTimeMs: data.processing_time_ms,
        };
      })(),
    ]);

    // Extract pipeline results
    analysisPipelineResult = pipelineResult.status === 'fulfilled' ? pipelineResult.value : null;
    if (analysisPipelineResult?.yolo) {
      yoloDetections = {
        objects: analysisPipelineResult.yolo.objects ?? [],
        layout: analysisPipelineResult.yolo.layout,
        modelType: analysisPipelineResult.yolo.modelType,
      };
    }
    visionAnalysis = vlmResult.status === 'fulfilled' ? vlmResult.value : null;
    depthAnalysis = depthResult.status === 'fulfilled' ? depthResult.value : null;

    if (pipelineResult.status === 'rejected')
      console.warn('[Upload] Analysis pipeline skipped:', pipelineResult.reason);
    if (vlmResult.status === 'rejected')
      console.warn('[Upload] VLM analysis skipped:', vlmResult.reason);
    if (depthResult.status === 'rejected')
      console.warn('[Upload] Depth estimation skipped/failed:', depthResult.reason);

    const pipelineOk = pipelineResult.status === 'fulfilled';
    const vlmOk = vlmResult.status === 'fulfilled' && vlmResult.value?.model !== 'none';
    if (!pipelineOk || !vlmOk) {
      markStage(
        diagnostics,
        'vision',
        'warning',
        'One or more image analysis passes were skipped',
        {
          pipelineStatus: pipelineResult.status,
          vlmStatus: vlmResult.status,
          vlmModel: vlmResult.status === 'fulfilled' ? vlmResult.value?.model : undefined,
        }
      );
    } else {
      markStage(diagnostics, 'vision', 'success', 'Completed image analysis pipeline', {
        yoloObjects: yoloDetections?.objects?.length ?? 0,
        yoloCacheHit: analysisPipelineResult?.yoloCacheHit ?? false,
        llmEscalated: analysisPipelineResult?.llmEscalated ?? false,
        graphConnections: analysisPipelineResult?.graphConnectionsCreated ?? 0,
        cachedToDb: analysisPipelineResult?.cachedToDb ?? false,
        vlmFindings: visionAnalysis?.keyFindings?.length ?? 0,
        vlmModel: visionAnalysis?.model ?? 'unknown',
        vlmCached: visionAnalysis?.cached ?? false,
      });
    }

    if (depthAnalysis) {
      markStage(
        diagnostics,
        'scene_reconstruction',
        'success',
        'Completed monocular depth estimation and stored depth map',
        {
          depthMapUrl: depthAnalysis.depthMapUrl,
          width: depthAnalysis.width,
          height: depthAnalysis.height,
          processingTimeMs: depthAnalysis.processingTimeMs,
        }
      );
    } else {
      markStage(
        diagnostics,
        'scene_reconstruction',
        'warning',
        'Monocular depth estimation failed or was skipped',
        {
          reason: depthResult.status === 'rejected' ? String(depthResult.reason) : 'No data returned',
        }
      );
    }
  } else {
    markStage(diagnostics, 'vision', 'skipped', 'File type is not image evidence');
    markStage(diagnostics, 'scene_reconstruction', 'skipped', 'File type is not image evidence');
  }

  // 6c. LangExtract + NLP classification in parallel (both independent, non-fatal)
  let evidenceProfile: Record<string, any> | null = null;
  let nlpClassification: {
    documentType: string;
    practiceArea: string;
    confidence: number;
    keyPhrases: string[];
  } | null = null;

  if (fullText.trim().length > 100) {
    const [langResult, nlpResult] = await Promise.allSettled([
      (async () => {
        const { extractEvidenceProfile } = await import(
          '$lib/server/services/langextract-service.js'
        );
        const profile = await extractEvidenceProfile(fullText, evidenceType);
        if (profile)
          console.log(
            `[Upload] LangExtract profile: ${profile.suggested_tags?.length ?? 0} tags, type=${profile.evidence_type_classification}`
          );
        return profile;
      })(),
      (async () => {
        const result = await classifyDocument(fullText.slice(0, 3000));
        console.log(
          `[Upload] NLP classification: ${result.documentType} (${result.practiceArea}, ${(result.confidence * 100).toFixed(0)}%) for ${fileName}`
        );
        return {
          documentType: result.documentType,
          practiceArea: result.practiceArea,
          confidence: result.confidence,
          keyPhrases: result.keyPhrases,
        };
      })(),
    ]);

    evidenceProfile = langResult.status === 'fulfilled' ? langResult.value : null;
    nlpClassification = nlpResult.status === 'fulfilled' ? nlpResult.value : null;
    if (langResult.status === 'rejected')
      console.warn('[Upload] LangExtract profile skipped:', langResult.reason);
    if (nlpResult.status === 'rejected')
      console.warn('[Upload] NLP classification skipped:', nlpResult.reason);
    markStage(
      diagnostics,
      'classification',
      langResult.status === 'rejected' || nlpResult.status === 'rejected' ? 'warning' : 'success',
      langResult.status === 'rejected' || nlpResult.status === 'rejected'
        ? 'LangExtract or NLP classification partially skipped'
        : 'Completed LangExtract and NLP classification',
      {
        hasEvidenceProfile: Boolean(evidenceProfile),
        hasNlpClassification: Boolean(nlpClassification),
      }
    );
  } else {
    markStage(
      diagnostics,
      'classification',
      'skipped',
      'Text too short for LangExtract and NLP classification',
      {
        textLength: fullText.trim().length,
      }
    );
  }

  // 6d. Post-analysis evidence type refinement
  const refinedType = inferLegalClassification(evidenceType, fullText, entities, forensicFlags);
  // Also consider LangExtract classification if available
  const finalType =
    evidenceProfile?.evidence_type_classification &&
    evidenceProfile.evidence_type_classification !== evidenceType
      ? evidenceProfile.evidence_type_classification
      : refinedType;
  if (finalType !== evidenceType) {
    try {
      await db.execute(
        sql`UPDATE evidence SET evidence_type = ${finalType} WHERE id = ${evidenceId}`
      );
      console.log(`[Upload] Refined evidence_type: ${evidenceType} → ${finalType} for ${fileName}`);
    } catch (err) {
      console.warn('[Upload] Evidence type refinement failed (non-fatal):', err);
      markStage(
        diagnostics,
        'classification',
        'warning',
        'Evidence type refinement update failed',
        {
          requestedType: evidenceType,
          finalType,
        }
      );
    }
  }

  // 7. Summarization via Ollama (non-fatal — skipped if Ollama unavailable)
  let summary = '';
  await updateUploadProgress(jobId, { step: 'summarizing', progress: 95, message: 'Generating summary with Ornith...' });
  let summaryJobId: string | null = null;
  try {
    summaryJobId = await createAnalysisJob({ evidenceId, caseId, jobType: 'summarization' });
  } catch {
    /* non-fatal */
  }

  try {
    summary = await gated(summarizeGate, () => summarizeDocument(fullText));
    if (summaryJobId) {
      await completeAnalysisJob(summaryJobId, { summaryLength: summary.length });
    }
    markStage(diagnostics, 'summary', 'success', `Generated summary (${summary.length} chars)`, {
      summaryLength: summary.length,
    });
  } catch (err) {
    console.warn('[Upload] Summarization skipped:', err);
    if (summaryJobId) {
      await failAnalysisJob(summaryJobId, String(err)).catch(() => {});
    }
    markStage(diagnostics, 'summary', 'warning', 'Summarization skipped');
  }

  // 7b. Generated summaries are not admitted to the canonical evidence-vector lane.
  if (summary && summary.length > 50) {
    markStage(
      diagnostics,
      'summary_embedding',
      'skipped',
      'Generated summary has no canonical PostgreSQL provenance and durable projection contract',
      { summaryLength: summary.length }
    );
  } else {
    markStage(
      diagnostics,
      'summary_embedding',
      'skipped',
      'Summary unavailable or too short for embedding',
      {
        summaryLength: summary.length,
      }
    );
  }

  // 7c. Auto-tag and mirror to pgvector + Qdrant + CouchDB (non-fatal)
  if (fullText.trim().length > 100) {
    try {
      const { autoTagDocument } = await import('$lib/server/ace/auto-tagger.js');
      const tagResult = await autoTagDocument({
        documentId: evidenceId,
        text: fullText.slice(0, 15_000),
        maxTags: 20,
      });
      console.log(
        `[Upload] Auto-tagged ${fileName}: ${tagResult.tags.length} tags, ${tagResult.mirrored} mirrored`
      );
      markStage(
        diagnostics,
        'auto_tagging',
        'success',
        `Generated ${tagResult.tags.length} auto-tag(s)`,
        {
          tagCount: tagResult.tags.length,
          mirrored: tagResult.mirrored,
        }
      );
    } catch (err) {
      console.warn('[Upload] Auto-tagging failed (non-fatal):', err);
      markStage(diagnostics, 'auto_tagging', 'warning', 'Auto-tagging failed');
    }
  } else {
    markStage(diagnostics, 'auto_tagging', 'skipped', 'Text too short for auto-tagging', {
      textLength: fullText.trim().length,
    });
  }

  // 7b. Enrich Qdrant evidence points with VLM/YOLO/tag metadata (post-analysis update)
  const allSuggestedTags = [
    ...(evidenceProfile?.suggested_tags ?? []),
    ...(visionAnalysis?.suggestedTags ?? []),
    ...(yoloDetections?.objects?.map((o: { class: string }) => `detected:${o.class}`) ?? []),
    ...(analysisPipelineResult?.tags ?? []),
    ...doclingVlmSections.map((s) => `section:${s.toLowerCase()}`),
  ].filter(Boolean);

  if (allSuggestedTags.length > 0 || visionAnalysis?.keyFindings?.length) {
    try {
      await qdrant.client.setPayload('evidence', {
        payload: {
          ...(allSuggestedTags.length > 0 && { suggested_tags: allSuggestedTags }),
          ...(visionAnalysis?.keyFindings?.length && {
            vlm_key_findings: visionAnalysis.keyFindings,
          }),
          ...(visionAnalysis?.model && { vlm_model: visionAnalysis.model }),
          ...(yoloDetections?.objects?.length && {
            yolo_objects: yoloDetections.objects.map((o: { class: string }) => o.class),
          }),
        },
        filter: {
          must: [{ key: 'evidence_id', match: { value: evidenceId } }],
        },
      });
      console.log(
        `[Upload] Enriched Qdrant points with ${allSuggestedTags.length} tags + VLM metadata for ${evidenceId}`
      );
    } catch (err) {
      console.warn('[Upload] Qdrant payload enrichment failed (non-fatal):', err);
    }
  }

  // 8. Persist analysis results to evidence.metadata
  try {
    diagnostics.completedAt = new Date().toISOString();
    markStage(
      diagnostics,
      'metadata_persist',
      'success',
      'Persisting analysis metadata and processing diagnostics'
    );

    // Build protobuf metadata for compact binary serialization
    const protoMetadata: EvidenceMetadataProto = {
      evidenceId,
      schemaVersion: 1,
      timestamp: Date.now(),
      extraction: {
        method: extractionMethod,
        textLength: fullText.length,
        language: extractionMethod.match(/whisper-\w+-(\w+)/)?.[1] ?? undefined,
        ocrFallbackUsed: extractionMethod.includes('vlm-ocr-fallback'),
        resize: visionAnalysis?.resizeMeta,
      },
      entities: entities.slice(0, 200).map((e) => ({
        type: e.label,
        value: e.text,
        confidence: e.score ?? 0,
        startOffset: e.start ?? 0,
        endOffset: e.end ?? 0,
        source: e.source ?? 'unknown',
      })),
      vlm: visionAnalysis
        ? {
            summary: visionAnalysis.summary ?? '',
            keyFindings: visionAnalysis.keyFindings ?? [],
            suggestedTags: visionAnalysis.suggestedTags ?? [],
            model: visionAnalysis.model ?? 'unknown',
            cached: visionAnalysis.cached ?? false,
          }
        : undefined,
      forensics:
        forensicFlags.length > 0
          ? {
              flags: forensicFlags.map((f) => ({
                type: f.type,
                description: f.description,
                severity: f.severity,
                metadata: f.metadata as Record<string, string> | undefined,
              })),
              riskScore:
                forensicFlags.filter((f) => f.severity === 'high').length > 0
                  ? 0.8
                  : forensicFlags.filter((f) => f.severity === 'medium').length > 0
                    ? 0.5
                    : 0.2,
            }
          : undefined,
      sections: chunkSectionMap.slice(0, 100).map((s) => ({
        sectionType: s.section_type,
        confidence: s.confidence ?? 0,
        startOffset: s.start_offset,
        endOffset: s.end_offset,
      })),
      yolo: yoloDetections
        ? {
            objects:
              yoloDetections.objects
                ?.slice(0, 50)
                .map((o: { class: string; confidence: number }) => ({
                  className: o.class,
                  confidence: o.confidence,
                  bbox: undefined, // bbox not currently available
                })) ?? [],
            layout: yoloDetections.layout ? { detectedLayoutElements: [] } : undefined,
            modelType: yoloDetections.modelType ?? undefined,
          }
        : undefined,
      nlp: nlpClassification
        ? {
            documentType: nlpClassification.documentType ?? undefined,
            practiceArea: nlpClassification.practiceArea ?? undefined,
            confidence: nlpClassification.confidence ?? 0,
            keyPhrases: nlpClassification.keyPhrases?.slice(0, 20) ?? [],
          }
        : undefined,
      suggestedTags: [
        ...(evidenceProfile?.suggested_tags ?? []),
        ...(visionAnalysis?.suggestedTags ?? []),
        ...(yoloDetections?.objects?.map((o: { class: string }) => `detected:${o.class}`) ?? []),
      ].slice(0, 50),
      pipelineStats: analysisPipelineResult
        ? {
            llmEscalated: analysisPipelineResult.llmEscalated ?? false,
            llmSynthesis: analysisPipelineResult.llmSynthesis
              ? JSON.stringify(analysisPipelineResult.llmSynthesis)
              : undefined,
            graphConnectionsCreated: analysisPipelineResult.graphConnectionsCreated ?? 0,
            yoloCacheHit: analysisPipelineResult.yoloCacheHit ?? false,
            cachedToDb: analysisPipelineResult.cachedToDb ?? false,
            processingTimeMs: analysisPipelineResult.processingTimeMs ?? 0,
          }
        : undefined,
    };

    // Serialize to base64 for JSONB storage (60-70% size reduction vs JSON)
    let protoBytes: string | null = null;
    try {
      protoBytes = serializeEvidenceMetadataBase64(protoMetadata);
      console.log(
        `[Upload] Protobuf serialized: ${protoBytes.length} chars (vs JSON ~${JSON.stringify(protoMetadata).length} chars)`
      );
    } catch (protoErr) {
      console.warn('[Upload] Protobuf serialization failed (non-fatal):', protoErr);
    }

    await persistProcessingDiagnostics(evidenceId, diagnostics, {
      // Protobuf bytes (when serialization succeeded)
      ...(protoBytes && { proto_bytes: protoBytes, proto_version: 1 }),
      // Existing JSONB fields for backward compatibility
      entities: entities.slice(0, 200),
      forensicFlags,
      summary: summary.slice(0, 5000),
      entityCount: entities.length,
      extractionMethod,
      refinedEvidenceType: finalType,
      doclingBlocks: doclingBlocks?.slice(0, 50) ?? null,
      doclingEnriched: Boolean(doclingBlocks),
      doclingStructure:
        doclingBlocks && doclingBlocks.length > 0
          ? {
              headings: doclingStructure.headings,
              blockTypes: doclingStructure.blockTypes,
            }
          : null,
      doclingSections:
        doclingStructure.sections.length > 0
          ? doclingStructure.sections.map((s) => ({
              type: s.section_type,
              subtype: s.section_subtype ?? null,
              confidence: s.confidence ?? null,
            }))
          : null,
      doclingQualityScore,
      doclingVlmSections: doclingVlmSections.length > 0 ? doclingVlmSections : null,
      visionAnalysis: visionAnalysis ?? null,
      yoloDetections: yoloDetections ?? null,
      depthAnalysis: depthAnalysis ?? null,
      nlpClassification: nlpClassification ?? null,
      evidenceProfile: evidenceProfile ?? null,
      admissibilityIndicators: evidenceProfile?.admissibility_indicators ?? null,
      sectionMapSource,
      langextractSections:
        semanticSectionMap.length > 0
          ? semanticSectionMap.map((s) => ({ type: s.section_type, confidence: s.confidence }))
          : null,
      sectionTypeDistribution:
        chunkSectionMap.length > 0
          ? Object.fromEntries(
              [...new Set(chunkSectionMap.map((s) => s.section_type))].map((t) => [
                t,
                chunkSectionMap.filter((s) => s.section_type === t).length,
              ])
            )
          : null,
      suggestedTags: [
        ...(evidenceProfile?.suggested_tags ?? []),
        ...(visionAnalysis?.suggestedTags ?? []),
        ...(yoloDetections?.objects?.map((o) => `detected:${o.class}`) ?? []),
        ...(analysisPipelineResult?.tags ?? []),
        ...doclingVlmSections.map((s) => `section:${s.toLowerCase()}`),
      ].filter(Boolean),
      analysisTimestamp: diagnostics.completedAt,
      // Audio transcription metadata (when evidence was audio)
      ...(extractionMethod.startsWith('whisper-') || extractionMethod === 'docling-asr'
        ? {
            transcription: {
              method: extractionMethod,
              textLength: fullText.length,
              language: extractionMethod.match(/whisper-\w+-(\w+)/)?.[1] ?? null,
              timestamp: new Date().toISOString(),
            },
          }
        : {}),
    });
  } catch (err) {
    console.warn('[Upload] Analysis persistence failed (vectors are safe):', err);
    markStage(
      diagnostics,
      'metadata_persist',
      'warning',
      'Analysis metadata persistence failed; vectors remain available'
    );
  }

  // 9. GPU background analysis — fire-and-forget (similarity, clustering, case embedding)
  if (caseId && embeddedCount > 0) {
    triggerEvidenceGpuAnalysis(evidenceId, caseId);
    markStage(diagnostics, 'gpu_analysis', 'success', 'Triggered background GPU analysis');
  } else {
    markStage(
      diagnostics,
      'gpu_analysis',
      'skipped',
      caseId
        ? 'No embedded chunks for background GPU analysis'
        : 'Missing caseId for background GPU analysis',
      {
        embeddedCount,
      }
    );
  }

  const highSeverity = forensicFlags.filter((f) => f.severity === 'high');

  // Record the real embedding state. A failed or partial embedding must not read as complete.
  const embeddingState =
    legalChunks.length === 0
      ? 'no_text'
      : vectorStoreFailures === 0 && embeddedCount === legalChunks.length
        ? 'complete'
        : 'embedding_failed';
  if (embeddingState === 'embedding_failed') {
    console.warn(
      `[Upload] Evidence ${evidenceId}: ${embeddedCount}/${legalChunks.length} chunks embedded, ${vectorStoreFailures} failure(s)`
    );
  }
  try {
    await db.execute(sql`
      UPDATE evidence
      SET ai_analysis = COALESCE(ai_analysis, '{}'::jsonb) || ${JSON.stringify({
        extractionStatus: embeddingState,
        totalChunks: legalChunks.length,
        embeddingFailures: vectorStoreFailures,
        chunkCount: embeddedCount,
        entityCount: entities.length,
        forensicFlagCount: forensicFlags.length,
        sectionCount: sectionsSeen.size,
        citationCount: allCitations.length,
      })}::jsonb
      WHERE id = ${evidenceId}
    `);
  } catch (err) {
    console.warn('[Upload] Failed to mark evidence complete:', err);
  }

  const indexingReceipt = buildEvidenceIndexingReceiptV1({
    totalChunks: legalChunks.length,
    embeddedCount,
    pgVectorStored,
    pgVectorFailures: vectorStoreFailures,
    qdrantPointCount: 0,
    qdrantQueuedCount,
    qdrantStatus: qdrantQueuedCount > 0 ? 'queued' : 'skipped',
  });

  await updateUploadProgress(jobId, {
    step: 'complete',
    progress: 100,
    message: `${indexingReceipt.message}; ${entities.length} entities, ${forensicFlags.length} flags${highSeverity.length ? ` (${highSeverity.length} HIGH)` : ''}, ${sectionsSeen.size} sections, ${allCitations.length} citations (${extractionMethod})`,
  });
}

/**
 * Create yorha_evidence_nodes for each section and connect them with edges.
 */
async function createGraphNodes(
	evidenceId: string,
	caseId: string,
	fileName: string,
	sections: Map<string, { heading: string; path: string[]; chunkIds: string[] }>
): Promise<void> {
  const DEV_USER = '00000000-0000-0000-0000-000000000001';
  const nodeIds: Map<string, string> = new Map();

  // Ensure yorha_cases record exists (FK constraint: yorha_evidence_nodes.case_id → yorha_cases.id)
  await db.execute(sql`
		INSERT INTO yorha_cases (id, case_number, title, description, status, priority, created_by)
		SELECT id, COALESCE(case_number, 'AUTO-' || LEFT(id::text, 8)), title,
			COALESCE(description, ''), COALESCE(status, 'open'), COALESCE(priority, 'medium'), ${DEV_USER}
		FROM cases WHERE id = ${caseId}
		ON CONFLICT (id) DO NOTHING
	`);

  // Build all node rows in memory, then batch INSERT
  const nodeRows: Array<{ id: string; heading: string; path: string[]; chunkCount: number }> = [];
  for (const [sectionKey, section] of sections) {
    const nodeId = crypto.randomUUID();
    nodeIds.set(sectionKey, nodeId);
    nodeRows.push({
      id: nodeId,
      heading: section.heading,
      path: section.path,
      chunkCount: section.chunkIds.length,
    });
  }

  // Batch INSERT nodes — parameterized (no sql.raw interpolation)
  if (nodeRows.length > 0) {
    const valueFragments = nodeRows.map(
      (n) =>
        sql`(${n.id}, ${caseId}, ${n.heading.slice(0, 500)}, ${`Section from ${fileName}: ${n.path.join(' > ')}`}, 'document-section', ${fileName}, ${`evidence/${evidenceId}/section/${n.path.join('/')}`}, ${JSON.stringify(n.path)}::jsonb, ${JSON.stringify({ chunkCount: n.chunkCount, sectionPath: n.path })}::jsonb, 'active', ${DEV_USER})`
    );
    await db.execute(sql`
			INSERT INTO yorha_evidence_nodes
				(id, case_id, title, description, evidence_type, source, file_path, ai_tags, key_entities, status, created_by)
			VALUES ${sql.join(valueFragments, sql`, `)}
		`);
  }

  // Batch INSERT edges — parameterized
  const edgeFragments: ReturnType<typeof sql>[] = [];
  for (const [key, section] of sections) {
    if (section.path.length > 1) {
      const parentPath = section.path.slice(0, -1).join(' > ');
      const parentId = nodeIds.get(parentPath);
      const childId = nodeIds.get(key);
      if (parentId && childId) {
        edgeFragments.push(
          sql`(${caseId}, ${parentId}, ${childId}, 'HAS_SECTION', 100, ${`${section.path.slice(0, -1).join(' > ')} contains ${section.heading}`}, ${DEV_USER})`
        );
      }
    }
  }
  if (edgeFragments.length > 0) {
    await db.execute(sql`
			INSERT INTO yorha_evidence_connections
				(case_id, source_node_id, target_node_id, connection_type, strength, description, created_by)
			VALUES ${sql.join(edgeFragments, sql`, `)}
		`);
  }
}

/**
 * Store a revision-bound EmbeddingGemma chunk in the canonical 768-D lane.
 */
async function storeChunkVector(
	evidenceId: string,
	chunkIndex: number,
	content: string,
	embedding: number[],
	outputChecksum: string,
	metadata: Record<string, unknown>
): Promise<number[]> {
	const sourceRevision = metadata.source_revision;
	const model = metadata.model;
  const provenance = metadata.embedding_provenance as EvidenceEmbeddingProvenance | null | undefined;
	if (typeof sourceRevision !== 'string' || sourceRevision.length === 0) {
		throw new Error('Evidence vector requires a source revision');
	}
	if (typeof model !== 'string' || model.length === 0) {
		throw new Error('Evidence vector requires a model identifier');
	}
  if (typeof sourceRevision !== 'string' || typeof model !== 'string' || !provenance) {
    throw new Error('Evidence vector identity or provenance is missing');
  }
  const evidenceVectorDatabase: EvidenceVectorDatabaseV1 = db;
  return persistEvidenceVectorForProjectionV1(
		evidenceVectorDatabase,
    {
      evidenceId,
      sourceRevision,
      chunkIndex,
      content,
      embedding,
      model,
      outputChecksum,
      provenance,
      metadata: { ...metadata, embedding_provenance: provenance },
    },
  );
}
