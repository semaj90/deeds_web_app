import { z } from 'zod';

const sourceRevision = z.string().regex(/^sha256:[a-f0-9]{64}$/i);
const finite = z.number().finite();

/**
 * Revisioned editor markup. These are demonstrative scene annotations, not
 * canonical scene_markers and not measured evidence coordinates.
 */
export const sceneIllustrativeMarkerV1Schema = z.object({
	id: z.uuid(),
	kind: z.enum(['EVIDENCE_MARKER', 'BLOOD_DECAL']),
	evidenceId: z.uuid(),
	sourceRevision,
	objectId: z.string().min(1).max(128),
	positionLocal: z.tuple([finite, finite, finite]),
	normalLocal: z.tuple([finite, finite, finite]),
	size: finite.min(0.05).max(5),
	rotationRad: finite.min(-Math.PI).max(Math.PI),
	label: z.string().trim().min(1).max(200),
	authority: z.literal('ILLUSTRATIVE_HYPOTHESIS')
}).strict().superRefine((marker, ctx) => {
	const norm = Math.hypot(marker.normalLocal[0], marker.normalLocal[1], marker.normalLocal[2]);
	if (Math.abs(norm - 1) > 0.02) ctx.addIssue({ code: 'custom', path: ['normalLocal'], message: 'Local surface normal must be normalized' });
});

export type SceneIllustrativeMarkerV1 = z.infer<typeof sceneIllustrativeMarkerV1Schema>;
