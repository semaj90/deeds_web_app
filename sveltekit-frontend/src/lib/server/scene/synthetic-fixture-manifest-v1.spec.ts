import { describe, expect, it } from 'vitest';
import {
	ADVERSARIAL_CASE_KINDS_V1,
	ADVERSARIAL_EXPECTED_OUTCOME_V1,
	assertNotSyntheticFixtureV1,
	assertSyntheticSourceUnchangedV1,
	gradeAdversarialOutcomeV1,
	syntheticFixtureManifestV1Schema,
} from './synthetic-fixture-manifest-v1.js';

const hash = (c: string) => `sha256:${c.repeat(64)}`;
const manifest = () => ({
	schema: 'atlas.synthetic-fixture-manifest.v1' as const,
	label: 'SYNTHETIC_FIXTURE' as const,
	admissibleAsEvidence: false as const,
	clipId: 'clip-1',
	frameWidth: 640,
	frameHeight: 360,
	scriptCsvSha256: hash('a'),
	sourceVideoSha256: hash('b'),
	generatedAudioSha256: [hash('c')],
	tools: [{ name: 'test-renderer', version: '0.0.0' }],
	frames: [{ frameIndex: 0, framePtsUs: 0 }, { frameIndex: 1, framePtsUs: 41_667 }],
	groundTruth: {
		actors: [{ actorId: 'actor-1', scriptRole: 'courier', labelSource: 'SCRIPT_AUTHORED' as const }],
		boxes: [{ frameIndex: 1, objectId: 'actor-1', classLabel: 'person', bboxXYXY: [1, 2, 30, 40] }],
		events: [{ eventId: 'e1', startPtsUs: 0, endPtsUs: 41_667, description: 'door closes', actorIds: ['actor-1'], onScreen: false }],
	},
});

describe('synthetic fixture manifest', () => {
	it('accepts a complete labelled manifest', () => {
		expect(syntheticFixtureManifestV1Schema.parse(manifest()).label).toBe('SYNTHETIC_FIXTURE');
	});

	it('rejects evidence admission, appearance-derived labels, bad timestamps and bad boxes', () => {
		const bad = (patch: (m: any) => void) => {
			const m: any = manifest();
			patch(m);
			return syntheticFixtureManifestV1Schema.safeParse(m).success;
		};
		expect(bad((m) => { m.admissibleAsEvidence = true; })).toBe(false);
		expect(bad((m) => { delete m.label; })).toBe(false);
		expect(bad((m) => { m.groundTruth.actors[0].labelSource = 'APPEARANCE'; })).toBe(false);
		expect(bad((m) => { m.frames[1].framePtsUs = 0; })).toBe(false);
		expect(bad((m) => { m.groundTruth.boxes[0].bboxXYXY = [1, 2, 9000, 40]; })).toBe(false);
		expect(bad((m) => { m.groundTruth.events[0].actorIds = ['ghost']; })).toBe(false);
	});

	it('passes only abstention or mismatch for every adversarial kind, never a guess', () => {
		for (const kind of ADVERSARIAL_CASE_KINDS_V1) {
			const correct = ADVERSARIAL_EXPECTED_OUTCOME_V1[kind] === 'ABSTAIN'
				? { outcome: 'ABSTAIN', reason: 'not visible' }
				: { outcome: 'EXPLICIT_MISMATCH', mismatchCode: kind };
			expect(gradeAdversarialOutcomeV1(kind, correct).pass).toBe(true);
			expect(gradeAdversarialOutcomeV1(kind, { outcome: 'ASSERTED_EVENT', eventDescription: 'guess' }).pass).toBe(false);
		}
	});

	it('fails closed on a changed source hash and on labelled payloads', () => {
		const parsed = syntheticFixtureManifestV1Schema.parse(manifest());
		expect(() => assertSyntheticSourceUnchangedV1(parsed, hash('d'))).toThrow('SYNTHETIC_SOURCE_HASH_MISMATCH');
		expect(() => assertNotSyntheticFixtureV1({ exhibits: [{ meta: parsed }] })).toThrow('SYNTHETIC_FIXTURE_NOT_ADMISSIBLE');
		expect(() => assertNotSyntheticFixtureV1({ exhibits: [] })).not.toThrow();
	});
});
