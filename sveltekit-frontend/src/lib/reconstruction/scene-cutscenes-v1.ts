/**
 * Cutscenes saved inside a scene revision (PUP-05). The original CSV text is kept, so a reload goes
 * through the same parsers as the first import. Illustrative only; nothing here is evidence.
 */
import { z } from 'zod';
import { parseCutsceneCsvV1 } from './cutscene-csv-v1.js';
import { parseCutsceneMarkersV1 } from './cutscene-markers-v1.js';
import { buildCutsceneShotsV1 } from './cutscene-shots-v1.js';

const csvV1Schema = z.string().min(1).max(64_000);
const fieldsV1Schema = z.object({
	provenance: z.literal('ILLUSTRATIVE'),
	markersCsv: csvV1Schema,
	cutscenes: z.array(z.object({ cutsceneId: z.string().min(1).max(200), shotsCsv: csvV1Schema }).strict()).max(40)
}).strict();
export type SceneCutscenesV1 = z.infer<typeof fieldsV1Schema>;

/** A marker may name a cutscene that isn't written yet; its modal then shows the empty state. */
export function readSceneCutscenesV1(saved: SceneCutscenesV1) {
	const ids = saved.cutscenes.map(({ cutsceneId }) => cutsceneId);
	if (new Set(ids).size !== ids.length) throw new Error('SCENE_CUTSCENE_DUPLICATE');
	return {
		markers: parseCutsceneMarkersV1(saved.markersCsv),
		cutscenes: Object.fromEntries(saved.cutscenes.map(({ cutsceneId, shotsCsv }) =>
			[cutsceneId, { shots: buildCutsceneShotsV1(parseCutsceneCsvV1(shotsCsv)) }]))
	};
}

export const sceneCutscenesV1Schema = fieldsV1Schema.superRefine((saved, context) => {
	try {
		readSceneCutscenesV1(saved);
	} catch (cause) {
		context.addIssue({ code: 'custom', message: cause instanceof Error ? cause.message : 'SCENE_CUTSCENE_INVALID' });
	}
});
