import { z } from 'zod';
import { sceneBriefHowV1Schema, sceneBriefWhyV1Schema } from './case-scene-fetch-contract-v1.js';

export const sceneKeyframeAnnotationV1Schema = z.object({
	id: z.uuid(),
	framePtsUs: z.number().int().nonnegative().max(20_000_000),
	xNorm: z.number().min(0).max(1),
	yNorm: z.number().min(0).max(1),
	who: z.string().trim().max(500),
	what: z.string().trim().min(1).max(1000),
	why: z.string().trim().max(1000),
	how: z.string().trim().max(1000),
	status: z.literal('LOCAL_DRAFT_ONLY')
}).strict();

export type SceneKeyframeAnnotationV1 = z.infer<typeof sceneKeyframeAnnotationV1Schema>;

/** Who and what follow the brief's motive rule: unknown carries no text, a claim needs text and evidence. */
const claim = z.object({
	status: z.enum(['unknown', 'hypothesis', 'disputed']),
	text: z.string().max(1000).optional(),
	evidenceIds: z.array(z.uuid()).max(100).default([])
}).strict().superRefine((value, ctx) => {
	if (value.status === 'unknown' && value.text?.trim()) ctx.addIssue({ code: 'custom', path: ['text'], message: 'An unknown statement cannot contain text' });
	if (value.status !== 'unknown' && (!value.text?.trim() || value.evidenceIds.length === 0)) ctx.addIssue({ code: 'custom', message: 'A hypothesis or dispute needs text and evidence references' });
});

const coordinate = z.number().min(-500).max(500);

/** A point on an object's motion path at a clip time, with the claims made about that moment. */
export const scenePathKeyframeV1Schema = z.object({
	id: z.uuid(),
	framePtsUs: z.number().int().nonnegative().max(20_000_000),
	/** `objectId` of the motion binding. Each binding has exactly one path. */
	pathObjectId: z.string().regex(/^motion\/[a-z0-9-]{1,32}$/),
	/** Brief actor, when this object stands for one. Null is not an identification. */
	actorId: z.string().regex(/^ACTOR-[A-Z0-9-]{1,48}$/).nullable(),
	point: z.tuple([coordinate, coordinate, coordinate]),
	who: claim,
	what: claim,
	why: sceneBriefWhyV1Schema,
	how: sceneBriefHowV1Schema,
	status: z.literal('LOCAL_DRAFT_ONLY')
}).strict();

export type ScenePathKeyframeV1 = z.infer<typeof scenePathKeyframeV1Schema>;
