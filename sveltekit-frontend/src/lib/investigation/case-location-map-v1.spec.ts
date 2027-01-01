import { describe, expect, it } from 'vitest';
import {
	addLocationObservationSchema,
	latestReviewState,
	projectToView,
	summarizePlaces,
	type MapObservation
} from './case-location-map-v1';

const obs = (id: string, patch: Partial<MapObservation> = {}): MapObservation => ({
	id, evidenceId: 'e1', evidenceTitle: 'Statement', kind: 'REPORTED_PLACE', reportType: 'EYEWITNESS_REPORTED',
	latitude: 10, longitude: 20, mention: 'corner', startChar: null, endChar: null,
	observedAt: '2026-05-01T10:00:00Z', accuracyM: 5, sourceRevision: 'sha256:x', stale: false, state: 'CONFIRMED',
	...patch
});

describe('case location map contract', () => {
	it('needs a time or a text span, and refuses coordinates for photo GPS', () => {
		const base = { evidenceId: '22222222-2222-4222-8222-222222222222', sourceRevision: `sha256:${'a'.repeat(64)}` };
		const report = { kind: 'REPORTED_PLACE', ...base, reportType: 'SURVEYED', latitude: 1, longitude: 2, mention: 'gate' };
		expect(addLocationObservationSchema.safeParse(report).success).toBe(false);
		expect(addLocationObservationSchema.safeParse({ ...report, observedAt: '2026-05-01T10:00:00Z' }).success).toBe(true);
		expect(addLocationObservationSchema.safeParse({ ...report, span: { startChar: 0, endChar: 4 } }).success).toBe(true);
		expect(addLocationObservationSchema.safeParse({ kind: 'EXIF_GPS', ...base, latitude: 1 }).success).toBe(false);
	});

	it('takes the newest decision', () => {
		expect(latestReviewState([])).toBe('UNREVIEWED');
		expect(
			latestReviewState([
				{ id: 'b', decision: 'DISPUTED', decidedAt: '2026-05-02T00:00:00Z' },
				{ id: 'a', decision: 'CONFIRMED', decidedAt: '2026-05-01T00:00:00Z' }
			])
		).toBe('DISPUTED');
	});

	it('summarizes only confirmed, current observations inside the time window', () => {
		const all = [
			obs('1'),
			obs('2', { evidenceId: 'e2', latitude: 10.0001, accuracyM: 20 }),
			obs('3'),
			obs('4', { state: 'UNREVIEWED' }),
			obs('5', { stale: true }),
			obs('6', { latitude: 10.01 }),
			obs('7', { observedAt: null })
		];
		const places = summarizePlaces(all, { from: '2026-05-01T00:00:00Z', to: '2026-05-02T00:00:00Z' });
		expect(places.map((p) => [p.count, p.distinctSources, p.worstAccuracyM])).toEqual([[3, 2, 20], [1, 1, 5]]);
		expect(summarizePlaces(all)[0].count).toBe(4);
	});

	it('projects north up and stays inside the view', () => {
		const { points } = projectToView([{ latitude: 10, longitude: 20 }, { latitude: 10.01, longitude: 20 }]);
		expect(points[1].y).toBeLessThan(points[0].y);
		for (const p of points) expect(p.x >= 0 && p.x <= 400 && p.y >= 0 && p.y <= 400).toBe(true);
	});
});
