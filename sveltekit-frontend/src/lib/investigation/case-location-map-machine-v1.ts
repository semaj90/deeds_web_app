import { assign, fromPromise, setup } from 'xstate';
import type { MapEvidence, MapObservation } from './case-location-map-v1';

type Data = { observations: MapObservation[]; evidence: MapEvidence[]; available: boolean };
type Write = { path: string; body: unknown; done: string };

async function load(caseId: string): Promise<Data> {
	const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/location-observations`);
	const data = (await response.json()) as Data;
	if (!response.ok) throw new Error(response.status === 404 ? 'Case not found.' : 'The case map is unavailable.');
	return data;
}

async function post(caseId: string, { path, body }: Write) {
	const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/location-observations${path}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
	const data = (await response.json()) as { error?: string; duplicate?: boolean };
	if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
	return data;
}

export const caseLocationMapMachine = setup({
	types: {
		context: {} as { caseId: string; data: Data; notice: string; write: Write | null },
		input: {} as { caseId: string },
		events: {} as ({ type: 'WRITE' } & Write) | { type: 'RELOAD' }
	},
	actors: {
		load: fromPromise(({ input }: { input: { caseId: string } }) => load(input.caseId)),
		post: fromPromise(({ input }: { input: { caseId: string; write: Write } }) => post(input.caseId, input.write))
	}
}).createMachine({
	context: ({ input }) => ({ caseId: input.caseId, data: { observations: [], evidence: [], available: false }, notice: '', write: null }),
	initial: 'loading',
	states: {
		loading: {
			invoke: {
				src: 'load',
				input: ({ context }) => ({ caseId: context.caseId }),
				onDone: {
					target: 'ready',
					actions: assign(({ context, event }) => ({
						data: event.output,
						notice: event.output.available ? context.notice : 'The case map is unavailable.'
					}))
				},
				onError: { target: 'ready', actions: assign({ notice: ({ event }) => (event.error as Error).message }) }
			}
		},
		ready: {
			on: {
				RELOAD: 'loading',
				WRITE: { target: 'saving', actions: assign(({ event }) => ({ write: { path: event.path, body: event.body, done: event.done }, notice: '' })) }
			}
		},
		saving: {
			invoke: {
				src: 'post',
				input: ({ context }) => ({ caseId: context.caseId, write: context.write! }),
				onDone: {
					target: 'loading',
					actions: assign({ notice: ({ context, event }) => (event.output.duplicate ? 'Already recorded.' : context.write!.done) })
				},
				onError: { target: 'ready', actions: assign({ notice: ({ event }) => `Not saved: ${(event.error as Error).message}` }) }
			}
		}
	}
});
