import { citedTipsV1, tipsAboutV1 } from './cutscene-markers-v1.js';
import { describe, expect, it } from 'vitest';
import { parseCutsceneCsvV1 } from './cutscene-csv-v1.js';
import { buildCutsceneShotsV1 } from './cutscene-shots-v1.js';
import { citedCutsceneTipsV1, clickMarkerV1, closeMarkerV1, NO_MARKER_VISIT_V1, parseCutsceneMarkersV1, walkMarkersV1 } from './cutscene-markers-v1.js';

const HEADER = 'marker_id,label,description,pos,cutscene_id';
const markers = parseCutsceneMarkersV1(`${HEADER}\ndesk,The desk,"Where the file was, last seen",0 0 0,missing-file\ndoor,The door,,5 0 0,none\n`);
const walk = (visit: typeof NO_MARKER_VISIT_V1, x: number) => walkMarkersV1(visit, markers, x, 0);

describe('cutscene markers', () => {
	it('reads label, description, position and cutscene from the CSV', () => {
		expect(markers[0]).toEqual({ marker_id: 'desk', label: 'The desk', description: 'Where the file was, last seen', pos: [0, 0, 0], cutscene_id: 'missing-file' });
		expect(() => parseCutsceneMarkersV1('id,label\n')).toThrow('CUTSCENE_MARKER_HEADER_INVALID');
		expect(() => parseCutsceneMarkersV1(`${HEADER}\na,A,,0 0,x\n`)).toThrow('CUTSCENE_MARKER_ROW_INVALID:row 1');
		expect(() => parseCutsceneMarkersV1(`${HEADER}\na,A,,0 0 0\n`)).toThrow('CUTSCENE_MARKER_ROW_INVALID:row 1');
		expect(() => parseCutsceneMarkersV1(`${HEADER}\na,A,,0 0 0,x\na,B,,1 0 0,x\n`)).toThrow('CUTSCENE_MARKER_DUPLICATE:a');
	});

	it('opens on walking in, holds at the edge and closes on leaving', () => {
		expect(walk(NO_MARKER_VISIT_V1, 0.9)).toBe(NO_MARKER_VISIT_V1);
		const inside = walk(NO_MARKER_VISIT_V1, 0.7);
		expect(inside).toEqual({ insideId: 'desk', openId: 'desk', openedBy: 'walk' });
		expect(walk(inside, 1)).toBe(inside);
		expect(walk(inside, 1.2)).toEqual(NO_MARKER_VISIT_V1);
		expect(walk(inside, 5).openId).toBe('door');
	});

	it('does not reopen a closed cutscene until the figure returns', () => {
		const closed = closeMarkerV1(walk(NO_MARKER_VISIT_V1, 0));
		expect(walk(closed, 0.1).openId).toBeNull();
		expect(walk(walk(closed, 2), 0).openId).toBe('desk');
	});

	it('keeps a clicked cutscene open while the figure walks elsewhere', () => {
		const clicked = clickMarkerV1(NO_MARKER_VISIT_V1, 'door');
		expect(walk(walk(clicked, 0), 2)).toEqual({ insideId: null, openId: 'door', openedBy: 'click' });
	});
});

describe('cutscene tips', () => {
	it('drops tips with no citation or an unknown one', () => {
		const shots = buildCutsceneShotsV1(parseCutsceneCsvV1(
			'start_ms,end_ms,actor,action,line,camera,prop,actor_pos,prop_pos\n0,1000,Clerk,enters,,wide,case file,0 0 0,1 0 0\n'));
		const tip = (id: string, factIds: string[]) => ({ id, text: id, factIds });
		const result = citedCutsceneTipsV1([tip('ok', ['shot-1', 'shot-1:prop']), tip('none', []), tip('mixed', ['shot-1', 'shot-9'])], shots);
		expect(result.accepted.map(({ id }) => id)).toEqual(['ok']);
		expect(result.rejectedIds).toEqual(['none', 'mixed']);
	});
});

describe('tips for one object', () => {
	it('lists only cited tips about it', () => {
		const tips = [{ id: 'a', text: 'a', factIds: ['crate'] }, { id: 'b', text: 'b', factIds: ['chair'] }, { id: 'c', text: 'c', factIds: [] }];
		const checked = citedTipsV1(tips, ['crate', 'chair']);
		expect(checked.rejectedIds).toEqual(['c']);
		expect(tipsAboutV1(checked.accepted, ['crate']).map(({ id }) => id)).toEqual(['a']);
	});
});
