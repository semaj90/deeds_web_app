import { superValidate, message } from 'sveltekit-superforms/server';
import { zod4 as zod } from 'sveltekit-superforms/adapters';
import { db } from '$lib/server/db/client';
import { cases } from '$lib/server/db/schema-postgres.js';
import { redirect, fail } from '@sveltejs/kit';
import { desc, eq } from 'drizzle-orm';
import { extractCaseStructureWithGemma } from '$lib/server/llm/gemmaIntake.js';
import { invalidateCaseCache } from '$lib/server/cache/invalidation.js';
import { syncCaseToGraph } from '$lib/server/graph/pg-neo4j-sync.js';
import type { Actions, PageServerLoad } from './$types';
import { intakeAnalysisSchema, intakeCaseSchema } from './schema.js';

export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) throw redirect(302, '/login');

	const safe = <T>(p: Promise<T>, fallback: T, timeoutMs = 5000): Promise<T> =>
    Promise.race([
      p,
      new Promise<T>((resolve) => setTimeout(() => resolve(fallback), timeoutMs)),
    ]).catch(() => fallback);

  const form = await superValidate(zod(intakeCaseSchema));

  const recentCases = await safe(
    db
      .select()
      .from(cases)
      .where(eq(cases.userId, Number(locals.user.id)))
      .orderBy(desc(cases.createdAt))
      .limit(5),
    []
  );

	return { form, user: locals.user, recentCases, returnToAnalysis: url.searchParams.get('returnTo') === 'analysis-center' };
};

export const actions = {
  // Create case via Drizzle ORM 0.44 with Superforms validation
  create: async ({ request, locals }) => {
    if (!locals.user) return fail(401, { error: 'Unauthorized' });

    const formData = await request.clone().formData().catch(() => null);
    const returnToAnalysis = formData?.get('returnTo') === 'analysis-center';
    const form = await superValidate(request, zod(intakeCaseSchema));
    if (!form.valid) return fail(400, { form });

    const { title, narrative, who, what, when, where, why, how, priority } = form.data;

    // Build structured description from narrative + W-fields
    const wFields = [
      who && `WHO: ${who}`,
      what && `WHAT: ${what}`,
      when && `WHEN: ${when}`,
      where && `WHERE: ${where}`,
      why && `WHY: ${why}`,
      how && `HOW: ${how}`,
    ]
      .filter(Boolean)
      .join('\n');

    const description = [narrative, wFields].filter(Boolean).join('\n\n');

    let newCase;
    try {
      [newCase] = await db
        .insert(cases)
        .values({
          title: title.trim(),
          description,
          metadata: {
            caseSceneIntakeV1: {
              schema: 'parent-atlas.case-scene-intake/v1',
              status: 'USER_INTAKE_UNVERIFIED',
              who: who.trim() || null,
              what: what.trim() || null,
              when: when.trim() || null,
              where: where.trim() || null,
              why: why.trim() || null,
              how: how.trim() || null,
            },
          },
          priority: priority,
          userId: Number(locals.user.id),
          status: 'open' as const,
          updatedAt: new Date().toISOString(),
        })
        .returning();
    } catch (error) {
      console.error('Failed to create case:', error);
      return message(form, 'Failed to create case. Please try again.', { status: 500 });
    }

    // Invalidate case caches & sync to Neo4j graph (non-blocking, matching api/cases/+server.ts)
    try {
      Promise.resolve(invalidateCaseCache(newCase.id, 'case_update', String(locals.user.id)))
        .catch((err) => console.warn('[Cases] Cache invalidation failed:', err));
    } catch (err) {
      console.warn('[Cases] Cache invalidation failed:', err);
    }
    try {
      Promise.resolve(syncCaseToGraph(newCase.id))
        .catch((err) => console.warn('[neo4j-sync] case create:', err));
    } catch (err) {
      console.warn('[neo4j-sync] case create:', err);
    }

    redirect(303, returnToAnalysis
      ? `/analysis-center?caseId=${encodeURIComponent(String(newCase.id))}&caseCreated=1`
      : `/cases/${newCase.id}/overview`);
  },

  // AI analysis — calls currently loaded llama-server (:8090) model via /v1/models to extract persons, title, W-fields, statute from narrative
  analyze: async ({ request, locals }) => {
    if (!locals.user) return fail(401, { analysisError: 'Sign in to analyze this case.' });

    const formData = await request.formData().catch(() => null);
    if (!formData) return fail(400, { analysisError: 'Invalid analysis form data.' });

    const parsed = intakeAnalysisSchema.safeParse({
      narrative: formData.get('narrative') ?? undefined,
      who: formData.get('who') ?? undefined,
      what: formData.get('what') ?? undefined,
      when: formData.get('when') ?? undefined,
      where: formData.get('where') ?? undefined,
      why: formData.get('why') ?? undefined,
      how: formData.get('how') ?? undefined,
    });

    if (!parsed.success) {
      return fail(400, {
        analysisError: 'Check the length and format of the narrative and guided answers before analyzing.',
      });
    }
    const { narrative, who, what, when, where, why, how } = parsed.data;

    if (!narrative.trim() && !what.trim()) {
      return fail(400, {
        analysisError: 'Provide a narrative or describe what happened before analyzing.',
      });
    }

    try {
      const extraction = await extractCaseStructureWithGemma({
        narrative,
        who,
        what,
        when,
        where,
        why,
        how,
      });

      return { extraction };
    } catch (error) {
      console.error('AI extraction failed:', error);
      return fail(500, {
        analysisError: 'AI analysis is temporarily unavailable. You can still create the case manually.',
      });
    }
  },
} satisfies Actions;
