import { describe, expect, it, vi } from 'vitest';
import {
	VAD_STAGE_REVISION_V1,
	admitVadModelV1,
	createUnavailableVadProviderV1,
	normalizeVadProviderOutputV1,
	runVadStageV1,
	type VadInputV1,
	type VadProviderV1,
} from './vad-stage-v1.js';

const SOURCE_REVISION = `sha256:${'a'.repeat(64)}`;
const DURATION_MS = 10_000;
const WAV_INPUT: VadInputV1 = {
	sampleRateHz: 16_000,
	channels: 1,
	source: { kind: 'WAV_PATH', path: '/scratch/audio.wav' },
};

const IDENTITY = {
	providerId: 'test-vad',
	modelId: 'snakers4/silero-vad',
	providerRevision: 'test-vad:r1',
};

function fakeProvider(detectSpeech: VadProviderV1['detectSpeech']): VadProviderV1 {
	return { ...IDENTITY, detectSpeech };
}

describe('VAD stage revision and admission', () => {
	it('exposes a constant versioned stage revision', () => {
		expect(VAD_STAGE_REVISION_V1).toBe('atlas.video-vad-stage.v1:r1');
	});

	it('admits the registered VAD model and rejects an unknown model', () => {
		expect(admitVadModelV1('snakers4/silero-vad')).toBe(true);
		expect(admitVadModelV1('not-a-registered-vad-model')).toBe(false);
		expect(admitVadModelV1('pyannote/speaker-diarization-community-1')).toBe(false);
	});
});

describe('default provider', () => {
	it('reports UNAVAILABLE and carries provider and model revision in the result', async () => {
		const result = await runVadStageV1({
			sourceRevision: SOURCE_REVISION,
			mediaDurationMs: DURATION_MS,
			hasAudioStream: true,
			audio: WAV_INPUT,
			provider: createUnavailableVadProviderV1(),
		});
		expect(result.status).toBe('UNAVAILABLE');
		expect(result.speechIntervals).toBeNull();
		expect(result.sourceRevision).toBe(SOURCE_REVISION);
		expect(result.modelId).toBe('snakers4/silero-vad');
		expect(result.providerRevision).toBe('vad-unavailable:r1');
		expect(result.stageRevision).toBe(VAD_STAGE_REVISION_V1);
	});
});

describe('runVadStageV1 states', () => {
	it('returns SKIPPED_NO_AUDIO without calling the provider', async () => {
		const detectSpeech = vi.fn();
		const result = await runVadStageV1({
			sourceRevision: SOURCE_REVISION,
			mediaDurationMs: DURATION_MS,
			hasAudioStream: false,
			audio: null,
			provider: fakeProvider(detectSpeech),
		});
		expect(result.status).toBe('SKIPPED_NO_AUDIO');
		expect(result.speechIntervals).toBeNull();
		expect(detectSpeech).not.toHaveBeenCalled();
	});

	it('returns FAILED with a bounded reason when the provider throws', async () => {
		const result = await runVadStageV1({
			sourceRevision: SOURCE_REVISION,
			mediaDurationMs: DURATION_MS,
			hasAudioStream: true,
			audio: WAV_INPUT,
			provider: fakeProvider(async () => {
				throw new Error('x'.repeat(500));
			}),
		});
		expect(result.status).toBe('FAILED');
		expect(result.speechIntervals).toBeNull();
		expect(result.reason?.length).toBeLessThanOrEqual(180);
	});

	it('returns FAILED when audio is present but the input is missing', async () => {
		const result = await runVadStageV1({
			sourceRevision: SOURCE_REVISION,
			mediaDurationMs: DURATION_MS,
			hasAudioStream: true,
			audio: null,
			provider: createUnavailableVadProviderV1(),
		});
		expect(result.status).toBe('FAILED');
		expect(result.reason).toBe('VAD_INPUT_MISSING');
	});

	it('treats COMPLETED with zero speech intervals as valid and distinct from the other states', async () => {
		const result = await runVadStageV1({
			sourceRevision: SOURCE_REVISION,
			mediaDurationMs: DURATION_MS,
			hasAudioStream: true,
			audio: WAV_INPUT,
			provider: fakeProvider(async () => ({ status: 'OK', intervals: [] })),
		});
		expect(result.status).toBe('COMPLETED');
		expect(result.speechIntervals).toEqual([]);
	});

	it('refuses an un-admitted VAD model without invoking detectSpeech', async () => {
		const detectSpeech = vi.fn();
		const result = await runVadStageV1({
			sourceRevision: SOURCE_REVISION,
			mediaDurationMs: DURATION_MS,
			hasAudioStream: true,
			audio: WAV_INPUT,
			provider: {
				providerId: 'bad-vad',
				modelId: 'unregistered/vad-model',
				providerRevision: 'bad-vad:r1',
				detectSpeech,
			},
		});
		expect(result.status).toBe('UNAVAILABLE');
		expect(result.reason).toBe('VAD_MODEL_NOT_LICENSE_ADMITTED');
		expect(result.speechIntervals).toBeNull();
		expect(detectSpeech).not.toHaveBeenCalled();
	});
});

