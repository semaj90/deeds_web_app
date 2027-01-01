/**
 * Case location map contract (POI-MAP-01/02/04). Describes where evidence and witness reports place
 * an observation. It never ranks a person or predicts where anyone will go.
 */
import { z } from 'zod';

export const REPORT_TYPES = ['EYEWITNESS_REPORTED', 'MEDIA_DERIVED', 'SURVEYED', 'INFERRED'] as const;
export const DECISIONS = ['CONFIRMED', 'REJECTED', 'DISPUTED', 'WITHDRAWN'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export type ReviewState = (typeof DECISIONS)[number] | 'UNREVIEWED';

const source = {
	evidenceId: z.uuid(),
	sourceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/)
};

export const addLocationObservationSchema = z.discriminatedUnion('kind', [
	/** Coordinates are read by the server from the hash-verified image; the caller cannot supply them. */
	z.object({ kind: z.literal('EXIF_GPS'), ...source }).strict(),
	z
		.object({
			kind: z.literal('REPORTED_PLACE'),
			...source,
			reportType: z.enum(REPORT_TYPES),
			latitude: z.number().min(-90).max(90),
			longitude: z.number().min(-180).max(180),
			mention: z.string().min(1).max(500),
			observedAt: z.iso.datetime({ offset: true }).optional(),
			accuracyM: z.number().min(0).max(100_000).optional(),
			span: z
				.object({ startChar: z.number().int().min(0), endChar: z.number().int().min(1) })
				.strict()
				.refine((s) => s.endChar > s.startChar, 'endChar must follow startChar')
				.optional()
		})
		.strict()
]).refine((v) => v.kind !== 'REPORTED_PLACE' || v.observedAt !== undefined || v.span !== undefined, {
	message: 'A report needs the time it describes or the exact text span it comes from.'
});

export const locationDecisionSchema = z
	.object({ decision: z.enum(DECISIONS), reason: z.string().trim().min(1).max(2000) })
	.strict();

export type MapObservation = {
	id: string;
	evidenceId: string;
	evidenceTitle: string;
	kind: string;
	reportType: ReportType;
	latitude: number;
	longitude: number;
	mention: string | null;
	startChar: number | null;
	endChar: number | null;
	observedAt: string | null;
	accuracyM: number | null;
	sourceRevision: string;
	/** True when the evidence bytes changed after this observation was recorded. */
	stale: boolean;
	state: ReviewState;
};

export type MapEvidence = { id: string; title: string; sourceRevision: string | null; isImage: boolean };

export function latestReviewState(
	decisions: ReadonlyArray<{ id: string; decision: string; decidedAt: Date | string }>
): ReviewState {
	const latest = [...decisions].sort(
		(a, b) => new Date(b.decidedAt).getTime() - new Date(a.decidedAt).getTime() || b.id.localeCompare(a.id)
	)[0];
	return (latest?.decision as ReviewState | undefined) ?? 'UNREVIEWED';
}

export function distanceMetres(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
	const rad = Math.PI / 180;
	const h =
		Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
		Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
	return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type TimeWindow = { from?: string; to?: string };

/** With a time window set, observations without a time are left out rather than guessed. */
export function inTimeWindow(observedAt: string | null, { from, to }: TimeWindow): boolean {
	if (!from && !to) return true;
	if (!observedAt) return false;
	const at = Date.parse(observedAt);
	return (!from || at >= Date.parse(from)) && (!to || at <= Date.parse(to));
}

export type PlaceSummary = {
	latitude: number;
	longitude: number;
	count: number;
	distinctSources: number;
	worstAccuracyM: number | null;
	observationIds: string[];
};

/** Groups confirmed, current observations that lie within `radiusM` of a group's first member. */
export function summarizePlaces(
	observations: readonly MapObservation[],
	window: TimeWindow = {},
	radiusM = 50
): PlaceSummary[] {
	const groups: MapObservation[][] = [];
	const reviewed = observations
		.filter((o) => o.state === 'CONFIRMED' && !o.stale && inTimeWindow(o.observedAt, window))
		.sort((a, b) => a.id.localeCompare(b.id));
	for (const item of reviewed) {
		const group = groups.find((g) => distanceMetres(g[0], item) <= radiusM);
		if (group) group.push(item);
		else groups.push([item]);
	}
	return groups.map((g) => {
		const accuracies = g.flatMap((o) => (o.accuracyM === null ? [] : [o.accuracyM]));
		return {
			latitude: g[0].latitude,
			longitude: g[0].longitude,
			count: g.length,
			distinctSources: new Set(g.map((o) => o.evidenceId)).size,
			worstAccuracyM: accuracies.length ? Math.max(...accuracies) : null,
			observationIds: g.map((o) => o.id)
		};
	});
}

/** Flat local projection for the schematic view (north up). Not a basemap and not survey grade. */
export function projectToView(points: ReadonlyArray<{ latitude: number; longitude: number }>, size = 400, pad = 30) {
	if (!points.length) return { points: [] as Array<{ x: number; y: number }>, spanMetres: 0 };
	const lat0 = points.reduce((sum, p) => sum + p.latitude, 0) / points.length;
	const metres = points.map((p) => ({
		x: (p.longitude - points[0].longitude) * 111_320 * Math.cos((lat0 * Math.PI) / 180),
		y: (p.latitude - points[0].latitude) * 110_574
	}));
	const xs = metres.map((p) => p.x);
	const ys = metres.map((p) => p.y);
	const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
	const spanMetres = Math.max(maxX - minX, maxY - minY, 100);
	const scale = (size - pad * 2) / spanMetres;
	return {
		points: metres.map((p) => ({
			x: size / 2 + (p.x - (minX + maxX) / 2) * scale,
			y: size / 2 - (p.y - (minY + maxY) / 2) * scale
		})),
		spanMetres
	};
}
