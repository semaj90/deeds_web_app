/**
 * Per-request resourceBudget enforcement (task 4.8, partial): candidates, response bytes, deadline.
 * Graph hops are not checked: no response field reports them.
 */
import { describe, expect, it } from 'vitest';
import { withRequestDeadline } from './atlas-kernel-worker-host.js';

describe('withRequestDeadline', () => {
	it('aborts the handler signal and rejects when the request deadline passes', async () => {
		let seen: AbortSignal | undefined;
		await expect(
			withRequestDeadline(new AbortController().signal, 10, (signal) => {
				seen = signal;
				return new Promise<never>(() => {});
			}),
		).rejects.toThrow('KERNEL_REQUEST_DEADLINE_EXCEEDED');
		expect(seen?.aborted).toBe(true);
	});

	it('returns a result that arrives in time and still follows the parent abort', async () => {
		const parent = new AbortController();
		let seen: AbortSignal | undefined;
		await expect(
			withRequestDeadline(parent.signal, 1_000, async (signal) => {
				seen = signal;
				return 'ok';
			}),
		).resolves.toBe('ok');
		expect(seen?.aborted).toBe(false);
		parent.abort();
		expect(seen?.aborted).toBe(true);
	});
});
