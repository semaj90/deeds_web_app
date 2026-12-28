import {
	DEFAULT_PERMISSIVE_LONGFORM_MODEL_STACK_V1,
	checkModelLicenseAdmissionV1,
} from '../../../evidence/video/longform-video-speaker-ledger-v1.js';

/**
 * Voice activity detection (VAD) stage, separately versioned.
 *
 * VAD answers only "where is speech-like audio in this source". It never identifies a speaker.
 * Silence or an empty interval list is not a speaker and is not a statement about who spoke.
 * Diarization owns speaker identity and lives in its own stage.
 */

export const VAD_STAGE_NAME_V1 = 'vad' as const;
export const VAD_STAGE_REVISION_V1 = 'atlas.video-vad-stage.v1:r1' as const;
export const VAD_REQUIRED_SAMPLE_RATE_HZ_V1 = 16_000 as const;
export const VAD_REQUIRED_CHANNELS_V1 = 1 as const;

const SOURCE_REVISION_PATTERN_V1 = /^sha256:[0-9a-f]{64}$/;

export type VadStageStatusV1 = 'COMPLETED' | 'SKIPPED_NO_AUDIO' | 'UNAVAILABLE' | 'FAILED';

/** Input to a VAD provider. Audio must already be 16 kHz mono; the provider never resamples silently. */
export type VadInputV1 = {
	readonly sampleRateHz: typeof VAD_REQUIRED_SAMPLE_RATE_HZ_V1;
	readonly channels: typeof VAD_REQUIRED_CHANNELS_V1;
	readonly source:
		| { readonly kind: 'WAV_PATH'; readonly path: string }
		| { readonly kind: 'PCM_S16LE'; readonly samples: Int16Array };
};

/** Raw provider interval, relative to the start of the audio handed to the provider. */
export type VadRawIntervalV1 = { readonly startMs: number; readonly endMs: number };

/** Provider output. A provider that cannot run reports UNAVAILABLE rather than throwing. */
export type VadProviderOutputV1 =
	| { readonly status: 'OK'; readonly intervals: readonly VadRawIntervalV1[] }
	| { readonly status: 'UNAVAILABLE'; readonly reason: string };

export interface VadProviderV1 {
	readonly providerId: string;
	readonly modelId: string;
	readonly providerRevision: string;
	detectSpeech(input: VadInputV1): Promise<VadProviderOutputV1>;
}

/** A merged, clamped, sorted speech interval in source-relative milliseconds. */
export type VadSpeechIntervalV1 = { readonly startMs: number; readonly endMs: number };

export type VadStageResultV1 = {
	readonly stage: typeof VAD_STAGE_NAME_V1;
	readonly stageRevision: typeof VAD_STAGE_REVISION_V1;
	readonly status: VadStageStatusV1;
	readonly sourceRevision: string;
	readonly providerId: string;
	readonly modelId: string;
	readonly providerRevision: string;
	readonly mediaDurationMs: number;
	/** null for every status except COMPLETED. An empty array on COMPLETED means "no speech found". */
	readonly speechIntervals: readonly VadSpeechIntervalV1[] | null;
	/** Bounded machine reason for SKIPPED_NO_AUDIO, UNAVAILABLE and FAILED. */
	readonly reason?: string;
};

export type VadProviderIdentityV1 = Pick<VadProviderV1, 'providerId' | 'modelId' | 'providerRevision'>;

const MAX_REASON_CHARS_V1 = 180;

function boundedReason(message: string): string {
	return message.slice(0, MAX_REASON_CHARS_V1);
}

function assertValidSourceRevisionV1(sourceRevision: string): void {
	if (!SOURCE_REVISION_PATTERN_V1.test(sourceRevision)) {
		throw new Error('VAD_SOURCE_REVISION_INVALID');
	}
}

function assertValidMediaDurationMsV1(mediaDurationMs: number): void {
	if (!Number.isFinite(mediaDurationMs) || mediaDurationMs <= 0) {
		throw new Error('VAD_MEDIA_DURATION_INVALID');
	}
}

/**
 * Checks that the stage would admit `modelId` for factual evidence, using the shared license
 * registry, and that the registry entry is a VAD-stage model. Returns false otherwise.
 */
export function admitVadModelV1(modelId: string): boolean {
	const admission = checkModelLicenseAdmissionV1({ modelId, purpose: 'factual_evidence' });
	return admission.ok === true && admission.entry.stage === VAD_STAGE_NAME_V1;
}

/**
 * Default provider. It reports UNAVAILABLE and loads no model. The model id is the
 * permissive-stack VAD choice from the shared registry; it is not a runtime claim.
 */
export function createUnavailableVadProviderV1(reason = 'VAD_PROVIDER_NOT_CONFIGURED'): VadProviderV1 {
	return {
		providerId: 'vad-unavailable',
		modelId: DEFAULT_PERMISSIVE_LONGFORM_MODEL_STACK_V1.vad,
		providerRevision: 'vad-unavailable:r1',
		async detectSpeech() {
			return { status: 'UNAVAILABLE', reason: boundedReason(reason) };
		},
	};
}

