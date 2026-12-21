import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { ENV } from '$lib/server/env.server.js';
import { requestOaklibLabelSearch } from '$lib/server/atlas/ai/langextract-transport.js';

/**
 * Read-only proxy to the live real-oaklib FastAPI kernel
 * (python/atlas_oak_kernel.py, :8095/oak/search), owned by
 * openspec/changes/parent-atlas-ontology-kernel/. Kept as its own route
 * (not folded into ../+server.ts's POST) so it stays visibly distinct from
 * this change's own atlas_domain_ontology resolver -- two separate systems,
 * see this change's tasks.md section 7.
 *
 * When `sourceProfile` is explicitly supplied, delegates to the existing
 * `requestOaklibLabelSearch` owner (:8095/ontology/oaklib/search, PROPOSAL_ONLY)
 * because `atlas_ontology_concepts` / `atlas_ontology_relations` are currently
 * empty while the configured `.obo` profile is live.
 */

function oakSidecarBaseUrl(): string {
  return (ENV.MINIFORGE_SIDECAR_URL || ENV.LANGEXTRACT_URL || '').trim().replace(/\/+$/, '');
}

const oakSearchBodySchema = z.object({
  query: z.string().trim().min(1).max(1024),
  limit: z.number().int().min(1).max(100).optional(),
  sourceProfile: z.enum([
    'configured',
    'codebase_semantic_proposal',
    'atlasdom_reconciled_proposal',
  ]).optional(),
  maxCandidatesPerTerm: z.number().int().min(1).max(16).optional(),
});

export const POST: RequestHandler = async (event) => {
  requireAdmin(event);
  try {
    const raw = await event.request.json().catch(() => null);
    const parsed = oakSearchBodySchema.safeParse(raw);
    if (!parsed.success) {
      return json({ ok: false, error: 'query is required' }, { status: 400 });
    }
    const body = parsed.data;
    const limit = body.limit ?? 20;
    const baseUrl = oakSidecarBaseUrl();
    if (!baseUrl) {
      return json({ ok: false, error: 'oak_kernel_not_configured' }, { status: 503 });
    }
    if (body.sourceProfile) {
      const result = await requestOaklibLabelSearch(
        {
          terms: [body.query],
          maxCandidatesPerTerm: body.maxCandidatesPerTerm ?? Math.min(limit, 16),
          sourceProfile: body.sourceProfile,
        },
        { baseUrl }
      );
      return json({ ok: true, mode: 'oaklib_label_search', result });
    }
    const res = await fetch(`${baseUrl}/oak/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: body.query, limit }),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return json({ ok: false, error: `OAK kernel returned ${res.status}: ${detail}`.slice(0, 500) }, { status: 502 });
    }

    const result = await res.json();
    return json({ ok: true, result });
  } catch (error) {
    return json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 502 }
    );
  }
};
