// XState v5 owner of the roaming-game UI: moves, reset, load and save.
import { assign, fromPromise, setup } from 'xstate';
import type { FictionalRoamActionV1, FictionalRoamRunV1 } from './fictional-roam-game-v1.js';

export type SavedRoamRunV1 = FictionalRoamRunV1 & {
	id: string;
	turns: number;
	caught: boolean;
	createdAt: string;
};
export type RoamHistoryV1 = { runs: SavedRoamRunV1[]; playersToday: number | null; available: boolean };

type Context = FictionalRoamRunV1 & RoamHistoryV1 & { notice: string };
type Event =
	| { type: 'MOVE'; action: FictionalRoamActionV1 }
	| { type: 'RESET' }
	| { type: 'LOAD'; run: FictionalRoamRunV1 }
	| { type: 'SAVE' };

export const fictionalRoamMachineV1 = setup({
	types: { context: {} as Context, events: {} as Event },
	actors: {
		history: fromPromise<RoamHistoryV1>(async () => {
			throw new Error('provide history actor');
		}),
		save: fromPromise<{ created: boolean }, FictionalRoamRunV1>(async () => {
			throw new Error('provide save actor');
		})
	}
}).createMachine({
	context: { seed: 1, actions: [], runs: [], playersToday: null, available: true, notice: '' },
	initial: 'refreshing',
	on: {
		MOVE: {
			guard: ({ context }) => context.actions.length < 200,
			actions: assign({ actions: ({ context, event }) => [...context.actions, event.action], notice: '' })
		},
		RESET: { actions: assign({ seed: ({ context }) => context.seed + 1, actions: [], notice: '' }) },
		LOAD: {
			actions: assign(({ event }) => ({
				seed: event.run.seed,
				actions: [...event.run.actions],
				notice: 'Loaded saved run'
			}))
		}
	},
	states: {
		refreshing: {
			on: { SAVE: 'saving' },
			invoke: {
				src: 'history',
				onDone: { target: 'ready', actions: assign(({ event }) => event.output) },
				onError: { target: 'ready', actions: assign({ available: false }) }
			}
		},
		ready: { on: { SAVE: 'saving' } },
		saving: {
			invoke: {
				src: 'save',
				input: ({ context }) => ({ seed: context.seed, actions: [...context.actions] }),
				onDone: {
					target: 'refreshing',
					actions: assign({ notice: ({ event }) => (event.output.created ? 'Run saved' : 'Already saved') })
				},
				onError: { target: 'ready', actions: assign({ notice: ({ event }) => `Save failed (${event.error instanceof Error ? event.error.message : 'unknown error'})` }) }
			}
		}
	}
});
