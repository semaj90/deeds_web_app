/**
 * POST /api/recommendations
 * Async multi-modal personalized document recommendations
 *
 * Returns a jobId immediately. Client polls GET /api/recommendations/jobs/[jobId] for results.
 *
 * Pipeline (runs in background):
 *   1. Generate query embedding via gRPC/Ollama
 *   2. Fetch candidates from 3 parallel sources (Qdrant RAG, Neo4j graph, PostgreSQL tags)
 *   3. Enrich RAG candidates with Neo4j centrality
 *   4. Rank combined results with the seven-signal ranker, using bounded retrieval relevance
 *   5. Surface only the top 4 recommendations
 *   6. Persist the overflow into PostgreSQL + RabbitMQ as potential recommendations
 *   7. Store the bounded result set in Redis (5min TTL)
 *
 * GET /api/recommendations — user interaction history + topic preferences
 */

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { randomUUID } from 'node:crypto';
import type { DocumentCandidate } from '$lib/server/ml/multi-modal-ranker.js';
import { z } from 'zod';
import { rankCombinedResults } from '$lib/server/ml/multi-modal-ranker.js';
import { extractRecommendationKeywords, mergeQueryTags } from '$lib/server/ml/recommendation-keywords.js';
import { isEg2RecommendationProfile, searchEg2CaseCandidates } from '$lib/server/ml/recommendation-eg2-lane.js';
import { relevanceFromRank } from '$lib/server/ml/recommendation-score-contract.js';
import { UserHistoryTracker } from '$lib/server/ml/user-history.js';
import { requireAuth } from '$lib/server/auth-helpers.js';
import { EvidenceCaseNotFoundError, requireOwnedEvidenceCaseV1 } from '$lib/server/evidence-case-admission-v1.js';
import { recommendationMetrics } from '$lib/server/ml/recommendation-metrics.js';
import { encodeRecommendations, glyphsToBase64 } from '$lib/server/ml/recommendation-glyph.js';
import { qdrant } from '$lib/server/vector/qdrant-manager.js';
import { db } from '$lib/server/db/client';
import { sql } from 'drizzle-orm';
import { generateEmbeddings } from '$lib/server/grpc/embedding-client.js';
import {
  buildResearchEvidenceBundle,
  persistPotentialRecommendations,
  selectBoundedRecommendations,
} from '$lib/server/atlas/recommendations/bounded-research-pipeline.js';
import {
  fetchGraphDocuments,
  computeCentralityForNodes,
} from '$lib/server/graph/graph-centrality.js';
import { getRedis } from '$lib/server/redis.js';

const recommendationRequestSchema = z.object({
  query: z.string().min(1, 'Query required').max(2000),
  caseId: z.string().uuid('Invalid case ID').optional(),
  topK: z.number().int().min(1).max(100).optional(),
  includeExplanations: z.boolean().optional(),
  tags: z.array(z.string().max(200)).max(50).optional(),
});

const JOB_TTL = 300; // 5 minutes

/**
 * GET /api/recommendations
 * Get user's interaction history and topic preferences
 */
