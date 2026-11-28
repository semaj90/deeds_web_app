import { json } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import type { RequestHandler } from './$types.js';
import { z } from 'zod';
import { requireUser } from '$lib/server/auth-utils.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';

export const GET: RequestHandler = ({ url }) => {
  const apiUrl = new URL(url);
  apiUrl.pathname = '/api/evidence';
  return Response.redirect(apiUrl, 307);
};

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
/** Types a browser can execute when served from the app's own origin. */
const ACTIVE_CONTENT_TYPE = /(html|xml|svg|javascript|ecmascript)/i;
const ACTIVE_CONTENT_EXTENSION = /\.(html?|xhtml|svgz?|xml|xslt?|m?js|cjs|shtml)$/i;

/** z.uuid() is the strict RFC 9562 form (version and variant nibbles checked). */
const evidenceUploadSchema = z
  .object({
    caseId: z.uuid(),
    file: z
      .instanceof(File)
      .refine((file) => file.size > 0, 'File is empty')
      .refine((file) => file.size <= MAX_UPLOAD_BYTES, 'File is too large')
      .refine((file) => file.name.length > 0 && file.name.length <= 255, 'Invalid file name')
      .refine((file) => !ACTIVE_CONTENT_TYPE.test(file.type) && !ACTIVE_CONTENT_EXTENSION.test(file.name), 'File type is not allowed'),
  })
  .strict();

/** Object keys never take path separators or control characters from the caller. */
const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/\.{2,}/g, '.').slice(-120) || 'file';

/**
 * This route is outside /api, so the shared API access gate does not cover it:
 * it authorizes the caller and the case itself.
 */
export const POST: RequestHandler = async (event) => {
  const user = requireUser(event);

  let fields: Record<string, unknown>;
  try {
    const form = await event.request.formData();
    const names = [...form.keys()];
    if (new Set(names).size !== names.length) return json({ success: false, error: 'Duplicate form field' }, { status: 400 });
    fields = Object.fromEntries(form);
  } catch {
    return json({ success: false, error: 'Expected multipart form data' }, { status: 400 });
  }
  const parsed = evidenceUploadSchema.safeParse(fields);
  if (!parsed.success) {
    const issue = parsed.error?.issues[0];
    return json({ success: false, error: `${issue?.path.join('.') || 'form'}: ${issue?.message ?? 'invalid'}` }, { status: 400 });
  }
  const { caseId, file } = parsed.data!;

  try {
    if (!(await getAuthorizedCase(caseId, Number(user.id)))) {
      return json({ success: false, error: 'Case not found' }, { status: 404 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const id = randomUUID();
    const objectName = `evidence/${caseId}/${id}_${safeName(file.name)}`;
    const { getSeaweedClient } = await import('$lib/server/seaweed-client.js');
    const seaweed = getSeaweedClient();
    const BUCKET = 'evidence';
    const exists = await seaweed.bucketExists(BUCKET).catch(() => false);
    if (!exists) await seaweed.makeBucket(BUCKET, 'us-east-1');
    // A storage failure must fail the request: this used to answer success without saving the file.
    await seaweed.putObject(BUCKET, objectName, buffer, buffer.length, {
      'x-amz-meta-case-id': caseId,
      'x-amz-meta-uploaded-by': String(user.id),
      'Content-Type': file.type || 'application/octet-stream',
    });

    return json({ success: true, id, objectName });
  } catch (err: unknown) {
    console.error('Evidence upload error', err instanceof Error ? err.message : err);
    return json({ success: false, error: 'Upload failed' }, { status: 502 });
  }
};
