import { json, type RequestHandler } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import { db, pgRows } from '$lib/server/db/client.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { ENV } from '$lib/server/env.server.js';
import {
	formatEvidenceSseRetryV1,
	parseEvidenceEventCursorV1,
} from '$lib/server/evidence/evidence-progress-sse-v1.js';
import {
	enqueueEvidenceProgressChunkV1,
	evidenceProgressConnectionLimiterV1,
	evidenceProgressStreamLimitsV1,
} from '$lib/server/evidence/evidence-progress-stream-limits-v1.js';
import { isUuid } from '$lib/server/validation.js';
import type { SceneGenerationJobStatusV1 } from '$lib/server/db/schema/scene-generation-jobs.js';

const BATCH_SIZE = 32;
const POLL_INTERVAL_MS = 1_000;
const HEARTBEAT_INTERVAL_MS = 15_000;
const AUTH_RECHECK_INTERVAL_MS = 30_000;
const SCENE_EVENT_NAME = 'scene-job-event';

/** Terminal statuses end the stream once their event has been delivered. */
const TERMINAL_STATUSES: ReadonlySet<SceneGenerationJobStatusV1> = new Set<SceneGenerationJobStatusV1>([
	'completed',
	'failed',
	'canceled',
	'source_missing',
	'source_stale',
]);

type SceneJobEventRow = {
	job_status: SceneGenerationJobStatusV1 | null;
	event_id: string | null;
	job_id: string | null;
	sequence: string | number | bigint | null;
	from_status: SceneGenerationJobStatusV1 | null;
	to_status: SceneGenerationJobStatusV1 | null;
	reason_code: string | null;
	created_at: Date | string | null;
};

function actorIdFromSession(id: unknown): number | null {
	const number = typeof id === 'string' || typeof id === 'number' ? Number(id) : 0;
	return Number.isInteger(number) && number > 0 && number <= 2_147_483_647 ? number : null;
}

function waitForPoll(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve();
		const timeout = setTimeout(done, ms);
		function done() {
			clearTimeout(timeout);
			signal.removeEventListener('abort', done);
			resolve();
		}
		signal.addEventListener('abort', done, { once: true });
	});
}

