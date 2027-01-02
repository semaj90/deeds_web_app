/** Bounded wait for an existing TRACE MCP listener to finish startup. */
export async function waitForExistingTraceMcpV1(probe, options = {}) {
	const timeoutMs = options.timeoutMs ?? 20_000;
	const intervalMs = options.intervalMs ?? 500;
	const now = options.now ?? Date.now;
	const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	const startedAt = now();
	let lastState = 'not-ready';

	while (true) {
		lastState = await probe();
		if (lastState === 'ready') return { status: 'ready', waitedMs: now() - startedAt };

		const remainingMs = timeoutMs - (now() - startedAt);
		if (remainingMs <= 0) return { status: 'timed-out', lastState, waitedMs: now() - startedAt };
		await sleep(Math.min(intervalMs, remainingMs));
	}
}
