import { describe, expect, it } from 'vitest';
import { createActor, SimulatedClock } from 'xstate';
import { jobStreamLifecycleMachineV1, jobStreamSeedV1Schema } from './job-stream-lifecycle-v1';

const seed = { jobId: 'be9750e3-088d-4995-82aa-bc7b7a4ece47', lastSequence: '2', terminal: false };

function start() {
	const clock = new SimulatedClock();
	const actor = createActor(jobStreamLifecycleMachineV1, { input: { seed, random: () => 0.5 }, clock }).start();
	return { actor, clock, state: () => JSON.stringify(actor.getSnapshot().value) };
}

describe('job stream lifecycle', () => {
	it('backs off between drops and polls after the fifth', () => {
		const { actor, clock, state } = start();
		for (let i = 1; i < 5; i++) {
			actor.send({ type: 'DROP' });
			expect(state()).toBe('"dropped"');
			clock.increment(30_000);
			expect(state()).toBe('"connecting"');
		}
		actor.send({ type: 'DROP' });
		expect(state()).toBe('{"polling":"requesting"}');
	});

	it('resets the drop count only for newer progress', () => {
		const { actor, clock } = start();
		actor.send({ type: 'DROP' });
		clock.increment(30_000);
		actor.send({ type: 'PROGRESS', sequence: 2n });
		expect(actor.getSnapshot().context.drops).toBe(1);
		actor.send({ type: 'PROGRESS', sequence: 3n });
		expect(actor.getSnapshot().context).toMatchObject({ drops: 0, lastSequence: 3n });
	});

	it.each([401, 403, 404])('ends as denied when the status check returns %i', (httpStatus) => {
		const { actor, state } = start();
		actor.send({ type: 'REFUSED' });
		actor.send({ type: 'POLL_FAILED', httpStatus });
		expect(state()).toBe('"denied"');
	});

	it('stops polling at the cap', () => {
		const { actor, clock, state } = start();
		actor.send({ type: 'REFUSED' });
		for (let i = 0; i < 60; i++) {
			actor.send({ type: 'POLL_FAILED', httpStatus: 503 });
			clock.increment(5000);
		}
		expect(state()).toBe('"unavailable"');
	});

	it('treats a revision mismatch as final and ignores later drops', () => {
		const { actor, clock, state } = start();
		actor.send({ type: 'REVISION_MISMATCH' });
		actor.send({ type: 'DROP' });
		clock.increment(60_000);
		expect(state()).toBe('"stale"');
	});

	it('rejects a page-load seed with extra or malformed fields', () => {
		expect(jobStreamSeedV1Schema.safeParse(seed).success).toBe(true);
		expect(jobStreamSeedV1Schema.safeParse({ ...seed, lastSequence: '-1' }).success).toBe(false);
		expect(jobStreamSeedV1Schema.safeParse({ ...seed, caseId: 'x' }).success).toBe(false);
	});

	// Page-load and RPC rows still to prove against real routes.
	it.todo('page load seeds the cursor and the client resumes with ?after=');
	it.todo('a signed-out request gets 401 with real authentication');
	it.todo("another user's case gets 404 with real authentication");
	it.todo('hydration does not open a stream for a terminal job');
});
