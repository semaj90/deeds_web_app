import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { db } from '$lib/server/db/client';
import { evidence, personsOfInterest } from '$lib/server/db/schema-postgres.js';
import { arrayContains, eq } from 'drizzle-orm';
import { clientKey, TTL } from '$lib/server/cache-keys.js';
import { setCache, getFromMemoryCache } from '$lib/server/cache.js';
import { CaseSceneIntakeContextV1Schema } from '$lib/reconstruction/case-scene-fetch-contract-v1.js';

const safe = <T>(p: Promise<T>, fallback: T): Promise<T> => p.catch(() => fallback);
const nonEmpty = (value: string | null | undefined): string | null => {
	const trimmed = value?.trim();
	return trimmed ? trimmed : null;
};

/**
 * Overview sub-route load. Previously re-fetched the case row; now reads the
 * raw case from `await parent()` and builds the enriched WHO/WHAT/WHEN/WHERE
 * view shape from it. Evidence + persons fetches stay here (they are
 * overview-specific).
 *
 * Output shape is unchanged — only the case-fetch source changed.
 */
export const load: PageServerLoad = async ({ locals, params, parent }) => {
  if (!locals.user) {
    throw redirect(302, '/login');
  }

  const id = params.id;
  const { caseData: caseRow } = await parent();
  const userId = locals.user.id;

  // Client view cache check (user-scoped, case-versioned)
  const vKey = clientKey.view(userId, id, 'overview');
  const memHit = getFromMemoryCache(vKey);
  if (memHit.found && memHit.value) {
    return memHit.value as any;
  }
  try {
    const { getRedis } = await import('$lib/server/redis.js');
    const hit = await getRedis().get(vKey);
    if (hit) {
      const parsed = JSON.parse(hit);
      if (parsed) return parsed;
    }
  } catch {
    /* miss */
  }

  // caseRow from layout; evidence + persons fetched here in parallel.
  const [evidenceRows, personRows] = await Promise.all([
    safe(db.select().from(evidence).where(eq(evidence.caseId, id)).limit(50), []),
    safe(
      db
        .select()
        .from(personsOfInterest)
        .where(arrayContains(personsOfInterest.caseIds, [id]))
        .limit(20),
      []
    ),
  ]);

  const rawMetadata =
    caseRow.metadata && typeof caseRow.metadata === 'object' && !Array.isArray(caseRow.metadata)
      ? (caseRow.metadata as Record<string, unknown>)
      : null;
  const intakeParsed = CaseSceneIntakeContextV1Schema.safeParse(rawMetadata?.caseSceneIntakeV1);
  const intake = intakeParsed.success ? intakeParsed.data : null;

  // Build WHO from client + opposing party + linked persons (fallback when saved intake is absent/empty)
  const whoParts: string[] = [];
  if (caseRow.clientName) whoParts.push(caseRow.clientName);
  if (caseRow.opposingParty) whoParts.push(`vs. ${caseRow.opposingParty}`);
  if (personRows.length) whoParts.push(`(${personRows.length} persons of interest)`);

  const result = {
    user: locals.user,
    caseId: id,
    caseData: {
      id: caseRow.id,
      title: caseRow.title,
      status: caseRow.status,
      description: caseRow.description,
      narrative: caseRow.description,
      who: nonEmpty(intake?.who) ?? (whoParts.length ? whoParts.join(' ') : null),
      what: nonEmpty(intake?.what) ?? caseRow.description ?? null,
      when: nonEmpty(intake?.when) ?? caseRow.filingDate ?? null,
      where:
        nonEmpty(intake?.where) ??
        (caseRow.jurisdiction
          ? `${caseRow.jurisdiction}${caseRow.court ? ` — ${caseRow.court}` : ''}`
          : null),
      why: nonEmpty(intake?.why) ?? (caseRow.practiceArea ? `Practice area: ${caseRow.practiceArea}` : null),
      how:
        nonEmpty(intake?.how) ??
        (evidenceRows.length ? `${evidenceRows.length} evidence items attached` : null),
    },
    evidence: evidenceRows.map((e) => ({
      id: e.id,
      label: e.title ?? e.fileName,
      filename: e.fileName,
      type: e.evidenceType ?? 'document',
      mimeType: e.fileType ?? 'unknown',
      status: 'indexed',
      keyPoints: ((e.aiAnalysis as Record<string, unknown> | null)?.keyPoints as string[]) ?? [],
    })),
    persons: personRows.map((p) => ({
      id: p.id,
      name: p.name ?? 'Unknown',
      role: p.status ?? 'Person of interest',
      riskScore: p.threatLevel ?? '—',
      aiSummary: ((p.aiProfile as Record<string, unknown> | null)?.summary as string) ?? null,
    })),
    loadError: null,
  };

  // Persist to client view cache (non-blocking)
  setCache(vKey, result, TTL.CLIENT_VIEW * 1000).catch(() => {});

  return result;
};
