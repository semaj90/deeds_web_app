import { z } from 'zod';
import { checkModelLicenseAdmissionV1 } from '../../../evidence/video/longform-video-speaker-ledger-v1.js';

/**
 * Pure scaffold for diarization turns and word-to-speaker alignment (tasks 5.8, 5.9).
 * No model is loaded here, no I/O, no persistence. The provider is injected.
 */

/** Anonymous cluster IDs only (spk_01 ... spk_9999). Names and free text fail this pattern. */
export const ANONYMOUS_SPEAKER_CLUSTER_ID_RE = /^spk_[0-9]{2,4}$/;

/** A word is attributed only when one speaker covers at least this fraction of it. */
export const WORD_MOST_COVERAGE_FRACTION = 0.5;
/** Any other speaker covering at least this fraction makes the attribution ambiguous. */
export const WORD_SUBSTANTIAL_COVERAGE_FRACTION = 0.25;

const SHA256_RE = /^[a-f0-9]{64}$/i;
const SOURCE_REVISION_RE = /^sha256:[a-f0-9]{64}$/i;

export const DiarizationTurnV1Schema = z
	.object({
		speakerId: z.string().regex(ANONYMOUS_SPEAKER_CLUSTER_ID_RE),
		startMs: z.number().int().nonnegative(),
		endMs: z.number().int().nonnegative()
	})
	.strict()
	.refine((t) => t.startMs < t.endMs, { message: 'TURN_START_MUST_PRECEDE_END' });

export type DiarizationTurnV1 = z.infer<typeof DiarizationTurnV1Schema>;

export interface DiarizationRequestV1 {
	sourceSha256: string;
	durationMs: number;
}

export type DiarizationProviderResultV1 =
	| { status: 'OK'; turns: DiarizationTurnV1[] }
	| { status: 'UNAVAILABLE'; reason: string };

export interface DiarizationProviderV1 {
	readonly modelId: string;
	readonly artifactSha256: string;
	readonly diarizerRevision: string;
	diarize(request: DiarizationRequestV1): Promise<DiarizationProviderResultV1>;
}

export type DiarizationAdmissionReasonV1 =
	| 'MODEL_NOT_LICENSE_ADMITTED'
	| 'MODEL_STAGE_NOT_DIARIZATION'
	| 'ARTIFACT_SHA256_MISSING'
	| 'ARTIFACT_SHA256_MALFORMED'
	| 'EXPECTED_ARTIFACT_PIN_MISSING'
	| 'EXPECTED_ARTIFACT_PIN_MALFORMED'
	| 'ARTIFACT_SHA256_PIN_MISMATCH';

export type DiarizationAdmissionV1 =
	| { status: 'ADMITTED'; modelId: string; artifactSha256: string }
	| { status: 'UNAVAILABLE'; reason: DiarizationAdmissionReasonV1 | string };

/**
 * Admit a diarization provider. Fails closed: admission requires the license gate to admit the
 * model for factual evidence, the model to be registered as a diarization stage, and the artifact
 * SHA-256 to match a caller-supplied expected pin.
 */
