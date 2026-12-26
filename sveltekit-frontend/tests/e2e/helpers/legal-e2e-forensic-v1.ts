/**
 * LEGAL-E2E-03: Shared Playwright forensic capture & RAM/health guard helper.
 *
 * Captures `console`, `pageerror`, `request`, `response >= 400`, and `requestfailed`
 * per journey without mutating any database or live state. Failed steps are recorded
 * as explicit `{ value: null, reason }` entries (never silently dropped).
 */
import os from 'node:os';

export interface ForensicStepResult<T = unknown> {
	step: string;
	ok: boolean;
	value: T | null;
	reason: string | null;
	durationMs: number;
}

export interface ForensicJourneyReportV1 {
	schema: 'atlas.legal-e2e-03-forensic-report.v1';
	journeyId: string;
	consoleErrors: string[];
	pageErrors: string[];
	requestsCount: number;
	httpFailures: Array<{ url: string; status: number; method: string }>;
	requestFailures: Array<{ url: string; failure: string; method: string }>;
	steps: ForensicStepResult[];
	ramGuard: {
		freeBytes: number;
		minRequiredBytes: number;
		ok: boolean;
	};
}

export interface MinimalPageLike {
	on(event: string, listener: (...args: any[]) => void): unknown;
}

export const DEFAULT_MIN_FREE_RAM_BYTES_V1 = 512 * 1024 * 1024; // 512 MiB

export function checkRamGuardV1(minRequiredBytes = DEFAULT_MIN_FREE_RAM_BYTES_V1): {
	freeBytes: number;
	minRequiredBytes: number;
	ok: boolean;
} {
	const freeBytes = os.freemem();
	return { freeBytes, minRequiredBytes, ok: freeBytes >= minRequiredBytes };
}

export async function checkServerHealthGuardV1(
	healthUrl: string,
	timeoutMs = 5_000,
): Promise<{ ok: boolean; status: number | null; reason: string | null }> {
	try {
		const res = await fetch(healthUrl, { signal: AbortSignal.timeout(timeoutMs) });
		return { ok: res.ok, status: res.status, reason: res.ok ? null : `HTTP_${res.status}` };
	} catch (err) {
		return {
			ok: false,
			status: null,
			reason: err instanceof Error ? err.message : String(err),
		};
	}
}

export function attachForensicCaptureV1(
	page: MinimalPageLike,
	journeyId: string,
	options?: { minFreeRamBytes?: number },
): {
	report: ForensicJourneyReportV1;
	runStep: <T>(step: string, fn: () => Promise<T>) => Promise<ForensicStepResult<T>>;
} {
	const report: ForensicJourneyReportV1 = {
		schema: 'atlas.legal-e2e-03-forensic-report.v1',
		journeyId,
		consoleErrors: [],
		pageErrors: [],
		requestsCount: 0,
		httpFailures: [],
		requestFailures: [],
		steps: [],
		ramGuard: checkRamGuardV1(options?.minFreeRamBytes),
	};

	page.on('console', (msg: { type: () => string; text: () => string }) => {
		if (msg.type() === 'error') report.consoleErrors.push(msg.text());
	});
	page.on('pageerror', (err: { message?: string }) => {
		report.pageErrors.push(err?.message ?? String(err));
	});
	page.on('request', () => {
		report.requestsCount += 1;
	});
	page.on('response', (res: { status: () => number; url: () => string; request: () => { method: () => string } }) => {
		const status = res.status();
		if (status >= 400) {
			report.httpFailures.push({ url: res.url(), status, method: res.request().method() });
		}
	});
	page.on('requestfailed', (req: { url: () => string; method: () => string; failure: () => { errorText?: string } | null }) => {
		report.requestFailures.push({
			url: req.url(),
			method: req.method(),
			failure: req.failure()?.errorText ?? 'UNKNOWN_FAILURE',
		});
	});

	async function runStep<T>(step: string, fn: () => Promise<T>): Promise<ForensicStepResult<T>> {
		const t0 = Date.now();
		try {
			const value = await fn();
			const entry: ForensicStepResult<T> = {
				step,
				ok: true,
				value,
				reason: null,
				durationMs: Date.now() - t0,
			};
			report.steps.push(entry);
			return entry;
		} catch (err) {
			const reason = err instanceof Error ? err.message : String(err);
			const entry: ForensicStepResult<T> = {
				step,
				ok: false,
				value: null,
				reason,
				durationMs: Date.now() - t0,
			};
			report.steps.push(entry);
			return entry;
		}
	}

	return { report, runStep };
}
