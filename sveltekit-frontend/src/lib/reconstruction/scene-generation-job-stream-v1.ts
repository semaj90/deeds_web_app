import { assign, createActor, setup } from 'xstate';
import { SceneGenerationJobStatusV1 } from '$lib/reconstruction/scene-generation-job-contract-v1.js';

/** Client for the case-authorized scene job SSE route (cursor = event sequence). */

export const SCENE_JOB_EVENT_NAME_V1 = 'scene-job-event';
export const SCENE_JOB_TERMINAL_STATUSES_V1: ReadonlySet<SceneGenerationJobStatusV1> = new Set<SceneGenerationJobStatusV1>([
	'completed', 'failed', 'canceled', 'source_missing', 'source_stale',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EVENT_SEQUENCE = 9_223_372_036_854_775_807n;
const STATUSES = new Set<string>(SceneGenerationJobStatusV1);

export type SceneGenerationJobEventV1 = {
	eventId: string;
	jobId: string;
	caseId: string;
	sequence: number;
	fromStatus: SceneGenerationJobStatusV1 | null;
	toStatus: SceneGenerationJobStatusV1;
	reasonCode: string | null;
	createdAt: string;
};

export type SceneGenerationJobAdmissionV1 =
	| { accepted: true; sequence: bigint; event: SceneGenerationJobEventV1 }
	| { accepted: false; reason: 'invalid_cursor' | 'duplicate_or_old' | 'invalid_envelope' | 'status_discontinuity' };

export type SceneGenerationJobStreamControlCodeV1 =
	| 'AUTHORIZATION_REVOKED'
	| 'JOB_NOT_AVAILABLE'
	| 'PROGRESS_READ_UNAVAILABLE';

export function sceneGenerationJobEventsUrlV1(caseId: string, jobId: string, after?: bigint): string {
	if (!UUID_RE.test(caseId) || !UUID_RE.test(jobId)) throw new TypeError('Invalid case or job identity');
	if (after !== undefined && (after < 0n || after > MAX_EVENT_SEQUENCE)) throw new RangeError('Invalid event cursor');
	const path = `/api/cases/${encodeURIComponent(caseId)}/scene-reconstruction/jobs/${encodeURIComponent(jobId)}/events`;
	return after !== undefined && after > 0n ? `${path}?after=${after}` : path;
}

/** Admit one stored event. Rejects replays, out-of-order frames, foreign identity and broken status chains. */
export function admitSceneGenerationJobEventV1(input: {
	lastEventId: string;
	data: unknown;
	jobId: string;
	caseId: string;
	lastSequence: bigint;
	currentStatus: SceneGenerationJobStatusV1 | null;
}): SceneGenerationJobAdmissionV1 {
	if (!/^\d{1,19}$/.test(input.lastEventId)) return { accepted: false, reason: 'invalid_cursor' };
	const sequence = BigInt(input.lastEventId);
	if (sequence > MAX_EVENT_SEQUENCE) return { accepted: false, reason: 'invalid_cursor' };
	if (sequence <= input.lastSequence) return { accepted: false, reason: 'duplicate_or_old' };

	let data: unknown = input.data;
	if (typeof data === 'string') {
		try { data = JSON.parse(data); } catch { return { accepted: false, reason: 'invalid_envelope' }; }
	}
	if (!data || typeof data !== 'object' || Array.isArray(data)) return { accepted: false, reason: 'invalid_envelope' };
	const raw = data as Record<string, unknown>;
	const { eventId, jobId, caseId, sequence: payloadSequence, fromStatus, toStatus, reasonCode, createdAt } = raw;

	if (
		typeof eventId !== 'string' || !UUID_RE.test(eventId) ||
		typeof jobId !== 'string' || jobId.toLowerCase() !== input.jobId.toLowerCase() ||
		typeof caseId !== 'string' || caseId.toLowerCase() !== input.caseId.toLowerCase() ||
		typeof payloadSequence !== 'number' || BigInt(payloadSequence) !== sequence ||
		typeof toStatus !== 'string' || !STATUSES.has(toStatus) ||
		(fromStatus !== null && (typeof fromStatus !== 'string' || !STATUSES.has(fromStatus))) ||
		(reasonCode !== null && typeof reasonCode !== 'string') ||
		typeof createdAt !== 'string'
	) {
		return { accepted: false, reason: 'invalid_envelope' };
	}
	// A stored transition must start where the last admitted one ended.
	// The first event of a job has no prior status (fromStatus null).
	if (input.currentStatus !== null && fromStatus !== input.currentStatus) {
		return { accepted: false, reason: 'status_discontinuity' };
	}
	if (input.currentStatus === null && fromStatus !== null && input.lastSequence > 0n) {
		return { accepted: false, reason: 'status_discontinuity' };
	}

	return {
		accepted: true,
		sequence,
		event: {
			eventId,
			jobId,
			caseId,
			sequence: payloadSequence,
			fromStatus: fromStatus as SceneGenerationJobStatusV1 | null,
			toStatus: toStatus as SceneGenerationJobStatusV1,
			reasonCode: reasonCode as string | null,
			createdAt,
		},
	};
}

/** Admit only the redacted control vocabulary the route emits on named SSE events. */
export function parseSceneGenerationJobControlCodeV1(
	eventName: 'stream-ended' | 'stream-error',
	data: unknown,
): SceneGenerationJobStreamControlCodeV1 | null {
	if (typeof data === 'string') {
		try { data = JSON.parse(data); } catch { return null; }
	}
	if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
	const code = (data as { code?: unknown }).code;
	if (eventName === 'stream-ended' && (code === 'AUTHORIZATION_REVOKED' || code === 'JOB_NOT_AVAILABLE')) return code;
	if (eventName === 'stream-error' && code === 'PROGRESS_READ_UNAVAILABLE') return code;
	return null;
}

export type SceneGenerationJobStreamContextV1 = {
	jobId: string;
	caseId: string;
	lastSequence: bigint;
	status: SceneGenerationJobStatusV1 | null;
	events: SceneGenerationJobEventV1[];
	rejected: number;
	rejectedReason: string | null;
	controlCode: SceneGenerationJobStreamControlCodeV1 | null;
	/** The browser gave up on the connection (for example a non-200 response). */
	refused: boolean;
};

export type SceneGenerationJobStreamEventV1 =
	| { type: 'FRAME'; lastEventId: string; data: unknown }
	| { type: 'CONTROL'; name: 'stream-ended' | 'stream-error'; data: unknown }
	| { type: 'INTERRUPTED'; refused?: boolean }
	| { type: 'CLOSE' };

const isTerminal = ({ context }: { context: SceneGenerationJobStreamContextV1 }) =>
	context.status !== null && SCENE_JOB_TERMINAL_STATUSES_V1.has(context.status);

/**
 * Stream state machine. `streaming` admits frames; `closed` is terminal for this job
 * (terminal status reached or server ended the stream) and keeps the last status visible.
 */
export const sceneGenerationJobStreamMachineV1 = setup({
	types: {
		context: {} as SceneGenerationJobStreamContextV1,
		events: {} as SceneGenerationJobStreamEventV1,
		input: {} as { jobId: string; caseId: string; after?: bigint; status?: SceneGenerationJobStatusV1 | null },
	},
	guards: { isTerminal },
	actions: {
		admitFrame: assign(({ context, event }) => {
			if (event.type !== 'FRAME') return {};
			const result = admitSceneGenerationJobEventV1({
				lastEventId: event.lastEventId,
				data: event.data,
				jobId: context.jobId,
				caseId: context.caseId,
				lastSequence: context.lastSequence,
				currentStatus: context.status,
			});
			if ('reason' in result) {
				return { rejected: context.rejected + 1, rejectedReason: result.reason };
			}
			return {
				lastSequence: result.sequence,
				status: result.event.toStatus,
				events: [...context.events, result.event],
				rejectedReason: null,
			};
		}),
		recordControl: assign(({ event }) => {
			if (event.type !== 'CONTROL') return {};
			return { controlCode: parseSceneGenerationJobControlCodeV1(event.name, event.data) };
		}),
	},
}).createMachine({
	id: 'sceneGenerationJobStream',
	context: ({ input }) => ({
		jobId: input.jobId,
		caseId: input.caseId,
		lastSequence: input.after ?? 0n,
		status: input.status ?? null,
		events: [],
		rejected: 0,
		rejectedReason: null,
		controlCode: null,
		refused: false,
	}),
	initial: 'streaming',
	states: {
		streaming: {
			on: {
				FRAME: { actions: 'admitFrame' },
				CONTROL: [
					{ guard: ({ event }) => event.name === 'stream-ended', target: 'closed', actions: 'recordControl' },
					{ target: 'interrupted', actions: 'recordControl' },
				],
				INTERRUPTED: {
					target: 'interrupted',
					actions: assign({ refused: ({ event }) => event.refused === true }),
				},
				CLOSE: 'closed',
			},
			always: { guard: isTerminal, target: 'closed' },
		},
		interrupted: {
			type: 'final',
		},
		closed: {
			type: 'final',
		},
	},
});

export type SceneGenerationJobStreamSnapshotV1 = {
	state: 'streaming' | 'closed' | 'interrupted';
	context: SceneGenerationJobStreamContextV1;
};

/**
 * Open the stream for one job. Returns a disposer that closes the EventSource and stops the actor.
 * `onSnapshot` receives every machine state so Svelte code can project it with $state.
 */
export function openSceneGenerationJobStreamV1(input: {
	caseId: string;
	jobId: string;
	onSnapshot: (snapshot: SceneGenerationJobStreamSnapshotV1) => void;
	eventSourceFactory?: (url: string) => EventSource;
	/** Continue after the last admitted event instead of replaying from the start. */
	resume?: { after: bigint; status: SceneGenerationJobStatusV1 | null };
}): () => void {
	const url = sceneGenerationJobEventsUrlV1(input.caseId, input.jobId, input.resume?.after);
	const actor = createActor(sceneGenerationJobStreamMachineV1, {
		input: { jobId: input.jobId, caseId: input.caseId, after: input.resume?.after, status: input.resume?.status },
	});
	const source = (input.eventSourceFactory ?? ((u: string) => new EventSource(u)))(url);
	let stopped = false;

	const closeSource = () => {
		source.close();
	};
	const emit = () => {
		const snap = actor.getSnapshot();
		const state = snap.value as SceneGenerationJobStreamSnapshotV1['state'];
		input.onSnapshot({ state, context: snap.context });
		if (state !== 'streaming') closeSource();
	};

	actor.subscribe(() => { if (!stopped) emit(); });
	source.addEventListener(SCENE_JOB_EVENT_NAME_V1, (ev) => {
		const message = ev as MessageEvent<string>;
		actor.send({ type: 'FRAME', lastEventId: message.lastEventId, data: message.data });
	});
	source.addEventListener('stream-ended', (ev) => {
		actor.send({ type: 'CONTROL', name: 'stream-ended', data: (ev as MessageEvent<string>).data });
	});
	source.addEventListener('stream-error', (ev) => {
		actor.send({ type: 'CONTROL', name: 'stream-error', data: (ev as MessageEvent<string>).data });
	});
	source.onerror = () => {
		// The source is closed here so the caller's lifecycle decides when to reconnect.
		// readyState 2 (CLOSED) means the browser will not retry this response itself.
		actor.send({ type: 'INTERRUPTED', refused: source.readyState === 2 });
	};

	actor.start();
	emit();
	return () => {
		if (stopped) return;
		stopped = true;
		closeSource();
		if (actor.getSnapshot().status === 'active') actor.send({ type: 'CLOSE' });
		actor.stop();
	};
}