describe('normalizeVadProviderOutputV1', () => {
	const normalize = (intervals: Array<{ startMs: number; endMs: number }>) =>
		normalizeVadProviderOutputV1({
			sourceRevision: SOURCE_REVISION,
			mediaDurationMs: DURATION_MS,
			provider: IDENTITY,
			output: { status: 'OK', intervals },
		});

	it('sorts, merges overlapping and touching intervals', () => {
		const result = normalize([
			{ startMs: 5000, endMs: 6000 },
			{ startMs: 1000, endMs: 2000 },
			{ startMs: 1500, endMs: 2500 },
			{ startMs: 2500, endMs: 3000 },
		]);
		expect(result.status).toBe('COMPLETED');
		expect(result.speechIntervals).toEqual([
			{ startMs: 1000, endMs: 3000 },
			{ startMs: 5000, endMs: 6000 },
		]);
	});

	it('clamps to media duration and drops intervals empty after clamping', () => {
		const result = normalize([
			{ startMs: 9000, endMs: 12_000 },
			{ startMs: 10_000, endMs: 10_500 },
		]);
		expect(result.speechIntervals).toEqual([{ startMs: 9000, endMs: DURATION_MS }]);
	});

	it.each([
		['NaN start', { startMs: Number.NaN, endMs: 5 }],
		['Infinity end', { startMs: 0, endMs: Number.POSITIVE_INFINITY }],
		['negative start', { startMs: -1, endMs: 5 }],
		['inverted', { startMs: 6, endMs: 5 }],
	])('rejects %s and fails the whole stage', (_label, interval) => {
		const result = normalize([{ startMs: 0, endMs: 1000 }, interval]);
		expect(result.status).toBe('FAILED');
		expect(result.speechIntervals).toBeNull();
		expect(result.reason).toBe('VAD_INTERVAL_INVALID');
	});

	it('rejects a malformed provider output', () => {
		const result = normalizeVadProviderOutputV1({
			sourceRevision: SOURCE_REVISION,
			mediaDurationMs: DURATION_MS,
			provider: IDENTITY,
			output: { status: 'OK', intervals: 'nope' } as unknown as { status: 'OK'; intervals: [] },
		});
		expect(result.status).toBe('FAILED');
		expect(result.reason).toBe('VAD_PROVIDER_OUTPUT_MALFORMED');
	});

	it('rejects an invalid source revision and media duration', () => {
		expect(() =>
			normalizeVadProviderOutputV1({
				sourceRevision: 'sha256:ABC',
				mediaDurationMs: DURATION_MS,
				provider: IDENTITY,
				output: { status: 'OK', intervals: [] },
			}),
		).toThrow('VAD_SOURCE_REVISION_INVALID');
		expect(() =>
			normalizeVadProviderOutputV1({
				sourceRevision: SOURCE_REVISION,
				mediaDurationMs: 0,
				provider: IDENTITY,
				output: { status: 'OK', intervals: [] },
			}),
		).toThrow('VAD_MEDIA_DURATION_INVALID');
	});

	it('carries source and provider revision and never emits a speaker field', () => {
		const result = normalize([{ startMs: 0, endMs: 100 }]);
		expect(result.sourceRevision).toBe(SOURCE_REVISION);
		expect(result.providerRevision).toBe(IDENTITY.providerRevision);
		expect(result.modelId).toBe(IDENTITY.modelId);
		const serialized = JSON.stringify(result);
		expect(serialized).not.toMatch(/speaker/i);
		for (const interval of result.speechIntervals ?? []) {
			expect(Object.keys(interval).sort()).toEqual(['endMs', 'startMs']);
		}
	});
});
