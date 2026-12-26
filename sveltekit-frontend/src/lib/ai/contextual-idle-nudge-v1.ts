/**
 * Deterministic idle check-in, session-time note, and encouraging prompt helper for the
 * AI contextual chat assistant. Runs 100% locally with zero LLM calls and zero persistence.
 *
 * Future opt-in lane (NOT wired here): local-only WebRTC + OpenCV.js rPPG pulse estimate.
 * - Requires explicit per-session user consent and a clear off switch.
 * - Consumer webcam pulse estimates are noisy wellness cues only — NOT medical advice,
 *   NOT legal evidence, and NOT credibility/stress/deception indicators.
 * - Never persist raw webcam frames, pulse series, biometrics, hiddenThoughts,
 *   chainOfThought, kv_cache, or tensors to any store.
 * - May feed only an ephemeral client-side pacing/motivation cue (e.g., suggest a short break).
 */

export type NudgeTone = 'none' | 'gentle' | 'motivate' | 'break';

export interface ContextualIdleNudgeInputV1 {
	idleMs: number;
	elapsedMs: number;
	hmmState?: string;
	queueDepth?: number;
	maxIdleBeforeGentleMs?: number;
	maxIdleBeforeMotivateMs?: number;
	sessionBreakMs?: number;
}

export interface ContextualIdleNudgeV1 {
	shouldPrompt: boolean;
	tone: NudgeTone;
	message: string | null;
	elapsedLabel: string;
	idleSeconds: number;
	queueDepth: number;
	selfPromptEligible: false | true;
	canonicalAuthority: false;
	persisted: false;
}

export const DEFAULT_GENTLE_IDLE_MS = 90_000;
export const DEFAULT_MOTIVATE_IDLE_MS = 240_000;
export const DEFAULT_SESSION_BREAK_MS = 45 * 60_000;

export function formatElapsedLabelV1(elapsedMs: number): string {
	const safe = Math.max(0, Math.floor(Number.isFinite(elapsedMs) ? elapsedMs : 0));
	const totalSec = Math.floor(safe / 1000);
	const mins = Math.floor(totalSec / 60);
	const secs = totalSec % 60;
	if (mins >= 60) {
		const hrs = Math.floor(mins / 60);
		return `${hrs}h ${mins % 60}m`;
	}
	return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function buildContextualIdleNudgeV1(input: ContextualIdleNudgeInputV1): ContextualIdleNudgeV1 {
	const idleMs = Math.max(0, Number.isFinite(input.idleMs) ? input.idleMs : 0);
	const elapsedMs = Math.max(0, Number.isFinite(input.elapsedMs) ? input.elapsedMs : 0);
	const queueDepth = Math.max(0, Math.floor(Number.isFinite(input.queueDepth ?? 0) ? (input.queueDepth ?? 0) : 0));
	const gentleMs = input.maxIdleBeforeGentleMs ?? DEFAULT_GENTLE_IDLE_MS;
	const motivateMs = input.maxIdleBeforeMotivateMs ?? DEFAULT_MOTIVATE_IDLE_MS;
	const breakMs = input.sessionBreakMs ?? DEFAULT_SESSION_BREAK_MS;
	const elapsedLabel = formatElapsedLabelV1(elapsedMs);
	const idleSeconds = Math.floor(idleMs / 1000);
	const state = (input.hmmState ?? '').trim();

	if (elapsedMs >= breakMs && idleMs >= gentleMs) {
		return {
			shouldPrompt: true,
			tone: 'break',
			message: `You've been working for ${elapsedLabel} — great focus! Take a quick stretch or water break, then pick right back up.`,
			elapsedLabel,
			idleSeconds,
			queueDepth,
			selfPromptEligible: true,
			canonicalAuthority: false,
			persisted: false,
		};
	}

	if (idleMs >= motivateMs) {
		const queueNote = queueDepth > 0 ? ` (${queueDepth} item${queueDepth === 1 ? '' : 's'} waiting in queue)` : '';
		const stateNote = state ? ` [${state}]` : '';
		return {
			shouldPrompt: true,
			tone: 'motivate',
			message: `Still with you (${elapsedLabel} in session)${stateNote}${queueNote}. Ready for the next step whenever you are!`,
			elapsedLabel,
			idleSeconds,
			queueDepth,
			selfPromptEligible: true,
			canonicalAuthority: false,
			persisted: false,
		};
	}

	if (idleMs >= gentleMs) {
		const queueNote = queueDepth > 0 ? ` ${queueDepth} queued item${queueDepth === 1 ? ' is' : 's are'} ready.` : '';
		return {
			shouldPrompt: true,
			tone: 'gentle',
			message: `Session time: ${elapsedLabel}.${queueNote} Want a quick summary or suggested next action?`,
			elapsedLabel,
			idleSeconds,
			queueDepth,
			selfPromptEligible: true,
			canonicalAuthority: false,
			persisted: false,
		};
	}

	return {
		shouldPrompt: false,
		tone: 'none',
		message: null,
		elapsedLabel,
		idleSeconds,
		queueDepth,
		selfPromptEligible: false,
		canonicalAuthority: false,
		persisted: false,
	};
}
