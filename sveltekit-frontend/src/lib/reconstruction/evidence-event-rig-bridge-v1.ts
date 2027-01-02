/**
 * Bridge connecting `EvidenceVideoEventTimeline` events to `DualClockMixerControllerV1`
 * character animation triggers (`TimelineTrackItemV1` + `SkeletalClipStateV1`).
 *
 * Non-canonical by contract:
 * - Never invents timestamps, frame indices, or evidence IDs.
 * - Unreviewed events are excluded unless `includeProposals: true` is explicitly passed
 *   (and are always tagged `PROPOSAL_ONLY`).
 */
import { z } from 'zod';
import {
	SKELETAL_CLIP_STATES_V1,
	type SkeletalClipStateV1,
	type TimelineTrackItemV1
} from './dual-clock-timeline-v1.js';

export const EVIDENCE_EVENT_RIG_BRIDGE_SCHEMA_V1 = 'atlas.evidence-event-rig-bridge.v1' as const;

export const bridgeVideoEventInputSchemaV1 = z.object({
	eventId: z.string().min(1).max(128),
	startMs: z.number().finite().nonnegative(),
	endMs: z.number().finite().nonnegative(),
	label: z.string().min(1).max(200),
	summary: z.string().max(1000).default(''),
	frameIndex: z.number().int().nonnegative().optional(),
	reviewStatus: z.enum(['UNREVIEWED_PROPOSAL', 'APPROVED', 'REJECTED']),
	sceneAdmission: z.enum(['NOT_ADMITTED', 'APPROVED_FOR_SCENE_PROPOSAL'])
});

export type BridgeVideoEventInputV1 = z.infer<typeof bridgeVideoEventInputSchemaV1>;

export interface EvidenceRigTrackBundleV1 {
	readonly schema: typeof EVIDENCE_EVENT_RIG_BRIDGE_SCHEMA_V1;
	readonly evidenceId: string;
	readonly sourceRevision: string;
	readonly analysisRevision: string;
	readonly provenance: 'REVIEWED_PROPOSAL' | 'PROPOSAL_ONLY';
	readonly canonicalAuthority: false;
	readonly items: readonly TimelineTrackItemV1[];
	readonly skippedCount: number;
}

/** Deterministic keyword-to-clip classifier for the 4 canonical skeletal clips. */
export function classifySkeletalClipForEventV1(label: string, summary = ''): SkeletalClipStateV1 {
	const text = `${label} ${summary}`.toLowerCase();
	if (/\b(?:reach|grab|pick|touch|hold|lift|drop|open|close|hand)(?:s|es|ed|ing)?\b/.test(text)) return 'Reach';
	if (/\b(?:inspect|check|look|examine|read|scan|point|lean|bend)(?:s|es|ed|ing)?\b/.test(text)) return 'Inspect';
	if (/\b(?:walk|move|enter|exit|approach|leave|run|step|cross|turn)(?:s|es|ed|ing)?\b/.test(text)) return 'Walk';
	return SKELETAL_CLIP_STATES_V1[0]; // 'Stand By'
}

/**
 * Convert `EvidenceVideoEventTimeline` events into paired `EvidenceTrack` + `SkeletalTrack`
 * items preserving exact timestamps and evidence provenance.
 */
export function buildRigTracksFromVideoEventsV1(input: {
	evidenceId: string;
	sourceRevision: string;
	analysisRevision: string;
	events: readonly BridgeVideoEventInputV1[];
	includeProposals?: boolean;
}): EvidenceRigTrackBundleV1 {
	if (!input.evidenceId.trim()) throw new RangeError('RIG_BRIDGE_MISSING_EVIDENCE_ID');
	if (!input.sourceRevision.trim()) throw new RangeError('RIG_BRIDGE_MISSING_SOURCE_REVISION');
	if (!input.analysisRevision.trim()) throw new RangeError('RIG_BRIDGE_MISSING_ANALYSIS_REVISION');

	const includeProposals = input.includeProposals === true;
	const items: TimelineTrackItemV1[] = [];
	let skippedCount = 0;
	let sawUnreviewed = false;

	for (const raw of input.events) {
		const ev = bridgeVideoEventInputSchemaV1.parse(raw);
		if (ev.endMs < ev.startMs) throw new RangeError(`RIG_BRIDGE_INVALID_WINDOW:${ev.eventId}`);

		const isApproved = ev.reviewStatus === 'APPROVED';
		if (!isApproved && (!includeProposals || ev.reviewStatus === 'REJECTED')) {
			skippedCount += 1;
			continue;
		}
		if (!isApproved) sawUnreviewed = true;

		const startSeconds = ev.startMs / 1000;
		const endSeconds = Math.max(startSeconds + 0.001, ev.endMs / 1000);
		const clip = classifySkeletalClipForEventV1(ev.label, ev.summary);

		items.push({
			id: `ev:${ev.eventId}`,
			track: 'EvidenceTrack',
			label: ev.label,
			startSeconds,
			endSeconds,
			videoPtsMs: ev.startMs,
			frameIndex: ev.frameIndex,
			evidenceId: input.evidenceId
		});

		items.push({
			id: `rig:${ev.eventId}`,
			track: 'SkeletalTrack',
			label: `${clip} (${ev.label})`,
			startSeconds,
			endSeconds,
			skeletalState: clip,
			videoPtsMs: ev.startMs,
			evidenceId: input.evidenceId
		});
	}

	return {
		schema: EVIDENCE_EVENT_RIG_BRIDGE_SCHEMA_V1,
		evidenceId: input.evidenceId,
		sourceRevision: input.sourceRevision,
		analysisRevision: input.analysisRevision,
		provenance: sawUnreviewed ? 'PROPOSAL_ONLY' : 'REVIEWED_PROPOSAL',
		canonicalAuthority: false,
		items,
		skippedCount
	};
}

/** Resolve the active character clip trigger at a deterministic timeline timestamp (seconds). */
export function resolveActiveRigClipAtTimeV1(
	items: readonly TimelineTrackItemV1[],
	timeSeconds: number
): { state: SkeletalClipStateV1; triggerItemId: string | null } {
	if (!Number.isFinite(timeSeconds) || timeSeconds < 0) {
		throw new RangeError(`RIG_BRIDGE_INVALID_TIME:${timeSeconds}`);
	}
	let best: TimelineTrackItemV1 | null = null;
	for (const item of items) {
		if (item.track !== 'SkeletalTrack' || !item.skeletalState) continue;
		if (timeSeconds >= item.startSeconds && timeSeconds <= item.endSeconds) {
			if (!best || item.startSeconds >= best.startSeconds) best = item;
		}
	}
	return {
		state: best?.skeletalState ?? 'Stand By',
		triggerItemId: best?.id ?? null
	};
}
