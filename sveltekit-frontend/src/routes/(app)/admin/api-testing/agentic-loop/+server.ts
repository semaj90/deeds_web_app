// API endpoint: /api/agentic-loop
// Trigger CUDA-accelerated clustering pipeline via TypeScript k-means + Qdrant
// Uses existing topic-clustering-worker.ts (XState v5 orchestration)

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { startClusteringJob, getClusteringStatus } from '$lib/server/ml/topic-clustering-worker.js';

const agenticLoopSchema = z.object({
	iterations: z.number().int().min(1).max(100).default(1),
}).strict();

export const POST: RequestHandler = async (event) => {
	// Outside /api, so the shared access gate does not cover this route.
	requireAdmin(event);
	// An empty body means defaults; anything else must match the schema, or no job starts.
	let body: unknown;
	try {
		const raw = await event.request.text();
		body = raw.trim() ? JSON.parse(raw) : {};
	} catch {
		return json({ error: 'Invalid JSON body' }, { status: 400 });
	}
	const parsed = agenticLoopSchema.safeParse(body);
	if (!parsed.success) return json({ error: 'Invalid request' }, { status: 400 });
	try {
		const iterations = parsed.data!.iterations;

		// Start the clustering pipeline (XState: idle → fetch → cluster → persist → cache)
		const jobId = await startClusteringJob();

		return json({
			success: true,
			jobId,
			message: `Started k-means clustering pipeline (k=15, ${iterations} iteration${iterations > 1 ? 's' : ''})`,
			architecture: 'XState v5 + K-Means++ + Qdrant legal_documents + pgvector',
			status: getClusteringStatus()
		});
	} catch (error) {
		console.error('[agentic-loop] Failed to start pipeline:', error);
		return json({ error: 'Pipeline start failed' }, { status: 500 });
	}
};

export const GET: RequestHandler = async (event) => {
	requireAdmin(event);
	return json({
		status: getClusteringStatus(),
		pipeline: {
			name: 'Topic Clustering Worker',
			algorithm: 'k-means++ (k=15, 768-dim embeddings)',
			source: 'Qdrant legal_documents collection',
			persistence: 'PostgreSQL document_topics table',
			orchestration: 'XState v5 state machine',
			stages: ['idle', 'fetching_embeddings', 'clustering', 'persisting', 'invalidating_cache', 'done']
		}
	});
};
