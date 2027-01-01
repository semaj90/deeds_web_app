import { describe, expect, it } from 'vitest';
import { buildScenePromptPrefillV1 } from './scene-prompt-prefill-v1.js';

describe('scene prompt prefill v1', () => {
	it('fills the assistant request from selected evidence and the four editable brief lanes', () => {
		const prompt = buildScenePromptPrefillV1({
			caseIntake: { schema: 'parent-atlas.case-scene-intake/v1', status: 'USER_INTAKE_UNVERIFIED', who: 'Unknown pair', what: 'Entered shop', when: 'camera time', where: 'front door', why: null, how: 'walked' },
			evidence: [{ id: 'evidence-1', title: 'Door camera', mimeType: 'video/mp4' }],
			actors: [{ actorId: 'ACTOR-01', label: 'Person 01', appearance: 'Dark jacket', evidenceIds: ['evidence-1'] }],
			events: [{ eventId: 'EVENT-01', label: 'Crosses entry', sourceEvidenceId: 'evidence-1', startMs: 1200, endMs: 2400, uncertaintyMs: 100 }],
			why: { status: 'unknown', text: '', evidenceIds: [] },
			how: { status: 'hypothesis', text: 'Walked through the front entrance', evidenceIds: ['evidence-1'] }
		});
		expect(prompt).toContain('WHO\n- ACTOR-01: Person 01');
		expect(prompt).toContain('WHAT\n- EVENT-01: Crosses entry');
		expect(prompt).toContain('WHY\nunknown: Unknown; do not infer motive.');
		expect(prompt).toContain('HOW\nhypothesis: Walked through the front entrance');
		expect(prompt).toContain('Door camera [evidence-1]');
		expect(prompt).toContain('1200-2400 ms ±100');
		expect(prompt).toContain('Treat every scene object and movement as illustrative.');
	});

	it('does not invent evidence or intake when the user has supplied none', () => {
		const prompt = buildScenePromptPrefillV1({ caseIntake: null, evidence: [], actors: [], events: [], why: { status: 'unknown', text: '', evidenceIds: [] }, how: { status: 'unknown', text: '', evidenceIds: [] } });
		expect(prompt).toContain('- No evidence selected');
		expect(prompt).toContain('No case-intake narrative supplied.');
		expect(prompt).toContain('WHY\nunknown: Unknown; do not infer motive.');
	});

	it('keeps the generated request within the assistant field limit and calls out omitted details', () => {
		const prompt = buildScenePromptPrefillV1({
			caseIntake: null,
			evidence: Array.from({ length: 20 }, (_, index) => ({ id: `evidence-${index}`, title: 'Evidence title '.repeat(20), mimeType: 'video/mp4' })),
			actors: Array.from({ length: 20 }, (_, index) => ({ actorId: `ACTOR-${index}`, label: 'Person label '.repeat(20), appearance: 'Description '.repeat(20), evidenceIds: [] })),
			events: Array.from({ length: 20 }, (_, index) => ({ eventId: `EVENT-${index}`, label: 'Event label '.repeat(20), sourceEvidenceId: '', startMs: index, endMs: index + 1, uncertaintyMs: 0 })),
			why: { status: 'unknown', text: '', evidenceIds: [] }, how: { status: 'unknown', text: '', evidenceIds: [] }
		});
		expect(prompt.length).toBeLessThanOrEqual(1200);
		expect(prompt).toContain('review omitted details in the fields below');
		expect(prompt).toContain('Treat every scene object and movement as illustrative.');
	});
});
