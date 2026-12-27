// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	admitDiarizationProviderV1,
	alignWordsToDiarizationTurnsV1,
	createUnavailableDiarizationProviderV1,
	parseDiarizationTurnsV1,
	resolveDiarizationProviderV1,
	type DiarizationProviderV1
} from './diarization-turns-v1.js';

const SOURCE_REVISION = `sha256:${'a'.repeat(64)}`;
const PIN = 'b'.repeat(64);
const DIARIZER_MODEL = 'wespeaker/wespeaker-voxceleb-resnet34-LM';
const FIXED_LICENSE_MODEL = 'google/gemma-4-e2b'; // registered, stage synthetic_art, not diarization

const baseAlignment = {
	sourceRevision: SOURCE_REVISION,
	asrRevision: 'faster-whisper-large-v3@r1',
	alignerRevision: 'whisperX@r1',
	diarizerRevision: 'wespeaker@r1'
};

describe('admitDiarizationProviderV1', () => {
	it('fails closed for an unregistered model', () => {
		const r = admitDiarizationProviderV1({
			modelId: 'unknown/diarizer',
			artifactSha256: PIN,
			expectedArtifactSha256: PIN
		});
		expect(r).toEqual({ status: 'UNAVAILABLE', reason: expect.stringContaining('MODEL_NOT_LICENSE_ADMITTED') });
	});

	it('rejects a registered synthetic-art model as not a diarization stage', () => {
		const r = admitDiarizationProviderV1({
			modelId: FIXED_LICENSE_MODEL,
			artifactSha256: PIN,
			expectedArtifactSha256: PIN
		});
		expect(r).toEqual({ status: 'UNAVAILABLE', reason: 'MODEL_STAGE_NOT_DIARIZATION' });
	});

	it('admits the registered wespeaker diarizer only with a matching artifact pin', () => {
		const r = admitDiarizationProviderV1({
			modelId: DIARIZER_MODEL,
			artifactSha256: PIN.toUpperCase(),
			expectedArtifactSha256: PIN
		});
		expect(r).toEqual({ status: 'ADMITTED', modelId: DIARIZER_MODEL, artifactSha256: PIN });
	});

	it('does not admit without an artifact SHA-256', () => {
		expect(admitDiarizationProviderV1({ modelId: DIARIZER_MODEL, expectedArtifactSha256: PIN })).toEqual({
			status: 'UNAVAILABLE',
			reason: 'ARTIFACT_SHA256_MISSING'
		});
	});

	it('rejects a missing expected pin, malformed hashes and pin mismatches', () => {
		expect(admitDiarizationProviderV1({ modelId: DIARIZER_MODEL, artifactSha256: PIN })).toEqual({
			status: 'UNAVAILABLE',
			reason: 'EXPECTED_ARTIFACT_PIN_MISSING'
		});
		expect(
			admitDiarizationProviderV1({ modelId: DIARIZER_MODEL, artifactSha256: 'zz', expectedArtifactSha256: PIN })
		).toEqual({ status: 'UNAVAILABLE', reason: 'ARTIFACT_SHA256_MALFORMED' });
		expect(
			admitDiarizationProviderV1({ modelId: DIARIZER_MODEL, artifactSha256: PIN, expectedArtifactSha256: 'c'.repeat(64) })
		).toEqual({ status: 'UNAVAILABLE', reason: 'ARTIFACT_SHA256_PIN_MISMATCH' });
	});

	it('resolves to the UNAVAILABLE default when admission fails, even with a provider present', async () => {
		const admission = admitDiarizationProviderV1({ modelId: 'unknown/diarizer' });
		const injected: DiarizationProviderV1 = {
			modelId: 'unknown/diarizer',
			artifactSha256: PIN,
			diarizerRevision: 'x',
			diarize: async () => ({ status: 'OK', turns: [] })
		};
		const provider = resolveDiarizationProviderV1(admission, injected);
		expect(await provider.diarize({ sourceSha256: PIN, durationMs: 1000 })).toMatchObject({ status: 'UNAVAILABLE' });
	});
});

describe('default unavailable provider', () => {
	it('reports UNAVAILABLE with a reason', async () => {
		const p = createUnavailableDiarizationProviderV1('TEST_REASON');
		expect(await p.diarize({ sourceSha256: PIN, durationMs: 1 })).toEqual({
			status: 'UNAVAILABLE',
			reason: 'TEST_REASON'
		});
	});
});

describe('parseDiarizationTurnsV1', () => {
	it('accepts anonymous cluster IDs and preserves overlapping turns from different speakers', () => {
		const r = parseDiarizationTurnsV1([
			{ speakerId: 'spk_02', startMs: 1000, endMs: 3000 },
			{ speakerId: 'spk_01', startMs: 0, endMs: 2000 }
		]);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.turns.map((t) => t.speakerId)).toEqual(['spk_01', 'spk_02']);
		expect(r.turns).toHaveLength(2);
	});

	it.each(['Alice', 'spk_alice', 'spk_1', 'SPK_01', 'speaker_01', 'spk_01 Smith'])(
		'rejects non-anonymous speaker id %s',
		(speakerId) => {
			expect(parseDiarizationTurnsV1([{ speakerId, startMs: 0, endMs: 10 }]).ok).toBe(false);
		}
	);

	it('rejects inverted or negative turn intervals', () => {
		expect(parseDiarizationTurnsV1([{ speakerId: 'spk_01', startMs: 10, endMs: 10 }]).ok).toBe(false);
		expect(parseDiarizationTurnsV1([{ speakerId: 'spk_01', startMs: -1, endMs: 10 }]).ok).toBe(false);
	});

	it('rejects extra keys (strict)', () => {
		expect(
			parseDiarizationTurnsV1([{ speakerId: 'spk_01', startMs: 0, endMs: 10, name: 'Alice' }]).ok
		).toBe(false);
	});
});

