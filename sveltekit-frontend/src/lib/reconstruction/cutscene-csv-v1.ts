/**
 * Cutscene CSV for synthetic staged clips: one row per shot. The CSV is the fixture ground truth for
 * transcript and keyframe checks. It is never case evidence.
 */
import { z } from 'zod';
import { splitCsv } from '$lib/courtroom/cutscene-csv-v1.js';
import { roundSceneMetresV1 } from '$lib/splat/observation-placeholder-binding-v1.js';

export const CUTSCENE_CSV_COLUMNS_V1 = ['start_ms', 'end_ms', 'actor', 'action', 'line', 'camera', 'prop'] as const;
/** Optional trailing columns, both or neither: scene positions as "x y z" in metres, Y up, kept to 3 decimals. */
export const CUTSCENE_CSV_POSITION_COLUMNS_V1 = ['actor_pos', 'prop_pos'] as const;

/** Optional last columns, both or neither: points passed after the start, as "x y z; x y z". Empty means no movement. */
export const CUTSCENE_CSV_PATH_COLUMNS_V1 = ['actor_path', 'camera_path'] as const;

/** "x y z" in metres, Y up, kept to 3 decimals. */
export const cutscenePositionV1Schema = z
	.string()
	.regex(/^\s*-?\d+(\.\d+)?(\s+-?\d+(\.\d+)?){2}\s*$/)
	.transform((text) => text.trim().split(/\s+/).map((n) => roundSceneMetresV1(Number(n))) as [number, number, number]);
const path = z.string().transform((text) => (text.trim() ? text.split(';') : [])).pipe(z.array(cutscenePositionV1Schema).max(12));
const millis = z.string().regex(/^\d+$/).transform(Number);
export const cutsceneShotV1Schema = z
	.object({
		start_ms: millis,
		end_ms: millis,
		actor: z.string().min(1),
		action: z.string().min(1),
		line: z.string(),
		camera: z.string().min(1),
		prop: z.string(),
		actor_pos: cutscenePositionV1Schema.optional(),
		prop_pos: cutscenePositionV1Schema.optional(),
		actor_path: path.optional(),
		camera_path: path.optional()
	})
	.strict()
	.refine((shot) => shot.end_ms > shot.start_ms, { message: 'CUTSCENE_SHOT_RANGE_INVALID' });
export type CutsceneShotV1 = z.infer<typeof cutsceneShotV1Schema>;

/** Header and data rows as raw fields; refuses an unclosed quote. */
export function splitCutsceneCsvV1(text: string): string[][] {
	// Closed quoted fields, including doubled quotes, always hold an even number of quote characters.
	if ((text.match(/"/g)?.length ?? 0) % 2) throw new Error('CUTSCENE_CSV_UNTERMINATED_QUOTE');
	return splitCsv(text).map((row) => row.fields);
}

export function parseCutsceneCsvV1(text: string): CutsceneShotV1[] {
	const [header, ...rows] = splitCutsceneCsvV1(text);
	const positioned = [...CUTSCENE_CSV_COLUMNS_V1, ...CUTSCENE_CSV_POSITION_COLUMNS_V1];
	const accepted = [CUTSCENE_CSV_COLUMNS_V1, positioned, [...positioned, ...CUTSCENE_CSV_PATH_COLUMNS_V1]];
	if (!header || !accepted.some((columns) => columns.join(',') === header.join(','))) throw new Error('CUTSCENE_CSV_HEADER_INVALID');
	if (!rows.length) throw new Error('CUTSCENE_CSV_EMPTY');
	return rows.map((r, index) => {
		if (r.length !== header.length) throw new Error(`CUTSCENE_CSV_COLUMN_COUNT:row ${index + 1}`);
		const parsed = cutsceneShotV1Schema.safeParse(Object.fromEntries(header.map((key, i) => [key, r[i]])));
		if (!parsed.success) throw new Error(`CUTSCENE_CSV_ROW_INVALID:row ${index + 1}`);
		return parsed.data;
	});
}
