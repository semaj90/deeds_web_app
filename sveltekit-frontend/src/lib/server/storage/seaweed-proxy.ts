import { error, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { getSeaweedFile } from '$lib/server/seaweed-client.js';

/** S3 bucket naming, and an object key with no empty, dot or dot-dot segments or control characters. */
const objectRefSchema = z.object({
  bucket: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
  objectKey: z
    .string()
    .min(1)
    .max(1024)
    .refine((key) => !/[\u0000-\u001f\u007f\\]/.test(key) && key.split('/').every((part) => part !== '' && part !== '.' && part !== '..')),
}).strict();

const MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg'
};

export const GET: RequestHandler = async ({ params, locals }) => {
  if (!locals.user) throw error(401, 'Unauthorized');
  const fullPath = params.path;
  if (!fullPath) throw error(400, 'Missing path');

  const slashIdx = fullPath.indexOf('/');
  if (slashIdx < 1) throw error(400, 'Invalid path — expected /{bucket}/{key}');

  const bucket = fullPath.substring(0, slashIdx);
  const objectKey = fullPath.substring(slashIdx + 1);
  if (!objectRefSchema.safeParse({ bucket, objectKey }).success) throw error(400, 'Invalid bucket or object key');

  try {
    const body = await getSeaweedFile(bucket, objectKey);
    const ext = '.' + objectKey.split('.').pop()?.toLowerCase();
    const contentType = MIME_MAP[ext] || 'application/octet-stream';

    return new Response(new Uint8Array(body), {
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(body.length),
        // Files are per-user evidence: never shared caches, never reused without revalidation.
        'Cache-Control': 'private, no-store',
        // Unknown types (including SVG and HTML) download instead of rendering on this origin.
        'X-Content-Type-Options': 'nosniff',
        ...(contentType === 'application/octet-stream' ? { 'Content-Disposition': 'attachment', 'Content-Security-Policy': 'sandbox' } : {})
      }
    });
  } catch (err: any) {
    if (err?.code === 'NoSuchKey' || err?.code === 'NoSuchBucket') {
      throw error(404, 'File not found');
    }
    console.error('[seaweed-proxy] Error fetching object:', err?.message ?? err);
    throw error(500, 'Failed to fetch file from storage');
  }
};

