/**
 * GET /api/admin/qlora — List QLoRA training jobs + available datasets
 * POST /api/admin/qlora — Submit a new QLoRA training job
 *
 * Training infrastructure lives in deeds_labs/ (Python trainers, CUDA kernels).
 * This endpoint manages job metadata and delegates to the training backend.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sql } from 'drizzle-orm';
import { ENV } from '$lib/server/env.server.js';
import type { Redis } from 'ioredis';
import { getRedis } from '$lib/server/redis.js';
import { db } from '$lib/server/db/client';
import { embedOrChatFetch } from '$lib/server/ollama.js';

interface TrainingJob {
	id: string;
	model: string;
	dataset: string;
	status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
	config: {
		epochs: number;
		batchSize: number;
		learningRate: number;
		loraRank: number;
		loraAlpha: number;
		maxSeqLength: number;
	};
	progress: {
		epoch: number;
		step: number;
		loss: number;
		samplesProcessed: number;
	};
	createdAt: string;
	startedAt: string | null;
	completedAt: string | null;
	error: string | null;
}

// In-memory job registry (persisted to Redis)
const JOBS_KEY = 'qlora:jobs';

async function getJobs(): Promise<TrainingJob[]> {
	try {
		const redis: Redis = getRedis();
		const raw = await redis.get(JOBS_KEY);
		return raw ? JSON.parse(raw) : [];
	} catch {
		return [];
	}
}

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 });
	const jobs = await getJobs();

	// Count available training data files
	let datasetCount = 0;
	try {
		const result = await db.execute(sql`
			SELECT count(*)::int as cnt FROM evidence WHERE status = 'processed' AND content IS NOT NULL
		`);
		const rows = Array.isArray(result) ? result : (result as { rows?: Record<string, any>[] }).rows ?? [];
		datasetCount = rows[0]?.cnt ?? 0;
	} catch { /* DB may be down */ }

	// Available base models from Ollama
	let models: string[] = [];
	try {
		const res = await embedOrChatFetch(`${ENV.OLLAMA_BASE_URL}/api/tags`, {
			signal: AbortSignal.timeout(3000)
		});
		if (res.ok) {
			const data = await res.json();
			models = (data.models ?? []).map((m: Record<string, unknown>) => String(m.name));
		}
	} catch { /* Ollama may be down */ }

	return json({
		jobs: jobs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
		datasets: {
			evidenceDocuments: datasetCount,
			trainingFiles: [],
			eligibleExamples: 0,
			trainingEligible: false,
			blocker: 'QLORA_PERSISTED_VALIDATION_RECEIPT_REQUIRED'
		},
		availableModels: models,
		defaultConfig: {
			epochs: 3,
			batchSize: 4,
			learningRate: 2e-4,
			loraRank: 16,
			loraAlpha: 32,
			maxSeqLength: 2048
		}
	});
}

export const POST: RequestHandler = async ({ locals }) => {
	if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 });
	return json({
		error: 'QLORA_TRAINING_WORKER_NOT_CONFIGURED',
		message: 'No receipt-gated offline training worker consumes jobs. The former Redis-only queue did not execute training and is disabled.',
		queued: false,
		trainingStarted: false,
		writesPerformed: false,
	}, { status: 503 });
}
