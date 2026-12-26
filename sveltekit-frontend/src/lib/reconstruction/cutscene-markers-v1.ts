/**
 * Markers in the detective scene that open a cutscene, and the citation gate for its AI tips.
 * Markers and tips are illustrative: nothing here reads or writes evidence.
 */
import { z } from 'zod';
import { cutscenePositionV1Schema, splitCutsceneCsvV1 } from './cutscene-csv-v1.js';
import type { ShotV1 } from './cutscene-shots-v1.js';

export const CUTSCENE_MARKER_COLUMNS_V1 = ['marker_id', 'label', 'description', 'pos', 'cutscene_id'] as const;
const markerSchema = z.object({
	marker_id: z.string().min(1),
	label: z.string().min(1).max(80),
	description: z.string().max(240),
	pos: cutscenePositionV1Schema,
	cutscene_id: z.string().min(1)
});
export type CutsceneMarkerV1 = z.infer<typeof markerSchema>;

export function parseCutsceneMarkersV1(text: string): CutsceneMarkerV1[] {
	const [header, ...rows] = splitCutsceneCsvV1(text);
	if (header?.join(',') !== CUTSCENE_MARKER_COLUMNS_V1.join(',')) throw new Error('CUTSCENE_MARKER_HEADER_INVALID');
	const seen = new Set<string>();
	return rows.map((fields, index) => {
		const parsed = markerSchema.safeParse(Object.fromEntries(header.map((key, i) => [key, fields[i]])));
		if (fields.length !== header.length || !parsed.success) throw new Error(`CUTSCENE_MARKER_ROW_INVALID:row ${index + 1}`);
		if (seen.has(parsed.data.marker_id)) throw new Error(`CUTSCENE_MARKER_DUPLICATE:${parsed.data.marker_id}`);
		seen.add(parsed.data.marker_id);
		return parsed.data;
	});
}

/** Leaving takes a longer distance than entering, so a figure at the edge doesn't flicker the modal. */
export const MARKER_ENTER_M = 0.8;
export const MARKER_LEAVE_M = 1.1;

export type MarkerVisitV1 = { insideId: string | null; openId: string | null; openedBy: 'walk' | 'click' | null };
export const NO_MARKER_VISIT_V1: MarkerVisitV1 = { insideId: null, openId: null, openedBy: null };

/**
 * Walking in opens a marker's cutscene and walking out closes it. One opened by a click stays until
 * it is closed, and one closed by hand doesn't reopen until the figure leaves and returns.
 */
export function walkMarkersV1(visit: MarkerVisitV1, markers: readonly CutsceneMarkerV1[], x: number, z: number): MarkerVisitV1 {
	const distance = (marker: CutsceneMarkerV1) => Math.hypot(marker.pos[0] - x, marker.pos[2] - z);
	const current = markers.find(({ marker_id }) => marker_id === visit.insideId);
	let insideId = current && distance(current) <= MARKER_LEAVE_M ? current.marker_id : null;
	if (!insideId) {
		const nearest = [...markers].sort((a, b) => distance(a) - distance(b))[0];
		if (nearest && distance(nearest) <= MARKER_ENTER_M) insideId = nearest.marker_id;
	}
	if (insideId === visit.insideId) return visit;
	if (visit.openedBy === 'click') return { ...visit, insideId };
	return { insideId, openId: insideId, openedBy: insideId ? 'walk' : null };
}

export const clickMarkerV1 = (visit: MarkerVisitV1, id: string): MarkerVisitV1 => ({ ...visit, openId: id, openedBy: 'click' });
export const closeMarkerV1 = (visit: MarkerVisitV1): MarkerVisitV1 => ({ ...visit, openId: null, openedBy: null });

export type CutsceneTipV1 = { id: string; text: string; factIds: readonly string[] };
export type TipChoiceV1 = 'kept' | 'dismissed';

export const shotFactIdsV1 = (shot: ShotV1): string[] => [shot.id, ...shot.objects.map(({ id }) => id)];
/** The tips that cite any of these shots or objects. Check citations first. */
export const tipsAboutV1 = (tips: readonly CutsceneTipV1[], ids: readonly string[]) => tips.filter(({ factIds }) => factIds.some((id) => ids.includes(id)));

/** A tip is shown only if it cites at least one fact and every fact it cites is a shot or object in this cutscene. */
export const citedCutsceneTipsV1 = (tips: readonly CutsceneTipV1[], shots: readonly ShotV1[]) => citedTipsV1(tips, shots.flatMap(shotFactIdsV1));

/** The same rule for any set of known fact IDs. */
export function citedTipsV1(tips: readonly CutsceneTipV1[], factIds: readonly string[]) {
	const facts = new Set(factIds);
	const cited = (tip: CutsceneTipV1) => tip.factIds.length > 0 && tip.factIds.every((id) => facts.has(id));
	return { accepted: tips.filter(cited), rejectedIds: tips.filter((tip) => !cited(tip)).map(({ id }) => id) };
}