/**
 * Turns a provider output into a stage result. Pure: no I/O.
 * - Invalid interval data (non-finite, negative, or inverted) fails the whole stage.
 * - Intervals are clamped to [0, mediaDurationMs], sorted, and overlapping or touching
 *   intervals are merged. Intervals that are empty after clamping are dropped.
 */
export function normalizeVadProviderOutputV1(input: {
	readonly sourceRevision: string;
	readonly mediaDurationMs: number;
	readonly provider: VadProviderIdentityV1;
	readonly output: VadProviderOutputV1;
}): VadStageResultV1 {
	assertValidSourceRevisionV1(input.sourceRevision);
	assertValidMediaDurationMsV1(input.mediaDurationMs);
	const base = {
		stage: VAD_STAGE_NAME_V1,
		stageRevision: VAD_STAGE_REVISION_V1,
		sourceRevision: input.sourceRevision,
		providerId: input.provider.providerId,
		modelId: input.provider.modelId,
		providerRevision: input.provider.providerRevision,
		mediaDurationMs: input.mediaDurationMs,
	} as const;

	const output = input.output as unknown;
	if (typeof output !== 'object' || output === null || !('status' in output)) {
		return { ...base, status: 'FAILED', speechIntervals: null, reason: 'VAD_PROVIDER_OUTPUT_MALFORMED' };
	}
	if (output.status === 'UNAVAILABLE') {
		const reason = 'reason' in output && typeof output.reason === 'string' ? output.reason : 'VAD_PROVIDER_UNAVAILABLE';
		return { ...base, status: 'UNAVAILABLE', speechIntervals: null, reason: boundedReason(reason) };
	}
	if (output.status !== 'OK' || !('intervals' in output) || !Array.isArray(output.intervals)) {
		return { ...base, status: 'FAILED', speechIntervals: null, reason: 'VAD_PROVIDER_OUTPUT_MALFORMED' };
	}

	const clamped: VadSpeechIntervalV1[] = [];
	for (const raw of output.intervals as unknown[]) {
		const interval = raw as { startMs?: unknown; endMs?: unknown } | null;
		const startMs = interval?.startMs;
		const endMs = interval?.endMs;
		if (
			typeof startMs !== 'number' ||
			typeof endMs !== 'number' ||
			!Number.isFinite(startMs) ||
			!Number.isFinite(endMs) ||
			startMs < 0 ||
			endMs < 0 ||
			endMs < startMs
		) {
			return { ...base, status: 'FAILED', speechIntervals: null, reason: 'VAD_INTERVAL_INVALID' };
		}
		const start = Math.min(startMs, input.mediaDurationMs);
		const end = Math.min(endMs, input.mediaDurationMs);
		if (end > start) clamped.push({ startMs: start, endMs: end });
	}

	clamped.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
	const merged: VadSpeechIntervalV1[] = [];
	for (const interval of clamped) {
		const last = merged[merged.length - 1];
		if (last && interval.startMs <= last.endMs) {
			merged[merged.length - 1] = { startMs: last.startMs, endMs: Math.max(last.endMs, interval.endMs) };
		} else {
			merged.push({ startMs: interval.startMs, endMs: interval.endMs });
		}
	}

	return { ...base, status: 'COMPLETED', speechIntervals: merged };
}

/**
 * Runs the VAD stage for one source. No audio stream means SKIPPED_NO_AUDIO and the provider is
 * not called. A provider that throws becomes FAILED with a bounded reason.
 */
export async function runVadStageV1(input: {
	readonly sourceRevision: string;
	readonly mediaDurationMs: number;
	readonly hasAudioStream: boolean;
	readonly audio: VadInputV1 | null;
	readonly provider: VadProviderV1;
}): Promise<VadStageResultV1> {
	assertValidSourceRevisionV1(input.sourceRevision);
	assertValidMediaDurationMsV1(input.mediaDurationMs);
	const identity = {
		providerId: input.provider.providerId,
		modelId: input.provider.modelId,
		providerRevision: input.provider.providerRevision,
	};
	const base = {
		stage: VAD_STAGE_NAME_V1,
		stageRevision: VAD_STAGE_REVISION_V1,
		sourceRevision: input.sourceRevision,
		...identity,
		mediaDurationMs: input.mediaDurationMs,
	} as const;

	if (!input.hasAudioStream) {
		return { ...base, status: 'SKIPPED_NO_AUDIO', speechIntervals: null, reason: 'NO_AUDIO_STREAM' };
	}
	if (!input.audio) {
		return { ...base, status: 'FAILED', speechIntervals: null, reason: 'VAD_INPUT_MISSING' };
	}
	if (!admitVadModelV1(input.provider.modelId)) {
		return { ...base, status: 'UNAVAILABLE', speechIntervals: null, reason: 'VAD_MODEL_NOT_LICENSE_ADMITTED' };
	}

	let output: VadProviderOutputV1;
	try {
		output = await input.provider.detectSpeech(input.audio);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { ...base, status: 'FAILED', speechIntervals: null, reason: boundedReason(message) };
	}
	return normalizeVadProviderOutputV1({
		sourceRevision: input.sourceRevision,
		mediaDurationMs: input.mediaDurationMs,
		provider: identity,
		output,
	});
}
