// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	buildRigTracksFromVideoEventsV1,
	classifySkeletalClipForEventV1,
	resolveActiveRigClipAtTimeV1,
	type BridgeVideoEventInputV1
} from './evidence-event-rig-bridge-v1.js';

const BASE_EVENTS: BridgeVideoEventInputV1[] = [
	{
		eventId: 'e1',
		startMs: 1000,
		endMs: 2500,
		label: 'Subject enters doorway',
		summary: 'Walks toward counter',
		frameIndex: 24,
		reviewStatus: 'APPROVED',
		sceneAdmission: 'APPROVED_FOR_SCENE_PROPOSAL'
	},
	{
		eventId: 'e2',
		startMs: 3000,
		endMs: 4200,
		label: 'Reaches for folder',
		summary: 'Picks up document',
		reviewStatus: 'UNREVIEWED_PROPOSAL',
		sceneAdmission: 'NOT_ADMITTED'
	},
	{
		eventId: 'e3',
		startMs: 5000,
		endMs: 6000,
		label: 'Inspects badge',
		summary: 'False positive',
		reviewStatus: 'REJECTED',
		sceneAdmission: 'NOT_ADMITTED'
	}
];

describe('evidence-event-rig-bridge-v1 (Gap 2.3)', () => {
	it('classifies skeletal clips deterministically', () => {
		expect(classifySkeletalClipForEventV1('Walks across lobby')).toBe('Walk');
		expect(classifySkeletalClipForEventV1('Inspects desk')).toBe('Inspect');
		expect(classifySkeletalClipForEventV1('Reaches for handle')).toBe('Reach');
		expect(classifySkeletalClipForEventV1('Unknown pause')).toBe('Stand By');
	});

	it('excludes unreviewed and rejected events by default and resolves active clip', () => {
		const bundle = buildRigTracksFromVideoEventsV1({
			evidenceId: 'ev-123',
			sourceRevision: 'src-rev-1',
			analysisRevision: 'an-rev-1',
			events: BASE_EVENTS
		});
		expect(bundle.canonicalAuthority).toBe(false);
		expect(bundle.provenance).toBe('REVIEWED_PROPOSAL');
		expect(bundle.skippedCount).toBe(2);
		expect(bundle.items).toHaveLength(2);
		expect(resolveActiveRigClipAtTimeV1(bundle.items, 0.5)).toEqual({
			state: 'Stand By',
			triggerItemId: null
		});
		expect(resolveActiveRigClipAtTimeV1(bundle.items, 1.5)).toEqual({
			state: 'Walk',
			triggerItemId: 'rig:e1'
		});
	});

	it('allows previewing unreviewed proposals while still excluding rejected events', () => {
		const bundle = buildRigTracksFromVideoEventsV1({
			evidenceId: 'ev-123',
			sourceRevision: 'src-rev-1',
			analysisRevision: 'an-rev-1',
			events: BASE_EVENTS,
			includeProposals: true
		});
		expect(bundle.provenance).toBe('PROPOSAL_ONLY');
		expect(bundle.skippedCount).toBe(1);
		expect(resolveActiveRigClipAtTimeV1(bundle.items, 3.5)).toEqual({
			state: 'Reach',
			triggerItemId: 'rig:e2'
		});
	});
});