/** Resumable, case-authorized SSE view of scene_generation_job_events. Cursor = sequence. */
export const GET: RequestHandler = async ({ params, locals, request }) => {
	const actorId = actorIdFromSession(locals.user?.id);
	if (!actorId) return json({ error: 'Unauthorized' }, { status: 401 });
	const caseId = params.id;
	const jobId = params.jobId;
	if (!isUuid(caseId) || !isUuid(jobId)) return json({ error: 'Invalid case or job ID' }, { status: 400 });
	const initialCursor = parseEvidenceEventCursorV1(
		request.headers.get('last-event-id') ?? new URL(request.url).searchParams.get('after'),
	);
	if (initialCursor === null) return json({ error: 'Invalid event cursor' }, { status: 400 });
	if (!ENV.SCENE_GENERATION_JOBS_ENABLED) {
		return json({ error: 'Scene generation jobs are disabled' }, { status: 503 });
	}

	try {
		const authorizedCase = await getAuthorizedCase(caseId, actorId);
		if (!authorizedCase) return json({ error: 'Not found' }, { status: 404 });

		const [jobRow] = pgRows(await db.execute(sql`
			SELECT j.job_id::text AS job_id, j.case_id::text AS case_id, j.status
			FROM public.scene_generation_jobs AS j
			WHERE j.job_id = ${jobId}::uuid
			  AND j.case_id = ${caseId}::uuid
			LIMIT 1
		`));
		if (!jobRow) return json({ error: 'Not found' }, { status: 404 });

		const lease = evidenceProgressConnectionLimiterV1.acquire(String(actorId), jobId);
		if (!lease.allowed) {
			return json(
				{ error: 'Scene progress stream capacity reached', code: 'reason' in lease ? lease.reason : undefined },
				{ status: 429, headers: { 'Retry-After': '5' } },
			);
		}

		const encoder = new TextEncoder();
		const localAbort = new AbortController();
		const stop = () => localAbort.abort();
		if (request.signal.aborted) stop();
		else request.signal.addEventListener('abort', stop, { once: true });
		let cursor = initialCursor;
		let ended = false;
		let retrySent = false;
		let lastHeartbeatAt = Date.now();
		let lastAuthorizationCheckAt = Date.now();
		const finish = (controller?: ReadableStreamDefaultController<Uint8Array>) => {
			ended = true;
			lease.release();
			request.signal.removeEventListener('abort', stop);
			if (!localAbort.signal.aborted) localAbort.abort();
			try { controller?.close(); } catch { /* already closed/cancelled */ }
		};
		const enqueueBounded = (controller: ReadableStreamDefaultController<Uint8Array>, chunk: Uint8Array) => {
			if (!enqueueEvidenceProgressChunkV1(controller, chunk, evidenceProgressStreamLimitsV1.maxQueuedBytes)) {
				console.warn('[scene-job-sse] closing stream at byte queue limit');
				finish(controller);
				return false;
			}
			return true;
		};
		const endWith = (controller: ReadableStreamDefaultController<Uint8Array>, code: string) => {
			if (enqueueBounded(controller, encoder.encode(`event: stream-ended\ndata: {"code":"${code}"}\n\n`))) {
				finish(controller);
			}
		};

		const stream = new ReadableStream<Uint8Array>({
			async pull(controller) {
				if (ended || localAbort.signal.aborted) {
					finish(controller);
					return;
				}

				try {
					if (!retrySent) {
						if (!enqueueBounded(controller, encoder.encode(formatEvidenceSseRetryV1()))) return;
						retrySent = true;
						return;
					}
					if (Date.now() - lastAuthorizationCheckAt >= AUTH_RECHECK_INTERVAL_MS) {
						lastAuthorizationCheckAt = Date.now();
						if (!await getAuthorizedCase(caseId, actorId)) {
							endWith(controller, 'AUTHORIZATION_REVOKED');
							return;
						}
					}

					// Events are immutable and never pruned, so there is no history-gap branch.
					// details is deliberately not selected.
					const rows = pgRows(await db.execute(sql`
						SELECT j.status AS job_status,
						       e.event_id::text AS event_id, e.job_id::text AS job_id, e.sequence,
						       e.from_status, e.to_status, e.reason_code, e.created_at
						FROM public.scene_generation_jobs AS j
						LEFT JOIN LATERAL (
							SELECT event_id, job_id, sequence, from_status, to_status, reason_code, created_at
							FROM public.scene_generation_job_events
							WHERE job_id = j.job_id
							  AND sequence > ${cursor.toString()}::bigint
							ORDER BY sequence ASC
							LIMIT ${BATCH_SIZE}
						) AS e ON TRUE
						WHERE j.job_id = ${jobId}::uuid
						  AND j.case_id = ${caseId}::uuid
						ORDER BY e.sequence ASC NULLS LAST
					`)) as SceneJobEventRow[];

					if (rows.length === 0) {
						endWith(controller, 'JOB_NOT_AVAILABLE');
						return;
					}
					const eventRows = rows.filter((row) => row.sequence !== null && row.sequence !== undefined);
					if (eventRows.length > 0 && !await getAuthorizedCase(caseId, actorId)) {
						endWith(controller, 'AUTHORIZATION_REVOKED');
						return;
					}

					for (const row of eventRows) {
						const sequence = BigInt(row.sequence as string | number | bigint);
						const createdAt = row.created_at instanceof Date
							? row.created_at.toISOString()
							: String(row.created_at);
						const payload = {
							eventId: row.event_id,
							jobId: row.job_id,
							caseId,
							sequence: Number(sequence),
							fromStatus: row.from_status,
							toStatus: row.to_status,
							reasonCode: row.reason_code,
							createdAt,
						};
						const frame = `id: ${sequence.toString()}\nevent: ${SCENE_EVENT_NAME}\ndata: ${JSON.stringify(payload)}\n\n`;
						if (!enqueueBounded(controller, encoder.encode(frame))) return;
						cursor = sequence;
						if (row.to_status && TERMINAL_STATUSES.has(row.to_status)) {
							finish(controller);
							return;
						}
					}
					if (eventRows.length > 0) return;

					// Caught up. A terminal job with no newer events has nothing left to send.
					if (rows[0].job_status && TERMINAL_STATUSES.has(rows[0].job_status)) {
						finish(controller);
						return;
					}

					const elapsed = Date.now() - lastHeartbeatAt;
					if (elapsed >= HEARTBEAT_INTERVAL_MS) {
						if (!enqueueBounded(controller, encoder.encode(`: heartbeat ${new Date().toISOString()}\n\n`))) return;
						lastHeartbeatAt = Date.now();
						return;
					}
					await waitForPoll(Math.min(POLL_INTERVAL_MS, HEARTBEAT_INTERVAL_MS - elapsed), localAbort.signal);
					if (localAbort.signal.aborted) finish(controller);
				} catch {
					if (!ended && !localAbort.signal.aborted) {
						enqueueBounded(controller, encoder.encode('event: stream-error\ndata: {"code":"PROGRESS_READ_UNAVAILABLE"}\n\n'));
					}
					finish(controller);
				}
			},
			cancel() {
				finish();
			},
		}, {
			highWaterMark: evidenceProgressStreamLimitsV1.maxQueuedBytes,
			size: (chunk) => chunk.byteLength,
		});

		return new Response(stream, {
			headers: {
				'Content-Type': 'text/event-stream; charset=utf-8',
				'Cache-Control': 'no-cache, no-transform',
				'X-Accel-Buffering': 'no',
				'X-Content-Type-Options': 'nosniff',
			},
		});
	} catch {
		return json({ error: 'Scene progress unavailable' }, { status: 503 });
	}
};
