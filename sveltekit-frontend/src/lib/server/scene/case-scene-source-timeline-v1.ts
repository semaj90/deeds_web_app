/**
 * CASE-SCENE-E2E-03: source timeline that keeps every source clock distinct.
 *
 * Lanes (camera, dispatch, alarm, interview) keep their own clock ID, time basis and
 * uncertainty. Cross-source offsets exist only as reviewer proposals plus an ACCEPTED
 * decision. Lanes without an accepted path to each other are never sorted together.
 * Reviewer IDs are claims; authorization and persistence belong to the calling server owner.
 * The per-evidence media-clock observation timeline stays in `scene-observation-timeline-v1`.
 * Pure module: no I/O or database.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { stableStringifySceneDocumentV1 } from '$lib/splat/scene-document-v1.js';

export const CASE_SCENE_SOURCE_TIMELINE_SCHEMA_V1 = 'atlas.case-scene-source-timeline.v1' as const;

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const sourceRevision = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const timeMs = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const spread = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

const laneSchema = z.object({
	laneId: id,
	sourceKind: z.enum(['camera', 'dispatch', 'alarm', 'interview', 'other']),
	evidenceId: z.string().uuid(),
	sourceRevision,
	clockId: z.string().min(1).max(128),
	timeBasis: z.enum(['SOURCE_WALL_CLOCK', 'MEDIA_ELAPSED', 'STATED_IN_ACCOUNT', 'UNKNOWN']),
	/** null = not known. It is never treated as zero. */
	uncertaintyMs: spread.nullable(),
	events: z.array(z.object({
		eventId: id,
		startMs: timeMs,
		endMs: timeMs,
		label: z.string().min(1).max(240)
	}).strict()).max(2_000)
}).strict();

const anchor = z.object({ laneId: id, eventId: id, edge: z.enum(['start', 'end']) }).strict();

const proposalSchema = z.object({
	proposalId: id,
	/** The two anchors are claimed to be the same instant. */
	from: anchor,
	to: anchor,
	fromSourceRevision: sourceRevision,
	toSourceRevision: sourceRevision,
	/** Reviewer edit. null = derive from the anchors. to_time = from_time + offsetMs. */
	statedOffsetMs: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER).nullable().default(null),
	/** How sure the reviewer is that the anchors are the same instant. */
	matchUncertaintyMs: spread.nullable(),
	rationale: z.string().min(1).max(1_000),
	proposedBy: z.number().int().positive()
}).strict();

const decisionSchema = z.object({
	decisionId: z.string().uuid(),
	proposalId: id,
	/** Append-only order; the highest sequence per proposal wins. */
	sequence: z.number().int().positive(),
	decision: z.enum(['ACCEPTED', 'REJECTED', 'WITHDRAWN']),
	reviewerId: z.number().int().positive()
}).strict();

const inputSchema = z.object({
	caseId: z.string().uuid(),
	lanes: z.array(laneSchema).max(32),
	proposals: z.array(proposalSchema).max(500).default([]),
	decisions: z.array(decisionSchema).max(2_000).default([])
}).strict().superRefine((input, ctx) => {
	const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
	const lanes = new Map(input.lanes.map((lane) => [lane.laneId, lane]));
	if (lanes.size !== input.lanes.length) issue('DUPLICATE_LANE');
	for (const lane of input.lanes) {
		if (new Set(lane.events.map((event) => event.eventId)).size !== lane.events.length) issue(`DUPLICATE_EVENT:${lane.laneId}`);
		for (const event of lane.events) if (event.endMs < event.startMs) issue(`INVALID_INTERVAL:${lane.laneId}/${event.eventId}`);
	}
	const proposalIds = new Set(input.proposals.map((proposal) => proposal.proposalId));
	if (proposalIds.size !== input.proposals.length) issue('DUPLICATE_PROPOSAL');
	for (const proposal of input.proposals) {
		if (proposal.from.laneId === proposal.to.laneId) issue(`PROPOSAL_SAME_LANE:${proposal.proposalId}`);
		for (const side of [proposal.from, proposal.to]) {
			if (!lanes.get(side.laneId)?.events.some((event) => event.eventId === side.eventId)) issue(`PROPOSAL_UNKNOWN_ANCHOR:${proposal.proposalId}`);
		}
	}
	const sequences = new Set<string>();
	for (const decision of input.decisions) {
		if (!proposalIds.has(decision.proposalId)) issue(`DECISION_UNKNOWN_PROPOSAL:${decision.decisionId}`);
		const key = `${decision.proposalId}\u0000${decision.sequence}`;
		if (sequences.has(key)) issue(`DECISION_DUPLICATE_SEQUENCE:${decision.proposalId}`);
		sequences.add(key);
	}
});