export function admitDiarizationProviderV1(input: {
	modelId: string;
	claimedLicense?: Parameters<typeof checkModelLicenseAdmissionV1>[0]['claimedLicense'];
	artifactSha256?: string;
	expectedArtifactSha256?: string;
}): DiarizationAdmissionV1 {
	const license = checkModelLicenseAdmissionV1({
		modelId: input.modelId,
		...(input.claimedLicense ? { claimedLicense: input.claimedLicense } : {}),
		purpose: 'factual_evidence'
	});
	// `=== false` rather than `!`: with `strict: false`, truthiness does not narrow this union.
	if (license.ok === false) {
		return { status: 'UNAVAILABLE', reason: `MODEL_NOT_LICENSE_ADMITTED:${license.reason}` };
	}
	if (license.entry.stage !== 'diarization') {
		return { status: 'UNAVAILABLE', reason: 'MODEL_STAGE_NOT_DIARIZATION' };
	}
	if (!input.artifactSha256) {
		return { status: 'UNAVAILABLE', reason: 'ARTIFACT_SHA256_MISSING' };
	}
	if (!SHA256_RE.test(input.artifactSha256)) {
		return { status: 'UNAVAILABLE', reason: 'ARTIFACT_SHA256_MALFORMED' };
	}
	if (!input.expectedArtifactSha256) {
		return { status: 'UNAVAILABLE', reason: 'EXPECTED_ARTIFACT_PIN_MISSING' };
	}
	if (!SHA256_RE.test(input.expectedArtifactSha256)) {
		return { status: 'UNAVAILABLE', reason: 'EXPECTED_ARTIFACT_PIN_MALFORMED' };
	}
	if (input.artifactSha256.toLowerCase() !== input.expectedArtifactSha256.toLowerCase()) {
		return { status: 'UNAVAILABLE', reason: 'ARTIFACT_SHA256_PIN_MISMATCH' };
	}
	return {
		status: 'ADMITTED',
		modelId: input.modelId,
		artifactSha256: input.artifactSha256.toLowerCase()
	};
}

/** Default provider: always UNAVAILABLE. Used when admission fails or no provider is wired. */
export function createUnavailableDiarizationProviderV1(reason: string): DiarizationProviderV1 {
	return {
		modelId: 'unavailable',
		artifactSha256: '',
		diarizerRevision: 'unavailable',
		async diarize() {
			return { status: 'UNAVAILABLE', reason };
		}
	};
}

/** Returns the injected provider only when admission succeeded; otherwise the UNAVAILABLE default. */
export function resolveDiarizationProviderV1(
	admission: DiarizationAdmissionV1,
	provider: DiarizationProviderV1
): DiarizationProviderV1 {
	if (admission.status !== 'ADMITTED') {
		return createUnavailableDiarizationProviderV1(admission.reason);
	}
	if (provider.modelId !== admission.modelId || provider.artifactSha256 !== admission.artifactSha256) {
		return createUnavailableDiarizationProviderV1('PROVIDER_ADMISSION_IDENTITY_MISMATCH');
	}
	return provider;
}

/**
 * Validate raw provider output. Overlapping turns from different speakers are preserved as-is.
 * Returns the turns sorted by start time; any invalid turn rejects the whole batch.
 */
export function parseDiarizationTurnsV1(
	raw: unknown
): { ok: true; turns: DiarizationTurnV1[] } | { ok: false; reason: string } {
	const parsed = z.array(DiarizationTurnV1Schema).safeParse(raw);
	if (!parsed.success) {
		return { ok: false, reason: 'INVALID_DIARIZATION_TURN' };
	}
	const turns = [...parsed.data].sort(
		(a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.speakerId.localeCompare(b.speakerId)
	);
	return { ok: true, turns };
}

export const TranscriptWordIntervalV1Schema = z
	.object({
		startMs: z.number().int().nonnegative(),
		endMs: z.number().int().nonnegative(),
		text: z.string().trim().min(1)
	})
	.strict()
	.refine((w) => w.startMs < w.endMs, { message: 'WORD_START_MUST_PRECEDE_END' });

export type TranscriptWordIntervalV1 = z.infer<typeof TranscriptWordIntervalV1Schema>;

export type WordAttributionStatusV1 = 'ATTRIBUTED' | 'NEEDS_REVIEW' | 'UNATTRIBUTED';

export interface AlignedWordV1 {
	startMs: number;
	endMs: number;
	text: string;
	speakerId: string | null;
	attribution: WordAttributionStatusV1;
}

export interface DiarizationAlignmentInputV1 {
	sourceRevision: string;
	asrRevision: string;
	alignerRevision: string;
	diarizerRevision: string;
	words: readonly TranscriptWordIntervalV1[];
	turns: readonly DiarizationTurnV1[];
}

export interface DiarizationAlignmentResultV1 {
	status: 'ALIGNED' | 'REJECTED';
	reason?: string;
	sourceRevision: string;
	asrRevision: string;
	alignerRevision: string;
	diarizerRevision: string;
	reviewState: 'UNREVIEWED';
	words: AlignedWordV1[];
	/** Turns are preserved unmerged, so overlapping speakers stay visible to review. */
	turns: DiarizationTurnV1[];
}

function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
	const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const out: Array<[number, number]> = [];
	for (const [s, e] of sorted) {
		const last = out[out.length - 1];
		if (last && s <= last[1]) {
			last[1] = Math.max(last[1], e);
		} else {
			out.push([s, e]);
		}
	}
	return out;
}

