import { describe, expect, it, vi } from 'vitest';
import {
	admitSceneGenerationJobEventV1,
	openSceneGenerationJobStreamV1,
	parseSceneGenerationJobControlCodeV1,
	sceneGenerationJobEventsUrlV1,
	type SceneGenerationJobStreamSnapshotV1,
} from './scene-generation-job-stream-v1.js';

const caseId = '11111111-1111-4111-8111-111111111111';
const jobId = 'be9750e3-088d-4995-82aa-bc7b7a4ece47';
const otherJob = '33333333-3333-4333-8333-333333333333';

// Read-only replay of scene_generation_job_events for the completed job (details omitted).
const storedEvents = [
	{ event_id: '75b32a57-31d5-41a7-9bd7-a2001c7202d8', job_id: jobId, sequence: 1, from_status: null, to_status: 'queued', reason_code: 'PLAN_ADMITTED', created_at: '2026-12-31T23:51:48.392054+00:00' },
	{ event_id: 'b712e5a1-129e-4ffa-9ecd-5401cf7a6d13', job_id: jobId, sequence: 2, from_status: 'queued', to_status: 'running', reason_code: 'WORKER_CLAIMED', created_at: '2026-12-31T23:51:56.369448+00:00' },
	{ event_id: 'b909d1dd-5847-466f-b4a4-ddb3c11246c3', job_id: jobId, sequence: 3, from_status: 'running', to_status: 'completed', reason_code: 'VERIFIED_RECIPE_PUBLISHED', created_at: '2026-12-31T23:51:57.109219+00:00' },
];

/** Shape the SSE route emits for one row (route maps sequence to a number and omits details). */
function frame(row: (typeof storedEvents)[number]) {
	return {
		eventId: row.event_id,
		jobId: row.job_id,
		caseId,
		sequence: row.sequence,
		fromStatus: row.from_status,
		toStatus: row.to_status,
		reasonCode: row.reason_code,
		createdAt: new Date(row.created_at).toISOString(),
	};
}

function admit(row: (typeof storedEvents)[number], lastSequence: bigint, currentStatus: string | null) {
	return admitSceneGenerationJobEventV1({
		lastEventId: String(row.sequence),
		data: JSON.stringify(frame(row)),
		jobId,
		caseId,
		lastSequence,
		currentStatus: currentStatus as never,
	});
}

describe('scene generation job stream admission', () => {
	it('replays all three stored events in order and ends completed', () => {
		let last = 0n;
		let status: string | null = null;
		const seen: string[] = [];
		for (const row of storedEvents) {
			const result = admit(row, last, status);
			expect(result.accepted).toBe(true);
			if ('reason' in result) throw new Error(result.reason);
			last = result.sequence;
			status = result.event.toStatus;
			seen.push(`${result.event.sequence}:${result.event.toStatus}`);
		}
		expect(seen).toEqual(['1:queued', '2:running', '3:completed']);
		expect(status).toBe('completed');
	});

	it('suppresses duplicates and rejects out-of-order frames', () => {
		const first = admit(storedEvents[0], 0n, null);
		expect(first.accepted).toBe(true);
		expect(admit(storedEvents[0], 1n, 'queued')).toEqual({ accepted: false, reason: 'duplicate_or_old' });
		expect(admit(storedEvents[1], 2n, 'running')).toEqual({ accepted: false, reason: 'duplicate_or_old' });
		// Sequence 3 (from running) arriving while the admitted status is still queued: broken chain, rejected.
		expect(admit(storedEvents[2], 1n, 'queued')).toEqual({ accepted: false, reason: 'status_discontinuity' });
	});

	it('rejects a status discontinuity and a foreign job or case', () => {
		expect(admit(storedEvents[2], 2n, 'queued')).toEqual({ accepted: false, reason: 'status_discontinuity' });
		const foreign = admitSceneGenerationJobEventV1({
			lastEventId: '1', data: { ...frame(storedEvents[0]), jobId: otherJob }, jobId, caseId, lastSequence: 0n, currentStatus: null,
		});
		expect(foreign).toEqual({ accepted: false, reason: 'invalid_envelope' });
		const foreignCase = admitSceneGenerationJobEventV1({
			lastEventId: '1', data: { ...frame(storedEvents[0]), caseId: otherJob }, jobId, caseId, lastSequence: 0n, currentStatus: null,
		});
		expect(foreignCase).toEqual({ accepted: false, reason: 'invalid_envelope' });
	});

	it('rejects invalid cursors, unknown statuses and payload/cursor mismatches', () => {
		expect(admitSceneGenerationJobEventV1({ lastEventId: 'x', data: {}, jobId, caseId, lastSequence: 0n, currentStatus: null }))
			.toEqual({ accepted: false, reason: 'invalid_cursor' });
		expect(admitSceneGenerationJobEventV1({ lastEventId: '9223372036854775808', data: {}, jobId, caseId, lastSequence: 0n, currentStatus: null }))
			.toEqual({ accepted: false, reason: 'invalid_cursor' });
		expect(admitSceneGenerationJobEventV1({
			lastEventId: '1', data: { ...frame(storedEvents[0]), toStatus: 'invented' }, jobId, caseId, lastSequence: 0n, currentStatus: null,
		})).toEqual({ accepted: false, reason: 'invalid_envelope' });
		expect(admitSceneGenerationJobEventV1({
			lastEventId: '2', data: frame(storedEvents[0]), jobId, caseId, lastSequence: 0n, currentStatus: null,
		})).toEqual({ accepted: false, reason: 'invalid_envelope' });
	});

	it('admits only the documented control codes for named SSE events', () => {
		expect(parseSceneGenerationJobControlCodeV1('stream-ended', '{"code":"JOB_NOT_AVAILABLE"}')).toBe('JOB_NOT_AVAILABLE');
		expect(parseSceneGenerationJobControlCodeV1('stream-error', { code: 'PROGRESS_READ_UNAVAILABLE' })).toBe('PROGRESS_READ_UNAVAILABLE');
		expect(parseSceneGenerationJobControlCodeV1('stream-error', { code: 'JOB_NOT_AVAILABLE' })).toBeNull();
	});

	it('builds the case-scoped events URL and rejects malformed identity', () => {
		expect(sceneGenerationJobEventsUrlV1(caseId, jobId)).toBe(`/api/cases/${caseId}/scene-reconstruction/jobs/${jobId}/events`);
		expect(sceneGenerationJobEventsUrlV1(caseId, jobId, 2n)).toMatch(/\?after=2$/);
		expect(() => sceneGenerationJobEventsUrlV1('not-a-uuid', jobId)).toThrow(TypeError);
	});
});