export const GET: RequestHandler = async (event) => {
  if (!event.locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });
  
  const redis = getRedis();
  const recCacheKey = `user:rec:${event.locals.user.id}`;
  
  try {
    const cached = await redis.get(recCacheKey);
    if (cached) {
      return json(
        {
          success: true,
          data: JSON.parse(cached),
          metadata: {
            timestamp: new Date().toISOString(),
            version: '1.0',
            cache: 'hit',
          },
        },
        { status: 200 }
      );
    }
  } catch (err) {
    console.warn('[recommendations] Redis cache read failed:', err);
  }

  let auth: Awaited<ReturnType<typeof requireAuth>>;
  try {
    auth = await requireAuth(event);
  } catch {
    return json({
      success: true,
      data: { topicPreferences: [], recentInteractions: [], stats: null, personalizedCases: [] },
    });
  }
  const startTime = Date.now();

  try {
    const tracker = new UserHistoryTracker(auth.user.id);

    const [topicPreferences, recentInteractions, interactionStats] = await Promise.all([
      tracker.getUserTopicPreferences().catch(() => []),
      tracker.getRecentInteractions(20).catch(() => []),
      tracker.getInteractionStats().catch(() => null),
    ]);

    const personalizedCases = [];

    const processingTime = Date.now() - startTime;
    const resultData = {
      topicPreferences: (topicPreferences ?? []).slice(0, 10),
      recentInteractions: recentInteractions ?? [],
      stats: interactionStats ?? null,
      personalizedCases,
    };

    try {
      await redis.setex(recCacheKey, 86400, JSON.stringify(resultData));
    } catch (err) {
      console.warn('[recommendations] Redis cache write failed:', err);
    }

    return json(
      {
        success: true,
        data: resultData,
        metadata: {
          timestamp: new Date().toISOString(),
          version: '1.0',
          processing_time: processingTime,
          cache: 'miss',
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[recommendations] GET request error:', err);

    return json({
      success: true,
      data: { topicPreferences: [], recentInteractions: [], stats: null, personalizedCases: [] },
      metadata: {
        timestamp: new Date().toISOString(),
        version: '1.0',
        processing_time: Date.now() - startTime,
      },
    });
  }
};

/**
 * POST /api/recommendations
 * Non-blocking — enqueues job and returns jobId immediately.
 * Pipeline executes in background; client polls /api/recommendations/jobs/[jobId].
 */
export const POST: RequestHandler = async (event) => {
	if (!event.locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });
	let auth: Awaited<ReturnType<typeof requireAuth>>;
	try {
		auth = await requireAuth(event);
	} catch {
		return json({ success: true, data: { recommendations: [], jobId: null } });
	}

	try {
		const raw = await event.request.json();
		const parsed = recommendationRequestSchema.safeParse(raw);
		if (!parsed.success) {
			return json(
				{
					success: false,
					error: parsed.error.issues[0]?.message ?? 'Invalid input'
				},
				{ status: 400 }
			);
		}
		const body = parsed.data;
		// A case is required: the shared document index has no per-user owner to filter on.
		if (!body.caseId) {
			return json({
				success: true,
				data: {
					jobId: null,
					recommendations: [],
					reason: 'CASE_REQUIRED',
					message: 'Choose a case to see recommendations.'
				}
			});
		}
		{
			try {
				await requireOwnedEvidenceCaseV1(body.caseId, Number(auth.user.id), async (caseId, ownerId) => {
					const result = await db.execute(sql`
						SELECT id
						FROM cases
						WHERE id = ${caseId}
							AND (user_id = ${ownerId} OR assigned_attorney = ${ownerId})
						LIMIT 1
					`);
					const rows = result.rows as Array<{ id?: unknown }>;
					return typeof rows[0]?.id === 'string' ? rows[0].id : null;
				});
			} catch (error) {
				if (error instanceof EvidenceCaseNotFoundError) {
					return json({ success: false, error: 'Case not found' }, { status: 404 });
				}
				return json({ success: false, error: 'Case access unavailable' }, { status: 403 });
			}
		}
		const topK = body.topK ?? 10;
		const includeExplanations = body.includeExplanations ?? true;
		const queryTags = mergeQueryTags(body.tags ?? [], extractRecommendationKeywords(body.query));

		// Generate job ID
		const jobId = randomUUID();
		let redis: ReturnType<typeof getRedis>;

		try {
			redis = getRedis();
			// Store job metadata in Redis
			await redis.setex(
				`rec:job:${jobId}`,
				JOB_TTL,
				JSON.stringify({
					status: 'processing',
					userId: auth.user.id,
					query: body.query,
					caseId: body.caseId,
					topK,
					includeExplanations,
					tags: queryTags,
					createdAt: Date.now()
				})
			);
		} catch (redisErr) {
			console.warn('[recommendations] Redis unavailable, returning empty results:', (redisErr as Error).message);
			return json({
				success: true,
				data: { jobId: null, recommendations: [], message: 'Recommendation service temporarily unavailable' }
			});
		}

		console.log(`[recommendations] Job ${jobId} enqueued, topK=${topK}`);

		// Fire-and-forget: run pipeline in background
		processRecommendationJob(
			jobId,
			auth.user.id,
			body.query,
			body.caseId,
			topK,
			includeExplanations,
			queryTags
		).catch((err) => {
			console.error(`[recommendations] Job ${jobId} failed:`, err);
			// Mark job as failed in Redis
			redis
				?.setex(
					`rec:job:${jobId}`,
					JOB_TTL,
					JSON.stringify({ status: 'failed', userId: auth.user.id, error: 'Processing failed' })
				)
				.catch(() => {});
		});

		// Return immediately with jobId
		return json({
			success: true,
			data: {
				jobId,
				status: 'processing'
			}
		});
	} catch (err) {
		console.error('[recommendations] Request error:', err);

		return json(
			{
				success: false,
				error: 'Recommendation generation failed'
			},
			{ status: 500 }
		);
	}
};

// ── Background Pipeline ──

async function processRecommendationJob(
	jobId: string,
	userId: string,
	query: string,
	caseId: string | undefined,
	topK: number,
	includeExplanations: boolean,
	queryTags: string[]
): Promise<void> {
	const startTime = Date.now();
	const redis = getRedis();

	// Step 1: Generate query embedding (with 15s timeout — background, no rush)
	let queryEmbedding: number[] = [];

	try {
		const embeddingPromise = generateEmbeddings([query]);
		const timeoutPromise = new Promise<never>((_, reject) =>
			setTimeout(() => reject(new Error('Embedding timeout (15s)')), 15000)
		);
		const result = await Promise.race([embeddingPromise, timeoutPromise]) as { vectors?: number[][] } | number[][];
		const vectors = Array.isArray(result) ? result : result.vectors;
		if (!vectors || vectors.length === 0) {
			throw new Error('No embedding returned');
		}
		queryEmbedding = vectors[0];
		console.log(
			`[recommendations] Job ${jobId}: embedding in ${Date.now() - startTime}ms`
		);
	} catch (embeddingError) {
		console.warn(`[recommendations] Job ${jobId}: embedding failed:`, embeddingError);
		// Store empty result with error — mark job as FAILED (not complete)
		await redis.setex(
			`rec:result:${jobId}`,
			JOB_TTL,
			JSON.stringify({
				recommendations: [],
				potentialRecommendations: [],
				query,
				topK,
				totalCandidates: 0,
				surfaceLimit: 4,
				overflowCount: 0,
				metadata: {
					timestamp: new Date().toISOString(),
					processing_time: Date.now() - startTime,
					error: 'Embedding generation unavailable',
					retryable: true
				}
			})
		);
		await redis.setex(
			`rec:job:${jobId}`,
			JOB_TTL,
			JSON.stringify({ status: 'failed', userId, error: 'embedding_unavailable', completedAt: Date.now() })
		);
		return;
	}

	// Step 2: Fetch candidates from 3 parallel sources
	const [ragResults, graphResults, tagResults] = await Promise.all([
		isEg2RecommendationProfile()
			? fetchEg2Candidates(query, topK * 2, caseId)
			: fetchRAGCandidates(queryEmbedding, topK * 2, caseId),
		fetchGraphCandidates(caseId, topK, queryEmbedding),
		fetchTagCandidates(queryTags, topK, caseId)
	]);

	console.log(
		`[recommendations] Job ${jobId}: candidates RAG=${ragResults.length}, graph=${graphResults.length}, tags=${tagResults.length}`
	);

	// Step 2b: Enrich RAG candidates with graph centrality
	if (ragResults.length > 0) {
		const ragIds = ragResults.map((r) => r.id);
		const centralityMap = await computeCentralityForNodes(ragIds).catch(() => new Map());
		if (centralityMap.size > 0) {
			for (const candidate of ragResults) {
				const c = centralityMap.get(candidate.id);
				if (c !== undefined) {
					candidate.centrality = c;
				}
			}
		}
	}

	// Step 3: Rank combined results
	const rankedDocuments = await rankCombinedResults(
		userId,
		queryEmbedding,
		queryTags,
		ragResults,
		graphResults,
		tagResults,
		topK
	);

	// Step 4: Record interaction + metrics (fire-and-forget)
	const tracker = new UserHistoryTracker(userId);
	tracker
		.recordView(rankedDocuments[0]?.documentId || 'search', caseId || 'unknown', 0, query)
		.catch(() => {});

	// Step 5: Bound visible recommendations to the top 4, send overflow to durable queue.
	const selection = selectBoundedRecommendations(rankedDocuments, 4);
	const recommendations = includeExplanations
		? selection.ready
		: selection.ready.map((doc) => ({ ...doc, explanationTokens: undefined }));

	const docIds = selection.ready.map((d) => d.documentId);
	const topicIds = selection.ready
		.map((d) => (d as unknown as { topicId?: number }).topicId)
		.filter((t): t is number => t !== undefined);
	if (typeof recommendationMetrics.recordImpression === 'function') {
		recommendationMetrics.recordImpression(userId, docIds, topicIds).catch(() => {});
	}

	const potentialRecommendations = selection.potential.map((doc) => ({
		documentId: doc.documentId,
		title: doc.title,
		score: doc.score,
		explanationTokens: includeExplanations ? doc.explanationTokens : undefined,
	}));

	const evidenceBundle = buildResearchEvidenceBundle({
		query,
		research: {
			plan: 'recommendation-bounded-selection',
			answer: `Ranked ${rankedDocuments.length} candidates; surfaced ${selection.ready.length} and queued ${selection.potential.length}.`,
			artifacts: rankedDocuments.map((doc) => doc.documentId).slice(0, 25),
			activeClusterIds: [],
			contextPacket: {
				jobId,
				userId,
				caseId: caseId ?? null,
				topK,
				totalCandidates: rankedDocuments.length,
				categorySummary: selection.categorySummary,
			},
		},
		contextPacket: {
			jobId,
			userId,
			caseId: caseId ?? null,
			topK,
			totalCandidates: rankedDocuments.length,
			categorySummary: selection.categorySummary,
		},
		evidenceState: 'ACTIVE_DEGRADED',
	});

	if (selection.potential.length > 0) {
		await persistPotentialRecommendations({
			runId: jobId,
			queryId: jobId,
			query,
			research: evidenceBundle,
			recommendations: selection.potential,
		});
	}

	const glyphs = encodeRecommendations(selection.ready);
	const glyphsCompact = glyphsToBase64(glyphs);

	const processingTime = Date.now() - startTime;

	// Store results in Redis
	const resultPayload = {
		recommendations,
		potentialRecommendations,
		glyphs: glyphsCompact,
		query,
		topK,
		totalCandidates: ragResults.length + graphResults.length + tagResults.length,
		surfaceLimit: 4,
		overflowCount: selection.potential.length,
		categorySummary: selection.categorySummary,
		metadata: {
			timestamp: new Date().toISOString(),
			version: '1.0',
			processing_time: processingTime,
			source_counts: {
				rag: ragResults.length,
				graph: graphResults.length,
				tags: tagResults.length
			},
			recommendation_bounding: {
				visible: recommendations.length,
				potential: potentialRecommendations.length,
				surfaceLimit: 4,
			},
		}
	};

	await redis.setex(`rec:result:${jobId}`, JOB_TTL, JSON.stringify(resultPayload));
	await redis.setex(
		`rec:job:${jobId}`,
		JOB_TTL,
		JSON.stringify({ status: 'complete', userId, completedAt: Date.now() })
	);

	console.log(
		`[recommendations] Job ${jobId} complete in ${processingTime}ms: ${rankedDocuments.length} results`
	);
}

// ── Candidate Fetchers ──

/** EG2 profile of the document lane. On any failure it returns nothing; it never falls back to another model. */
async function fetchEg2Candidates(query: string, limit: number, caseId?: string): Promise<DocumentCandidate[]> {
	if (!caseId) return [];
	try {
		const hits = await searchEg2CaseCandidates(query, caseId, limit);
		return hits.map((hit, rank) => ({
			id: hit.id,
			title: hit.title,
			retrievalSignal: {
				kind: 'QDRANT_HYBRID' as const,
				value: hit.score,
				retrievalPolicyRevision: 'eg2-case-dense-recommendations-v1',
				rank,
				resultCount: hits.length,
			},
			retrievalRelevance: relevanceFromRank(rank, hits.length),
			tags: [],
			caseIds: [caseId],
		}));
	} catch (err) {
		console.warn('[recommendations] EG2 candidate fetch failed:', err);
		return [];
	}
}

async function fetchRAGCandidates(
  queryEmbedding: number[],
  limit: number,
  caseId?: string
): Promise<DocumentCandidate[]> {
  // Never search the shared document index without a case filter.
  if (!caseId) return [];
  try {
    if (typeof qdrant.hybridSearch !== 'function') {
      return [];
    }
    const response = await qdrant.hybridSearch({
      query: '',
      queryEmbedding,
      collection: 'documents',
      filters: { case_id: caseId },
      limit,
      scoreThreshold: 0.5,
    });

    const results = response.results || [];
    return results.map((result, rank) => ({
      id: String(result.id),
      title: String(result.payload?.title || result.payload?.filename || 'Untitled'),
      retrievalSignal: {
        kind: 'QDRANT_HYBRID' as const,
        value: result.score,
        retrievalPolicyRevision: 'qdrant-hybrid-recommendations-v1',
        rank,
        resultCount: results.length,
      },
      retrievalRelevance: relevanceFromRank(rank, results.length),
      tags:
        ((result.payload?.metadata as Record<string, unknown> | undefined)?.tags as string[]) ?? [],
      topicMemberships: undefined,
      centrality: undefined,
      caseIds: result.payload?.case_id ? [String(result.payload.case_id)] : undefined,
    }));
  } catch (err) {
    console.warn('[recommendations] RAG candidate fetch failed:', err);
    return [];
  }
}

async function fetchGraphCandidates(
  id: string | undefined,
  limit: number,
  queryEmbedding: number[]
): Promise<DocumentCandidate[]> {
  if (!id) return [];

  try {
    const graphResult = await fetchGraphDocuments(id, limit);

    if (graphResult.documents.length > 0) {
      return graphResult.documents.map((doc) => ({
        id: doc.id,
        title: doc.title,
        tags: [],
        centrality: doc.centrality,
        caseIds: doc.caseIds,
      }));
    }

    return await fetchGraphCandidatesFromQdrant(id, limit, queryEmbedding);
  } catch (err) {
    console.warn('[recommendations] Graph candidate fetch failed:', err);
    return await fetchGraphCandidatesFromQdrant(id, limit, queryEmbedding);
  }
}

async function fetchGraphCandidatesFromQdrant(
  id: string,
  limit: number,
  queryEmbedding: number[]
): Promise<DocumentCandidate[]> {
  try {
    if (typeof qdrant.hybridSearch !== 'function') {
      return [];
    }
    const response = await qdrant.hybridSearch({
      query: '',
      queryEmbedding,
      collection: 'evidence',
      filters: { case_id: id },
      limit,
      scoreThreshold: 0,
    });

    const results = response.results || [];
    return results.map((result, rank) => {
      const meta = result.payload?.metadata as Record<string, unknown> | null;
      const embedding = result.payload?.vector;
      return {
        id: String(result.id),
        title: String(result.payload?.title || 'Untitled Evidence'),
        retrievalSignal: {
          kind: 'QDRANT_HYBRID' as const,
          value: result.score,
          retrievalPolicyRevision: 'qdrant-hybrid-recommendations-v1',
          rank,
          resultCount: results.length,
        },
        ...(Array.isArray(embedding) ? { embedding: embedding as number[] } : {}),
        retrievalRelevance: relevanceFromRank(rank, results.length),
        tags: (meta?.tags as string[]) ?? [],
        centrality: 0.5,
        caseIds: [id],
      };
    });
  } catch (err) {
    console.warn('[recommendations] Qdrant fallback also failed:', err);
    return [];
  }
}

async function fetchTagCandidates(
	queryTags: string[],
	limit: number,
	caseId?: string
): Promise<DocumentCandidate[]> {
	if (queryTags.length === 0 || !caseId) return [];

	try {
		// legal_documents has no case_id column in the live database. The only case link accepted is
		// metadata.case_id, so a document without it is never returned for a case.
		const result = await db.execute(sql`
			SELECT id, title, metadata
			FROM legal_documents
			WHERE metadata->>'case_id' = ${caseId}
				AND jsonb_typeof(metadata->'tags') = 'array'
			LIMIT ${limit}
		`);
		const rows = (result.rows ?? []) as Array<{ id: string; title: string | null; metadata: Record<string, unknown> | null }>;

		return rows.map((doc) => ({
			id: String(doc.id),
			title: doc.title || 'Untitled Document',
			tags: ((doc.metadata?.tags as unknown[]) ?? []).map((t) => String(t).toLowerCase()),
			caseIds: [caseId]
		}));
	} catch (err) {
		console.warn('[recommendations] Tag candidate fetch failed:', err);
		return [];
	}
}