/**
 * Align words to speaker turns on the shared source-relative timeline.
 * Coverage per speaker is measured on the union of that speaker's turns, so overlapping turns of
 * the same speaker are not double counted.
 */
export function alignWordsToDiarizationTurnsV1(
	input: DiarizationAlignmentInputV1
): DiarizationAlignmentResultV1 {
	const base = {
		sourceRevision: input.sourceRevision,
		asrRevision: input.asrRevision,
		alignerRevision: input.alignerRevision,
		diarizerRevision: input.diarizerRevision,
		reviewState: 'UNREVIEWED' as const,
		words: [] as AlignedWordV1[],
		turns: [] as DiarizationTurnV1[]
	};

	if (!SOURCE_REVISION_RE.test(input.sourceRevision)) {
		return { ...base, status: 'REJECTED', reason: 'SOURCE_REVISION_MALFORMED' };
	}
	for (const [name, value] of [
		['asrRevision', input.asrRevision],
		['alignerRevision', input.alignerRevision],
		['diarizerRevision', input.diarizerRevision]
	] as const) {
		if (typeof value !== 'string' || value.trim().length === 0) {
			return { ...base, status: 'REJECTED', reason: `${name.toUpperCase()}_MISSING` };
		}
	}

	const turnsParsed = parseDiarizationTurnsV1(input.turns);
	if (turnsParsed.ok === false) {
		return { ...base, status: 'REJECTED', reason: turnsParsed.reason };
	}

	for (const word of input.words) {
		if (!TranscriptWordIntervalV1Schema.safeParse(word).success) {
			return { ...base, status: 'REJECTED', reason: 'INVALID_WORD_INTERVAL' };
		}
	}

	// Group merged turn intervals per speaker.
	const bySpeaker = new Map<string, Array<[number, number]>>();
	for (const turn of turnsParsed.turns) {
		const list = bySpeaker.get(turn.speakerId) ?? [];
		list.push([turn.startMs, turn.endMs]);
		bySpeaker.set(turn.speakerId, list);
	}
	const mergedBySpeaker = [...bySpeaker.entries()].map(
		([speakerId, intervals]) => [speakerId, mergeIntervals(intervals)] as const
	);

	const words: AlignedWordV1[] = input.words.map((word) => {
		const duration = word.endMs - word.startMs;
		const fractions: Array<{ speakerId: string; fraction: number }> = [];
		for (const [speakerId, intervals] of mergedBySpeaker) {
			let covered = 0;
			for (const [s, e] of intervals) {
				const overlap = Math.min(e, word.endMs) - Math.max(s, word.startMs);
				if (overlap > 0) covered += overlap;
			}
			if (covered > 0) fractions.push({ speakerId, fraction: covered / duration });
		}
		const substantial = fractions.filter((f) => f.fraction >= WORD_SUBSTANTIAL_COVERAGE_FRACTION);
		const most = fractions.filter((f) => f.fraction > WORD_MOST_COVERAGE_FRACTION);
		const wordBase = { startMs: word.startMs, endMs: word.endMs, text: word.text.trim() };

		if (substantial.length === 0) {
			return { ...wordBase, speakerId: null, attribution: 'UNATTRIBUTED' };
		}
		if (most.length === 1 && substantial.length === 1) {
			return { ...wordBase, speakerId: most[0]!.speakerId, attribution: 'ATTRIBUTED' };
		}
		// Two or more speakers substantially cover the word, or only partial coverage: review.
		return { ...wordBase, speakerId: null, attribution: 'NEEDS_REVIEW' };
	});

	return { ...base, status: 'ALIGNED', words, turns: turnsParsed.turns };
}
