import assert from 'node:assert/strict';
import test from 'node:test';
import { waitForExistingTraceMcpV1 } from './trace-mcp-readiness-v1.mjs';

test('waits for an occupied TRACE listener whose dependencies are starting', async () => {
	let now = 0;
	let probes = 0;
	const result = await waitForExistingTraceMcpV1(async () => (++probes < 3 ? 'not-ready' : 'ready'), {
		timeoutMs: 2_000,
		intervalMs: 500,
		now: () => now,
		sleep: async (ms) => { now += ms; },
	});

	assert.deepEqual(result, { status: 'ready', waitedMs: 1_000 });
	assert.equal(probes, 3);
});

test('times out without authorizing a listener replacement', async () => {
	let now = 0;
	const result = await waitForExistingTraceMcpV1(async () => 'not-ready', {
		timeoutMs: 1_000,
		intervalMs: 400,
		now: () => now,
		sleep: async (ms) => { now += ms; },
	});

	assert.deepEqual(result, { status: 'timed-out', lastState: 'not-ready', waitedMs: 1_000 });
});