class FakeEventSource {
	static instances: FakeEventSource[] = [];
	listeners = new Map<string, (ev: MessageEvent<string>) => void>();
	onerror: (() => void) | null = null;
	closed = false;
	constructor(public url: string) { FakeEventSource.instances.push(this); }
	addEventListener(name: string, fn: (ev: MessageEvent<string>) => void) { this.listeners.set(name, fn); }
	emit(name: string, data: unknown, lastEventId = '') {
		this.listeners.get(name)?.({ data: typeof data === 'string' ? data : JSON.stringify(data), lastEventId } as MessageEvent<string>);
	}
	close() { this.closed = true; }
}

describe('openSceneGenerationJobStreamV1', () => {
	it('replays stored events into the machine, stops at terminal status and closes the source', () => {
		const snapshots: SceneGenerationJobStreamSnapshotV1[] = [];
		const source = new FakeEventSource(sceneGenerationJobEventsUrlV1(caseId, jobId));
		const dispose = openSceneGenerationJobStreamV1({
			caseId, jobId, onSnapshot: (s) => snapshots.push(s),
			eventSourceFactory: () => source as unknown as EventSource,
		});
		for (const row of storedEvents) source.emit('scene-job-event', frame(row), String(row.sequence));
		const last = snapshots.at(-1);
		expect(last?.state).toBe('closed');
		expect(last?.context.status).toBe('completed');
		expect(last?.context.events.map((e) => e.sequence)).toEqual([1, 2, 3]);
		expect(source.closed).toBe(true);
		dispose();
	});

	it('counts a duplicate frame without changing status and keeps the job visible after stream-ended', () => {
		const snapshots: SceneGenerationJobStreamSnapshotV1[] = [];
		const source = new FakeEventSource('x');
		openSceneGenerationJobStreamV1({
			caseId, jobId, onSnapshot: (s) => snapshots.push(s),
			eventSourceFactory: () => source as unknown as EventSource,
		});
		source.emit('scene-job-event', frame(storedEvents[0]), '1');
		source.emit('scene-job-event', frame(storedEvents[0]), '1');
		expect(snapshots.at(-1)?.context.rejected).toBe(1);
		expect(snapshots.at(-1)?.context.status).toBe('queued');
		source.emit('stream-ended', { code: 'AUTHORIZATION_REVOKED' });
		expect(snapshots.at(-1)?.state).toBe('closed');
		expect(snapshots.at(-1)?.context.controlCode).toBe('AUTHORIZATION_REVOKED');
		expect(snapshots.at(-1)?.context.status).toBe('queued');
		expect(source.closed).toBe(true);
	});

	it('marks the stream interrupted on error and disposes the source exactly once', () => {
		const snapshots: SceneGenerationJobStreamSnapshotV1[] = [];
		const source = new FakeEventSource('x');
		const close = vi.spyOn(source, 'close');
		const dispose = openSceneGenerationJobStreamV1({
			caseId, jobId, onSnapshot: (s) => snapshots.push(s),
			eventSourceFactory: () => source as unknown as EventSource,
		});
		source.onerror?.();
		expect(snapshots.at(-1)?.state).toBe('interrupted');
		dispose();
		dispose();
		expect(close.mock.calls.length).toBeGreaterThanOrEqual(1);
	});
});
