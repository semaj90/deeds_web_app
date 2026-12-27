import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { admitLocalVideoVaultStreamV1 } from '$lib/server/features/evidence/video/video-ingest-service.js';
import { Readable } from 'node:stream';
import {
  checkVideoUploadSizeV1,
  isVideoUploadContentLengthAllowedV1,
  MAX_VIDEO_UPLOAD_BODY_BYTES_V1,
  MAX_VIDEO_UPLOAD_BYTES_V1
} from '$lib/server/features/evidence/video/video-upload-policy-v1.js';
import { EvidenceCaseNotFoundError } from '$lib/server/evidence-case-admission-v1.js';

const videoIngestSchema = z
  .object({
    caseId: z.string().uuid(),
    title: z.string().max(256).optional(),
    description: z.string().max(10_000).optional(),
    sourceUrl: z.string().url().optional(),
    operatorApproved: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
    file: z.custom<File>((value) => value instanceof File, 'Must be a file').optional(),
    mode: z.enum(['async', 'sync']).default('async'),
  })
  .refine((value) => Boolean(value.file || value.sourceUrl), {
    message: 'Provide either a video file or a source URL',
  })
  .refine((value) => !value.sourceUrl || value.operatorApproved, {
    message: 'Operator approval is required for URL ingestion',
  });

export const POST: RequestHandler = async ({ request, locals }) => {
  const localUser = (locals as typeof locals & { user?: { id: string | number } }).user;
  if (!localUser && !process.env.DEV_BYPASS_AUTH) {
    return json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ownerId = Number(localUser?.id);
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0) {
    return json({ error: 'Authenticated user has no valid evidence-owner identity' }, { status: 403 });
  }

  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() === 'application/octet-stream') {
    const caseId = request.headers.get('x-atlas-case-id') ?? '';
    let fileName = request.headers.get('x-atlas-file-name') ?? 'video.bin';
    try { fileName = decodeURIComponent(fileName); } catch {
      return json({ ok: false, error: 'Invalid encoded file name' }, { status: 400 });
    }
    let title = request.headers.get('x-atlas-title') ?? undefined;
    let description = request.headers.get('x-atlas-description') ?? undefined;
    try {
      if (title) title = decodeURIComponent(title);
      if (description) description = decodeURIComponent(description);
    } catch {
      return json({ ok: false, error: 'Invalid encoded video metadata' }, { status: 400 });
    }
    const parsed = z.object({
      caseId: z.string().uuid(),
      fileName: z.string().min(1).max(512),
      title: z.string().max(256).optional(),
      description: z.string().max(10_000).optional(),
    }).safeParse({ caseId, fileName, title, description });
    if (!parsed.success || !request.body) {
      return json({ ok: false, error: parsed.success ? 'Upload body is required' : parsed.error.issues[0]?.message }, { status: 400 });
    }
    const rawLength = request.headers.get('content-length');
    const contentLength = rawLength === null ? undefined : Number(rawLength);
    if (contentLength !== undefined && (!Number.isSafeInteger(contentLength) || contentLength <= 0)) {
      return json({ ok: false, error: 'Invalid Content-Length', code: 'VIDEO_UPLOAD_INVALID_SIZE' }, { status: 400 });
    }
    try {
      const result = await admitLocalVideoVaultStreamV1({
        ...parsed.data,
        contentType: (request.headers.get('x-atlas-file-content-type') ?? 'application/octet-stream').slice(0, 255),
        contentLength,
        stream: Readable.fromWeb(request.body as import('node:stream/web').ReadableStream),
      }, ownerId);
      return json({ ...result, statusUrl: `/api/evidence/realtime?jobId=${encodeURIComponent(result.jobId)}` }, { status: 202 });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Video vault upload failed';
      const status = message === 'VIDEO_VAULT_CAPACITY_PREFLIGHT_FAILED' ? 507
        : message.includes('STREAM_LIMIT') || message === 'VIDEO_VAULT_CONTENT_LENGTH_INVALID' ? 413
          : message === 'VIDEO_VAULT_ROOT_MUST_BE_ON_D_DRIVE' || message === 'ATLAS_VIDEO_VAULT_ROOT_REQUIRED' ? 503
            : 500;
      return json({ ok: false, error: message, code: message }, { status });
    }
  }

  if (!isVideoUploadContentLengthAllowedV1(request.headers.get('content-length'))) {
    return json(
      {
        error: 'Video upload request exceeds the allowed size',
        code: 'VIDEO_UPLOAD_BODY_TOO_LARGE',
        maxBytes: MAX_VIDEO_UPLOAD_BODY_BYTES_V1
      },
      { status: 413 }
    );
  }

  const formData = await request.formData();
  const parsed = videoIngestSchema.safeParse({
    caseId: formData.get('caseId') ?? undefined,
    title: formData.get('title') ?? undefined,
    description: formData.get('description') ?? undefined,
    sourceUrl: formData.get('sourceUrl') ?? undefined,
    operatorApproved: formData.get('operatorApproved') ?? undefined,
    file: formData.get('file') ?? undefined,
    mode: formData.get('mode') ?? undefined,
  });

  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  }

  if (parsed.data.file) {
    const sizeDecision = checkVideoUploadSizeV1(parsed.data.file.size);
    if ('reason' in sizeDecision) {
      return json(
        {
          error: sizeDecision.reason === 'too_large'
            ? `Video file exceeds the ${MAX_VIDEO_UPLOAD_BYTES_V1 / 1024 / 1024} MiB upload limit`
            : 'Video file has an invalid size',
          code: sizeDecision.reason === 'too_large' ? 'VIDEO_UPLOAD_TOO_LARGE' : 'VIDEO_UPLOAD_INVALID_SIZE',
          maxBytes: MAX_VIDEO_UPLOAD_BYTES_V1
        },
        { status: sizeDecision.reason === 'too_large' ? 413 : 400 }
      );
    }
  }

  try {
    if (parsed.data.mode === 'sync') {
      // Synchronous ingest wrote to retired tables (evidence_items); it is retired, not silently rerouted.
      return json({
        ok: false,
        code: 'SYNC_VIDEO_INGEST_RETIRED',
        error: 'Synchronous video ingest is retired. Use mode=async, which returns a queued durable job.',
      }, { status: 501 });
    }

    if (!parsed.data.file) {
      return json({
        ok: false,
        code: 'VIDEO_URL_INGEST_REQUIRES_LOCAL_SOURCE',
        error: 'URL-based video ingestion is unavailable on this route. Upload a local file so its original remains in the D: vault.',
      }, { status: 501 });
    }
    const result = await admitLocalVideoVaultStreamV1({
      caseId: parsed.data.caseId,
      fileName: parsed.data.file.name,
      title: parsed.data.title,
      description: parsed.data.description,
      contentType: parsed.data.file.type || 'application/octet-stream',
      contentLength: parsed.data.file.size,
      stream: Readable.fromWeb(parsed.data.file.stream() as import('node:stream/web').ReadableStream),
    }, ownerId);
    return json({ ...result, statusUrl: `/api/evidence/realtime?jobId=${encodeURIComponent(result.jobId)}` }, { status: 202 });
  } catch (error) {
    if (error instanceof EvidenceCaseNotFoundError) {
      return json({ ok: false, error: 'Case not found' }, { status: 404 });
    }
    console.error('[VideoIngestAPI] Ingest failed:', error);
    return json(
      {
        ok: false,
        error: error instanceof Error ? error.message : 'Video ingestion failed',
      },
      { status: 500 }
    );
  }
};