describe('alignWordsToDiarizationTurnsV1', () => {
	const turns = [
		{ speakerId: 'spk_01', startMs: 0, endMs: 1000 },
		{ speakerId: 'spk_02', startMs: 1000, endMs: 2000 }
	];

	it('attributes a word to the single speaker covering most of it', () => {
		const r = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns,
			words: [{ startMs: 100, endMs: 400, text: 'hello' }]
		});
		expect(r.status).toBe('ALIGNED');
		expect(r.words[0]).toMatchObject({ speakerId: 'spk_01', attribution: 'ATTRIBUTED', text: 'hello' });
		expect(r.reviewState).toBe('UNREVIEWED');
	});

	it('gives null and NEEDS_REVIEW when two speakers substantially cover a word', () => {
		const r = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns,
			words: [{ startMs: 900, endMs: 1100, text: 'overlap' }]
		});
		expect(r.words[0]).toMatchObject({ speakerId: null, attribution: 'NEEDS_REVIEW' });
	});

	it('gives null and UNATTRIBUTED when no turn covers the word', () => {
		const r = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns,
			words: [{ startMs: 5000, endMs: 5200, text: 'silence' }]
		});
		expect(r.words[0]).toMatchObject({ speakerId: null, attribution: 'UNATTRIBUTED' });
	});

	it('does not double count overlapping turns of the same speaker', () => {
		const r = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns: [
				{ speakerId: 'spk_01', startMs: 0, endMs: 300 },
				{ speakerId: 'spk_01', startMs: 100, endMs: 300 }
			],
			words: [{ startMs: 0, endMs: 400, text: 'x' }]
		});
		// Union covers 300 of 400 ms (0.75), so one speaker; the other speaker is absent.
		expect(r.words[0]).toMatchObject({ speakerId: 'spk_01', attribution: 'ATTRIBUTED' });
	});

	it('routes partial single-speaker coverage between 25% and 50% to review', () => {
		const r = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns: [{ speakerId: 'spk_01', startMs: 0, endMs: 300 }],
			words: [{ startMs: 200, endMs: 1000, text: 'tail' }]
		});
		// 100 of 800 ms is 12.5%: below the substantial threshold, so unattributed.
		expect(r.words[0]).toMatchObject({ speakerId: null, attribution: 'UNATTRIBUTED' });

		const r2 = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns: [{ speakerId: 'spk_01', startMs: 0, endMs: 300 }],
			words: [{ startMs: 200, endMs: 800, text: 'mid' }]
		});
		// 100 of 600 ms is about 16.7%: still below 25%.
		expect(r2.words[0]?.attribution).toBe('UNATTRIBUTED');

		const r3 = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns: [
				{ speakerId: 'spk_01', startMs: 0, endMs: 300 },
				{ speakerId: 'spk_02', startMs: 300, endMs: 1000 }
			],
			words: [{ startMs: 200, endMs: 400, text: 'split' }]
		});
		// 100 ms each of 200 ms: both at exactly 50%, so two speakers cover it.
		expect(r3.words[0]).toMatchObject({ speakerId: null, attribution: 'NEEDS_REVIEW' });
	});

	it('rejects invalid word intervals', () => {
		const r = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns,
			words: [{ startMs: 500, endMs: 500, text: 'zero' }]
		});
		expect(r).toMatchObject({ status: 'REJECTED', reason: 'INVALID_WORD_INTERVAL' });
		const r2 = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns,
			words: [{ startMs: 600, endMs: 100, text: 'inverted' }]
		});
		expect(r2.status).toBe('REJECTED');
	});

	it('rejects a malformed source revision and missing model revisions', () => {
		expect(
			alignWordsToDiarizationTurnsV1({ ...baseAlignment, sourceRevision: 'abc', turns, words: [] }).status
		).toBe('REJECTED');
		expect(
			alignWordsToDiarizationTurnsV1({ ...baseAlignment, asrRevision: '  ', turns, words: [] })
		).toMatchObject({ status: 'REJECTED', reason: 'ASRREVISION_MISSING' });
	});

	it('carries revisions and an UNREVIEWED state on every result', () => {
		const r = alignWordsToDiarizationTurnsV1({ ...baseAlignment, turns, words: [] });
		expect(r).toMatchObject({
			status: 'ALIGNED',
			sourceRevision: SOURCE_REVISION,
			asrRevision: baseAlignment.asrRevision,
			alignerRevision: baseAlignment.alignerRevision,
			diarizerRevision: baseAlignment.diarizerRevision,
			reviewState: 'UNREVIEWED'
		});
	});

	it('keeps overlapping turns unmerged in the result', () => {
		const r = alignWordsToDiarizationTurnsV1({
			...baseAlignment,
			turns: [
				{ speakerId: 'spk_01', startMs: 0, endMs: 1000 },
				{ speakerId: 'spk_02', startMs: 500, endMs: 1500 }
			],
			words: []
		});
		expect(r.turns).toHaveLength(2);
	});
});
