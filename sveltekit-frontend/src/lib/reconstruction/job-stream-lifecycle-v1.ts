/**
 * Lifecycle for a job progress stream (used by SceneGenerationJobPanel).
 * The machine owns timing and terminal states only. The caller opens the EventSource in
 * `connecting`, performs one status GET per `polling.requesting`, and reports the results.
 * EventSource hides HTTP status, so a refused connection goes to polling and the GET
 * tells denial apart from an outage.
 */
import { assign, setup } from 'xstate';
import { z } from 'zod';
import { reconnectDelayMs } from '$lib/utils/reconnect-backoff';

export const JOB_STREAM_LIMITS_V1 = { maxDrops: 5, maxPolls: 60, pollIntervalMs: 5000 } as const;

/** Page-load seed. The cursor is a decimal string so it survives any serializer. */
export const jobStreamSeedV1Schema = z
	.object({
		jobId: z.string().uuid(),
		lastSequence: z.string().regex(/^\d{1,19}$/),
		terminal: z.boolean(),
	})
	.strict();
export type JobStreamSeedV1 = z.infer<typeof jobStreamSeedV1Schema>;

export type JobStreamLifecycleEventV1 =
	| { type: 'OPENED' }
	| { type: 'PROGRESS'; sequence: bigint }
	| { type: 'TERMINAL' }
	| { type: 'DROP' }
	| { type: 'REFUSED' }
	| { type: 'UNSUPPORTED' }
	| { type: 'REVISION_MISMATCH' }
	| { type: 'POLL_RESULT'; terminal: boolean }
	| { type: 'POLL_FAILED'; httpStatus?: number }
	| { type: 'CLOSE' };

type Context = { lastSequence: bigint; drops: number; polls: number; random: () => number };

export const jobStreamLifecycleMachineV1 = setup({
	types: {
		context: {} as Context,
		events: {} as JobStreamLifecycleEventV1,
		input: {} as { seed: JobStreamSeedV1; random?: () => number },
	},
	delays: {
		backoff: ({ context }) => reconnectDelayMs(context.drops - 1, { random: context.random }),
		pollInterval: JOB_STREAM_LIMITS_V1.pollIntervalMs,
	},
}).createMachine({
	id: 'jobStreamLifecycle',
	context: ({ input }) => ({
		lastSequence: BigInt(input.seed.lastSequence),
		drops: 0,
		polls: 0,
		random: input.random ?? Math.random,
	}),
	initial: 'connecting',
	on: {
		CLOSE: '.closed',
		TERMINAL: '.completed',
		REVISION_MISMATCH: '.stale',
		PROGRESS: {
			guard: ({ context, event }) => event.sequence > context.lastSequence,
			actions: assign(({ event }) => ({ lastSequence: event.sequence, drops: 0 })),
		},
	},
	states: {
		connecting: {
			on: {
				OPENED: 'streaming',
				DROP: { target: 'dropped', actions: assign({ drops: ({ context }) => context.drops + 1 }) },
				REFUSED: 'polling',
				// No EventSource at all: the status was just read, so wait one interval first.
				UNSUPPORTED: 'polling.waiting',
			},
		},
		streaming: {
			on: {
				DROP: { target: 'dropped', actions: assign({ drops: ({ context }) => context.drops + 1 }) },
				REFUSED: 'polling',
			},
		},
		dropped: {
			always: { guard: ({ context }) => context.drops >= JOB_STREAM_LIMITS_V1.maxDrops, target: 'polling' },
			after: { backoff: 'connecting' },
		},
		polling: {
			initial: 'requesting',
			states: {
				requesting: {
					on: {
						POLL_RESULT: [
							{ guard: ({ event }) => event.terminal, target: '#jobStreamLifecycle.completed' },
							{ target: 'waiting' },
						],
						POLL_FAILED: [
							{
								guard: ({ event }) => [401, 403, 404].includes(event.httpStatus ?? 0),
								target: '#jobStreamLifecycle.denied',
							},
							{ target: 'waiting' },
						],
					},
					exit: assign({ polls: ({ context }) => context.polls + 1 }),
				},
				waiting: {
					always: {
						guard: ({ context }) => context.polls >= JOB_STREAM_LIMITS_V1.maxPolls,
						target: '#jobStreamLifecycle.unavailable',
					},
					after: { pollInterval: 'requesting' },
				},
			},
		},
		completed: { type: 'final' },
		stale: { type: 'final' },
		denied: { type: 'final' },
		unavailable: { type: 'final' },
		closed: { type: 'final' },
	},
});
