import { describe, expect, it } from 'vitest';
import { parseCutsceneCsvV1 } from './cutscene-csv-v1.js';

const header = 'start_ms,end_ms,actor,action,line,camera,prop';

describe('cutscene csv v1', () => {
	it('reads quoted lines with commas and quotes, with a BOM and CRLF', () => {
		const shots = parseCutsceneCsvV1(`\uFEFF${header}\r\n0,4000,witness,points,"I said, ""stop""",wide,\r\n`);
		expect(shots).toEqual([{ start_ms: 0, end_ms: 4000, actor: 'witness', action: 'points', line: 'I said, "stop"', camera: 'wide', prop: '' }]);
	});

	it('fails closed on a wrong header, short row, bad range or open quote', () => {
		expect(() => parseCutsceneCsvV1('a,b\n1,2\n')).toThrow('CUTSCENE_CSV_HEADER_INVALID');
		expect(() => parseCutsceneCsvV1(`${header}\n0,1,a\n`)).toThrow('CUTSCENE_CSV_COLUMN_COUNT');
		expect(() => parseCutsceneCsvV1(`${header}\n5,5,a,b,,c,\n`)).toThrow('CUTSCENE_CSV_ROW_INVALID');
		expect(() => parseCutsceneCsvV1(`${header}\n0,1,a,b,"x,c,\n`)).toThrow('CUTSCENE_CSV_UNTERMINATED_QUOTE');
		expect(() => parseCutsceneCsvV1(`${header}\n`)).toThrow('CUTSCENE_CSV_EMPTY');
	});
});