export type CaseSceneSourceTimelineInputV1 = z.input<typeof inputSchema>;
type Lane = z.infer<typeof laneSchema>;

export interface CaseSceneOffsetViewV1 {
	proposalId: string;
	fromLaneId: string;
	toLaneId: string;
	offsetMs: number;
	/** null when either clock or the anchor match has unknown uncertainty. */
	uncertaintyMs: number | null;
	offsetOrigin: 'ANCHOR_DERIVED' | 'REVIEWER_STATED';
	state: 'PROPOSED' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN' | 'STALE_SOURCE_REVISION' | 'CONFLICTING';
	decisionId: string | null;
}

export interface CaseSceneAlignedGroupV1 {
	/** All offsets in the group are relative to this lane's clock. */
	referenceLaneId: string;
	lanes: { laneId: string; offsetMs: number; uncertaintyMs: number | null }[];
	events: {
		laneId: string;
		eventId: string;
		startMs: number;
		endMs: number;
		uncertaintyMs: number | null;
		/** True when the uncertainty ranges do not prove this starts after the previous entry. */
		orderAmbiguousWithPrevious: boolean;
	}[];
}

export interface CaseSceneSourceTimelineV1 {
	schema: typeof CASE_SCENE_SOURCE_TIMELINE_SCHEMA_V1;
	canonicalAuthority: false;
	caseId: string;
	/** Source-local records, unchanged apart from deterministic ordering. */
	lanes: Lane[];
	offsets: CaseSceneOffsetViewV1[];
	alignedGroups: CaseSceneAlignedGroupV1[];
	unalignedLaneIds: string[];
	timelineSha256: string;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sumKnown = (...values: (number | null)[]) =>
	values.some((value) => value === null) ? null : values.reduce<number>((total, value) => total + (value ?? 0), 0);

export function compileCaseSceneSourceTimelineV1(input: CaseSceneSourceTimelineInputV1): CaseSceneSourceTimelineV1 {
	const parsed = inputSchema.parse(input);
	const lanes = [...parsed.lanes]
		.sort((a, b) => compareText(a.laneId, b.laneId))
		.map((lane) => ({ ...lane, events: [...lane.events].sort((a, b) => a.startMs - b.startMs || compareText(a.eventId, b.eventId)) }));
	const laneById = new Map(lanes.map((lane) => [lane.laneId, lane]));
	const anchorTime = (side: z.infer<typeof anchor>) => {
		const event = laneById.get(side.laneId)!.events.find((candidate) => candidate.eventId === side.eventId)!;
		return side.edge === 'start' ? event.startMs : event.endMs;
	};

	const offsets: CaseSceneOffsetViewV1[] = [...parsed.proposals]
		.sort((a, b) => compareText(a.proposalId, b.proposalId))
		.map((proposal) => {
			const from = laneById.get(proposal.from.laneId)!;
			const to = laneById.get(proposal.to.laneId)!;
			const latest = parsed.decisions
				.filter((decision) => decision.proposalId === proposal.proposalId)
				.sort((a, b) => b.sequence - a.sequence)[0];
			const stale = from.sourceRevision !== proposal.fromSourceRevision || to.sourceRevision !== proposal.toSourceRevision;
			return {
				proposalId: proposal.proposalId,
				fromLaneId: from.laneId,
				toLaneId: to.laneId,
				offsetMs: proposal.statedOffsetMs ?? anchorTime(proposal.to) - anchorTime(proposal.from),
				uncertaintyMs: sumKnown(from.uncertaintyMs, to.uncertaintyMs, proposal.matchUncertaintyMs),
				offsetOrigin: proposal.statedOffsetMs === null ? 'ANCHOR_DERIVED' : 'REVIEWER_STATED',
				state: stale ? 'STALE_SOURCE_REVISION' : latest?.decision ?? 'PROPOSED',
				decisionId: latest?.decisionId ?? null
			};
		});

	// Walk accepted offsets. to_time = from_time + offset, so shift(to -> reference) = shift(from) - offset.
	const accepted = offsets.filter((offset) => offset.state === 'ACCEPTED');
	const alignedGroups: CaseSceneAlignedGroupV1[] = [];
	const unaligned: string[] = [];
	const visited = new Set<string>();
	for (const reference of lanes) {
		if (visited.has(reference.laneId)) continue;
		visited.add(reference.laneId);
		const shifts = new Map<string, { offsetMs: number; uncertaintyMs: number | null }>([[reference.laneId, { offsetMs: 0, uncertaintyMs: 0 }]]);
		const queue = [reference.laneId];
		const used = new Set<string>();
		const inconsistent: CaseSceneOffsetViewV1[] = [];
		while (queue.length) {
			const laneId = queue.shift()!;
			for (const edge of accepted) {
				if (used.has(edge.proposalId) || (edge.fromLaneId !== laneId && edge.toLaneId !== laneId)) continue;
				used.add(edge.proposalId);
				const forward = edge.fromLaneId === laneId;
				const next = forward ? edge.toLaneId : edge.fromLaneId;
				const base = shifts.get(laneId)!;
				const candidate = {
					offsetMs: base.offsetMs + (forward ? -edge.offsetMs : edge.offsetMs),
					uncertaintyMs: sumKnown(base.uncertaintyMs, edge.uncertaintyMs)
				};
				const known = shifts.get(next);
				if (known) {
					// A second path must agree within the stated uncertainty; unknown allows no slack.
					const slack = sumKnown(known.uncertaintyMs, candidate.uncertaintyMs) ?? 0;
					if (Math.abs(known.offsetMs - candidate.offsetMs) > slack) inconsistent.push(edge);
					continue;
				}
				shifts.set(next, candidate);
				visited.add(next);
				queue.push(next);
			}
		}
		if (inconsistent.length || shifts.size === 1) {
			// Fail closed: a contradictory group is not merged at all.
			if (inconsistent.length) for (const offset of accepted) if (used.has(offset.proposalId)) offset.state = 'CONFLICTING';
			unaligned.push(...shifts.keys());
			continue;
		}
		const events = [...shifts.entries()]
			.flatMap(([laneId, shift]) => laneById.get(laneId)!.events.map((event) => ({
				laneId,
				eventId: event.eventId,
				startMs: event.startMs + shift.offsetMs,
				endMs: event.endMs + shift.offsetMs,
				// Relative to the reference clock: the reference lane itself adds no alignment error.
				uncertaintyMs: laneId === reference.laneId ? reference.uncertaintyMs : shift.uncertaintyMs,
				orderAmbiguousWithPrevious: false
			})))
			.sort((a, b) => a.startMs - b.startMs || compareText(a.laneId, b.laneId) || compareText(a.eventId, b.eventId));
		for (let index = 1; index < events.length; index += 1) {
			const current = events[index]!;
			// Compare against every earlier entry: a wide early range can overlap past its neighbour.
			current.orderAmbiguousWithPrevious = events.slice(0, index).some((earlier) => {
				if (earlier.laneId === current.laneId) return false;
				const slack = sumKnown(earlier.uncertaintyMs, current.uncertaintyMs);
				return slack === null || current.startMs - earlier.startMs <= slack;
			});
		}
		alignedGroups.push({
			referenceLaneId: reference.laneId,
			lanes: [...shifts.entries()].map(([laneId, shift]) => ({ laneId, ...shift })).sort((a, b) => compareText(a.laneId, b.laneId)),
			events
		});
	}

	const body: Omit<CaseSceneSourceTimelineV1, 'timelineSha256'> = {
		schema: CASE_SCENE_SOURCE_TIMELINE_SCHEMA_V1,
		canonicalAuthority: false,
		caseId: parsed.caseId,
		lanes,
		offsets,
		alignedGroups,
		unalignedLaneIds: unaligned.sort()
	};
	return { ...body, timelineSha256: `sha256:${createHash('sha256').update(stableStringifySceneDocumentV1(body)).digest('hex')}` };
}
