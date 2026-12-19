import { json } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { readRetrievalDiagnosticsV1 } from '$lib/server/atlas/diagnostics/retrieval-diagnostic-readback-v1.js';
import type { RequestHandler } from './$types.js';

export const GET: RequestHandler = async (event) => {
  requireAdmin(event);
  try {
    // SvelteKit runs from the frontend directory in development.
    const { resolve } = await import('node:path');
    const root = resolve(process.cwd(), '..');
    return json({ success: true, data: await readRetrievalDiagnosticsV1(root), error: null },
      { headers: { 'cache-control': 'no-store' } });
  } catch {
    return json({ success: false, data: null, error: 'DIAGNOSTIC_REPORT_UNAVAILABLE_OR_INVALID' },
      { status: 503, headers: { 'cache-control': 'no-store' } });
  }
};
