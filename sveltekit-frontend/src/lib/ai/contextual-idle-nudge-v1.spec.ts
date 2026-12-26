// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	buildContextualIdleNudgeV1,
	DEFAULT_GENTLE_IDLE_MS,
	DEFAULT_MOTIVATE_IDLE_MS,
	DEFAULT_SESSION_BREAK_MS,
	formatElapsedLabelV1,
} from './contextual-idle-nudge-v1.js';

describe('contextual-idle-nudge-v1', () => {
	it('formats elapsed duration cleanly across seconds, minutes, and hours', () => {
		expect(formatElapsedLabelV1(0)).toBe('0m 00s');
		expect(formatElapsedLabelV1(65_000)).toBe('1m 05s');
		expect(formatElapsedLabelV1(3_720_000)).toBe('1h 2m');
		expect(formatElapsedLabelV1(-5000)).toBe('0m 00s');
	});

	it('returns no prompt while user is active', () => {
		const r = buildContextualIdleNudgeV1({ idleMs: 10_000, elapsedMs: 120_000, queueDepth: 2 });
		expect(r.shouldPrompt).toBe(false);
		expect(r.tone).toBe('none');
		expect(r.message).toBeNull();
		expect(r.canonicalAuthority).toBe(false);
		expect(r.persisted).toBe(false);
	});

	it('emits a gentle check-in with queue count and session time', () => {
		const r = buildContextualIdleNudgeV1({
			idleMs: DEFAULT_GENTLE_IDLE_MS,
			elapsedMs: 185_000,
			queueDepth: 3,
		});
		expect(r.shouldPrompt).toBe(true);
		expect(r.tone).toBe('gentle');
		expect(r.message).toContain('3m 05s');
		expect(r.message).toContain('3 queued items');
	});

	it('emits a motivating self-prompt after extended idle with HMM state', () => {
		const r = buildContextualIdleNudgeV1({
			idleMs: DEFAULT_MOTIVATE_IDLE_MS,
			elapsedMs: 600_000,
			hmmState: 'Analyzing',
			queueDepth: 1,
		});
		expect(r.shouldPrompt).toBe(true);
		expect(r.tone).toBe('motivate');
		expect(r.message).toContain('[Analyzing]');
		expect(r.message).toContain('1 item waiting in queue');
		expect(r.selfPromptEligible).toBe(true);
	});

	it('suggests a break after long session plus idle threshold', () => {
		const r = buildContextualIdleNudgeV1({
			idleMs: DEFAULT_GENTLE_IDLE_MS + 1000,
			elapsedMs: DEFAULT_SESSION_BREAK_MS,
		});
		expect(r.shouldPrompt).toBe(true);
		expect(r.tone).toBe('break');
		expect(r.message).toContain('stretch or water break');
	});
});
