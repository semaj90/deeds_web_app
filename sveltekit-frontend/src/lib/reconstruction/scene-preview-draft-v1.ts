import { z } from 'zod';
import { SceneGenerationPlanV1Schema } from './scene-generation-plan-v1.js';
import { sceneObjectTransformEditV1Schema } from './scene-object-transform-edits-v1.js';
import { sceneContourNoteV1Schema, scenePolygonEditV1Schema } from './scene-reviewed-polygons-v1.js';
import { sceneIllustrativeMarkerV1Schema } from './scene-illustrative-markers-v1.js';
import { sceneDeformationEditV1Schema } from './scene-deformation-edits-v1.js';

export const HOUSE_ROOMS_V1 = [
	['bedroom-1', 'Bedroom 1', -1, -6, 'bed'],
	['bedroom-2', 'Bedroom 2', 1, -6, 'bed'],
	['bedroom-3', 'Bedroom 3', -1, -2, 'bed'],
	['bedroom-4', 'Bedroom 4', 1, -2, 'bed'],
	['bathroom', 'Bathroom', -1, 2, 'tub'],
	['kitchen', 'Kitchen', 1, 2, 'counter'],
	['living', 'Living room', -1, 6, 'sofa'],
	['dining', 'Dining room', 1, 6, 'table']
] as const;

const houseObjects = new Set([
	'hallway', 'bedroom-1-desk', 'dining-chair-1', 'dining-chair-2',
	...HOUSE_ROOMS_V1.flatMap(([id, , , , furnishing]) => [id, `${id}-${furnishing}`])
]);

const annotation = z.object({
	id: z.uuid(),
	eventId: z.string().min(1).max(64),
	sourceTimeMs: z.number().int().nonnegative(),
	text: z.string().trim().min(1).max(1000),
	objectId: z.string().min(1).max(64).optional()
}).strict();

export type ScenePreviewAnnotationV1 = z.infer<typeof annotation>;

export const scenePreviewDraftV1Schema = z.object({
	schema: z.literal('parent-atlas.scene-preview-draft/v1'),
	plan: SceneGenerationPlanV1Schema,
	annotations: z.array(annotation).max(500),
	polygonEdits: z.array(scenePolygonEditV1Schema).max(32).optional(),
	contourNotes: z.array(sceneContourNoteV1Schema).max(100).optional(),
	/** Local moves of planned actors and primitives, stored only by an explicit scene save. */
	transformEdits: z.array(sceneObjectTransformEditV1Schema).max(500).optional(),
	/** Case-linked visual markups. They remain hypotheses in scene-local coordinates. */
	surfaceAnnotations: z.array(sceneIllustrativeMarkerV1Schema).max(500).optional(),
	/** Sparse reversible geometry edits; only unbound procedural primitives may be changed. */
	deformationEdits: z.array(sceneDeformationEditV1Schema).max(200).optional()
}).strict().superRefine(({ plan, annotations, transformEdits, surfaceAnnotations, deformationEdits }, ctx) => {
	const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
	// Reviewed inputs and asset-backed scenes use their existing admission owners.
	if (plan.environment.coordinateStatus !== 'illustrative_uncalibrated' || plan.environment.kind === 'custom' ||
		plan.assets.length || plan.reviewedObservations.length ||
		[plan.narrative.why, plan.narrative.how].some((claim) => claim.reviewStatus !== 'unreviewed' || claim.reviewDecisionId !== null)) {
		issue(['plan'], 'This draft accepts only illustrative procedural plans with unreviewed claims');
	}
	const events = new Map(plan.events.map((event) => [event.eventId, event]));
	const selectableObjects = new Set([
		...plan.actors.map((actor) => actor.actorId),
		...plan.primitives.map((primitive) => primitive.objectId),
		...(plan.environment.kind === 'four-bedroom-house' ? houseObjects : [])
	]);
	for (const event of plan.events) {
		if (event.status === 'measured' || event.reviewStatus !== (event.sourceEvent ? 'accepted' : 'unreviewed') ||
			event.clock.clockId !== (event.clock.evidenceId === null ? `scene:${plan.sceneId}` : `evidence:${event.clock.evidenceId}`)) {
			issue(['plan', 'events'], 'Draft cues must use their scene or source clock. Accepted review requires an exact source event.');
		}
	}
	const movable = new Set([...plan.actors.map((actor) => actor.actorId), ...plan.primitives.map((primitive) => primitive.objectId)]);
	const moved = new Set<string>();
	for (const [index, { objectId }] of (transformEdits ?? []).entries()) {
		if (!movable.has(objectId)) issue(['transformEdits', index, 'objectId'], 'Only planned actors and primitives can be moved');
		if (moved.has(objectId)) issue(['transformEdits', index, 'objectId'], 'Duplicate transform edit');
		moved.add(objectId);
	}
	const sourceRevisions = new Map(plan.sources.map((source) => [source.evidenceId, source.sourceRevision.toLowerCase()]));
	const annotationIds = new Set<string>();
	for (const [index, marker] of (surfaceAnnotations ?? []).entries()) {
		if (annotationIds.has(marker.id)) issue(['surfaceAnnotations', index, 'id'], 'Duplicate scene annotation ID');
		annotationIds.add(marker.id);
		if (!selectableObjects.has(marker.objectId)) issue(['surfaceAnnotations', index, 'objectId'], 'Annotation target is outside this scene');
		if (sourceRevisions.get(marker.evidenceId) !== marker.sourceRevision.toLowerCase()) {
			issue(['surfaceAnnotations', index, 'sourceRevision'], 'Annotation must match an evidence source revision in this scene');
		}
	}
	const deformableIds = new Set(plan.primitives.map((primitive) => primitive.objectId));
	for (const [index, edit] of (deformationEdits ?? []).entries()) {
		if (!deformableIds.has(edit.objectId)) issue(['deformationEdits', index, 'objectId'], 'Only procedural props can be deformed; evidence-bound meshes stay immutable');
	}
	const ids = new Set<string>();
	for (const [index, note] of annotations.entries()) {
		const event = events.get(note.eventId);
		if (!event || note.sourceTimeMs < event.clock.startMs || note.sourceTimeMs >= event.clock.endMs) {
			issue(['annotations', index, 'sourceTimeMs'], 'The note must fall within its event interval');
		}
		if (ids.has(note.id)) issue(['annotations', index, 'id'], 'Duplicate annotation ID');
		ids.add(note.id);
		if (note.objectId && !selectableObjects.has(note.objectId)) {
			issue(['annotations', index, 'objectId'], 'The object is outside this layout');
		}
	}
});
