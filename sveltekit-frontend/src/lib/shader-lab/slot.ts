export type Running = { dispose: () => void };
export type Start = (signal: AbortSignal) => Running | Promise<Running>;

/**
 * Holds at most one live renderer. A new run() or stop() disposes the current one and
 * aborts any start still loading; a start that resolves late is disposed at once.
 */
export function createRendererSlot() {
	let pending: AbortController | null = null;
	let running: Running | null = null;

	function stop() {
		pending?.abort();
		pending = null;
		const old = running;
		running = null;
		old?.dispose();
	}

	async function run(start: Start): Promise<'live' | 'stale'> {
		stop();
		const mine = (pending = new AbortController());
		try {
			const started = await start(mine.signal);
			if (mine.signal.aborted) {
				started.dispose();
				return 'stale';
			}
			running = started;
			return 'live';
		} catch (error) {
			// A failure from a superseded start is not the user's problem.
			if (mine.signal.aborted) return 'stale';
			throw error;
		}
	}

	return { run, stop };
}
