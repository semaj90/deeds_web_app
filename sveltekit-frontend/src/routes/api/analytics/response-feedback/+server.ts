import { randomUUID } from 'node:crypto';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '$lib/server/db/client.js';
import { responseFeedback } from '$lib/server/db/schema/search-analytics.js';
import { SemanticRpcOutbox } from '$lib/server/ace/transport/inbox-outbox.js';
import { SemanticRpcEnvelope } from '$lib/server/ace/transport/semantic-rpc.js';

// const WEIGHTED_PIPELINES = new Set(['ace', 'rag', 'kag', 'dag', 'codebase']);
import { recordRewardEvent, rewardForSignal } from '$lib/server/analytics/reward-events.js';

const rewardOutbox = new SemanticRpcOutbox();

const queryHashSchema = z.string().min(1).max(128);
const feedbackBodySchema = z.object({
	queryHash: queryHashSchema,
	rating: z.enum(['up', 'down']).nullable(),
	pipeline: z.string().max(100).optional(),
	chunkIds: z.array(z.string().max(200)).max(500).optional(),
});

function numericUserId(value: string | undefined): number | null {
	if (!value) return null;
	const id = Number(value);
	return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function readFeedback(queryHash: string, userId: number) {
	const [counts] = await db
		.select({
			up: sql<number>`count(*) FILTER (WHERE ${responseFeedback.rating} = 'up')::int`,
			down: sql<number>`count(*) FILTER (WHERE ${responseFeedback.rating} = 'down')::int`,
		})
		.from(responseFeedback)
		.where(eq(responseFeedback.queryHash, queryHash));

	const [ownVote] = await db
		.select({ rating: responseFeedback.rating })
		.from(responseFeedback)
		.where(and(
			eq(responseFeedback.queryHash, queryHash),
			eq(responseFeedback.userId, userId),
		))
		.limit(1);

	return {
		counts: { up: Number(counts?.up ?? 0), down: Number(counts?.down ?? 0) },
		rating: ownVote?.rating === 'up' || ownVote?.rating === 'down' ? ownVote.rating : null,
	};
}

/** Read the aggregate and current user's rating for one response hash. */
export const GET: RequestHandler = async ({ url, locals }) => {
	const userId = numericUserId(locals.user?.id);
	if (userId === null) return json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });

	const parsedHash = queryHashSchema.safeParse(url.searchParams.get('hash'));
	if (!parsedHash.success) return json({ error: 'Invalid hash' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });

	try {
		return json(await readFeedback(parsedHash.data, userId), { headers: { 'Cache-Control': 'no-store' } });
	} catch (err) {
		console.error('[response-feedback] read failed:', err);
		return json({ error: 'Unable to load feedback' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
	}
};

/**
 * Queue a new or changed vote as a reward event for offline evaluation. It changes no ranking weight.
 * The log is append-only: a removed vote leaves its earlier event, so consumers must treat
 * `response_feedback` as the current state. Only the query hash is known here, not the query text.
 */
function queueVote(
	userId: number,
	queryHash: string,
	rating: 'up' | 'down',
	pipeline: string | undefined,
	chunkIds: string[],
): void {
	const signal = rating === 'up' ? 'thumbs_up' : 'thumbs_down';
	void recordRewardEvent({
		query: '',
		query_hash: queryHash,
		selected_chunk_ids: chunkIds,
		rejected_chunk_ids: [],
		signal,
		reward: rewardForSignal(signal),
		pipeline: pipeline ?? 'unlabelled',
		user_id: String(userId),
		timestamp: Date.now(),
	}).catch((err) => console.error('[response-feedback] reward queue failed:', err));
}

/** Upsert or remove this user's vote without changing the append-only analytics endpoint. */
export const POST: RequestHandler = async ({ request, locals }) => {
	const userId = numericUserId(locals.user?.id);
	if (userId === null) return json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });

	const parsed = feedbackBodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return json({ error: 'Invalid feedback' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });

	const { queryHash, rating, pipeline, chunkIds = [] } = parsed.data;
	try {
		if (rating === null) {
			await db.delete(responseFeedback).where(and(
				eq(responseFeedback.queryHash, queryHash),
				eq(responseFeedback.userId, userId),
			));
		} else {
			const previousRating = await db.transaction(async (tx) => {
				const [previous] = await tx
					.select({ rating: responseFeedback.rating })
					.from(responseFeedback)
					.where(and(
						eq(responseFeedback.queryHash, queryHash),
						eq(responseFeedback.userId, userId),
					))
					.limit(1);

				await tx.insert(responseFeedback).values({
					queryHash,
					userId,
					rating,
					pipeline: pipeline ?? null,
					chunkIds,
				}).onConflictDoUpdate({
					target: [responseFeedback.queryHash, responseFeedback.userId],
					set: { rating, pipeline: pipeline ?? null, chunkIds, createdAt: new Date() },
				});

				if (previous?.rating !== rating) {
					const signal = rating === 'up' ? 'thumbs_up' : 'thumbs_down';
					const envelope = SemanticRpcEnvelope.create(
						'reward.observe.v1',
						'offline-eval',
						{
							authority: 'OBSERVATION_ONLY',
							queryHash,
							userId,
							previousRating: previous?.rating ?? null,
							rating,
							signal,
							reward: rewardForSignal(signal),
							pipeline: pipeline ?? 'unlabelled',
							chunkIds,
						},
						randomUUID(),
						'1.0',
					);
					envelope.idempotencyKey = `reward.observe.v1:${userId}:${queryHash}:${previous?.rating ?? 'none'}:${rating}`;
					await rewardOutbox.enqueue(envelope, tx);
				}

				return previous?.rating ?? null;
			});

			if (previousRating !== rating) queueVote(userId, queryHash, rating, pipeline, chunkIds);

			// Live weight update, off on purpose: votes are only queued until an offline evaluation
			// approves a change. If it is turned on later, gate it on `previous?.rating !== rating`
			// and drop `queryHash`, which AnalyticsSignal does not accept.
			// const normalizedPipeline = pipeline?.trim().toLowerCase();
			// if (normalizedPipeline && WEIGHTED_PIPELINES.has(normalizedPipeline)) {
			// 	void import('$lib/server/graph/hypergraph-4d.js')
			// 		.then(({ adaptFromAnalytics }) =>
			// 			adaptFromAnalytics({
			// 				signal: rating === 'up' ? 'thumbs_up' : 'thumbs_down',
			// 				pipeline: normalizedPipeline as 'ace' | 'rag' | 'kag' | 'dag' | 'codebase',
			// 				userId: String(userId),
			// 				sessionId: String(userId),
			// 			}),
			// 		)
			// 		.catch(() => {});
			// }
		}

		return json(await readFeedback(queryHash, userId), { headers: { 'Cache-Control': 'no-store' } });
	} catch (err) {
		console.error('[response-feedback] write failed:', err);
		return json({ error: 'Unable to save feedback' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
	}
};
