import { z } from 'zod';
import { barycentricEvidenceAnchorSchemaV1 } from './barycentric-evidence-anchor-v1.js';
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
	/** Optional revision-bound BVH triangle surface anchor (SCENE-11). */
	surfaceAnchor: barycentricEvidenceAnchorSchemaV1.optional(),
	status: z.literal('LOCAL_DRAFT_ONLY')
}).strict();

export type ScenePathKeyframeV1 = z.infer<typeof scenePathKeyframeV1Schema>;

/** Exact microsecond PTS <-> frame index helpers (avoids whole-second truncation). */
export function ptsUsToFrameIndexV1(framePtsUs: number, fps = 30): number {
	if (!Number.isFinite(framePtsUs) || framePtsUs < 0 || !Number.isFinite(fps) || fps <= 0) {
		throw new RangeError('KEYFRAME_INVALID_PTS_OR_FPS');
	}
	return Math.round((framePtsUs / 1_000_000) * fps);
}

export function frameIndexToPtsUsV1(frameIndex: number, fps = 30): number {
	if (!Number.isInteger(frameIndex) || frameIndex < 0 || !Number.isFinite(fps) || fps <= 0) {
		throw new RangeError('KEYFRAME_INVALID_FRAME_OR_FPS');
	}
	return Math.round((frameIndex / fps) * 1_000_000);
}

export interface SceneMotionPathBoundV1 {
	readonly objectId: string;
	readonly startUs: number;
	readonly endUs: number;
	readonly samplePointAtUs?: (framePtsUs: number) => readonly [number, number, number] | null;
}

export interface SceneDocumentValidationContextV1 {
	readonly motionPaths: readonly SceneMotionPathBoundV1[];
	readonly authorizedActorIds: readonly string[];
	readonly authorizedEvidenceIds: readonly string[];
	readonly positionToleranceMeters?: number;
}

export type PathKeyframeIssueCodeV1 =
	| 'MOTION_PATH_MISSING'
	| 'TIMESTAMP_OUT_OF_PATH_INTERVAL'
	| 'ACTOR_NOT_AUTHORIZED'
	| 'EVIDENCE_NOT_AUTHORIZED'
	| 'PATH_POSITION_DRIFT';

export interface PathKeyframeValidationIssueV1 {
	readonly keyframeId: string;
	readonly code: PathKeyframeIssueCodeV1;
	readonly detail: string;
}

/**
 * Cross-document validation of path keyframes against the containing scene document (KF4W-03/04, MARK-03):
 * - motion path exists
 * - microsecond timestamp lies within path [startUs, endUs]
 * - actorId (if non-null) belongs to authorized case actors
 * - every cited evidence UUID belongs to authorized case evidence
 * - sampled path position at framePtsUs matches keyframe.point within tolerance
 */
export function validatePathKeyframesAgainstSceneV1(
	keyframes: readonly ScenePathKeyframeV1[],
	context: SceneDocumentValidationContextV1
): { valid: boolean; issues: PathKeyframeValidationIssueV1[] } {
	const pathsById = new Map(context.motionPaths.map((p) => [p.objectId, p]));
	const actorSet = new Set(context.authorizedActorIds);
	const evidenceSet = new Set(context.authorizedEvidenceIds);
	const tol = context.positionToleranceMeters ?? 0.05;
	const issues: PathKeyframeValidationIssueV1[] = [];

	for (const kf of keyframes) {
		const path = pathsById.get(kf.pathObjectId);
		if (!path) {
			issues.push({
				keyframeId: kf.id,
				code: 'MOTION_PATH_MISSING',
				detail: `Motion path ${kf.pathObjectId} does not exist in scene document`
			});
		} else {
			if (kf.framePtsUs < path.startUs || kf.framePtsUs > path.endUs) {
				issues.push({
					keyframeId: kf.id,
					code: 'TIMESTAMP_OUT_OF_PATH_INTERVAL',
					detail: `framePtsUs=${kf.framePtsUs} outside [${path.startUs}, ${path.endUs}]`
				});
			} else if (path.samplePointAtUs) {
				const sampled = path.samplePointAtUs(kf.framePtsUs);
				if (sampled) {
					const dist = Math.hypot(
						kf.point[0] - sampled[0],
						kf.point[1] - sampled[1],
						kf.point[2] - sampled[2]
					);
					if (dist > tol) {
						issues.push({
							keyframeId: kf.id,
							code: 'PATH_POSITION_DRIFT',
							detail: `Position drift ${dist.toFixed(4)}m exceeds tolerance ${tol}m`
						});
					}
				}
			}
		}

		if (kf.actorId !== null && !actorSet.has(kf.actorId)) {
			issues.push({
				keyframeId: kf.id,
				code: 'ACTOR_NOT_AUTHORIZED',
				detail: `Actor ${kf.actorId} is not authorized in this case`
			});
		}

		const citedEvidence = [
			...kf.who.evidenceIds,
			...kf.what.evidenceIds,
			...(kf.why.evidenceIds ?? []),
			...(kf.how.evidenceIds ?? [])
		];
		for (const evId of citedEvidence) {
			if (!evidenceSet.has(evId)) {
				issues.push({
					keyframeId: kf.id,
					code: 'EVIDENCE_NOT_AUTHORIZED',
					detail: `Evidence ${evId} is not authorized/available in this case`
				});
			}
		}
	}

	return { valid: issues.length === 0, issues };
}

/** Identify keyframes affected when a motion path is edited so the UI can re-sample or invalidate them explicitly. */
export function detectAffectedPathKeyframesV1(
	keyframes: readonly ScenePathKeyframeV1[],
	editedPathObjectId: string,
	samplePointAtUs: (framePtsUs: number) => readonly [number, number, number] | null,
	toleranceMeters = 0.05
): { affectedIds: string[]; unaffectedIds: string[] } {
	const affectedIds: string[] = [];
	const unaffectedIds: string[] = [];
	for (const kf of keyframes) {
		if (kf.pathObjectId !== editedPathObjectId) {
			unaffectedIds.push(kf.id);
			continue;
		}
		const sampled = samplePointAtUs(kf.framePtsUs);
		if (!sampled) {
			affectedIds.push(kf.id);
			continue;
		}
		const dist = Math.hypot(
			kf.point[0] - sampled[0],
			kf.point[1] - sampled[1],
			kf.point[2] - sampled[2]
		);
		if (dist > toleranceMeters) affectedIds.push(kf.id);
		else unaffectedIds.push(kf.id);
	}
	return { affectedIds, unaffectedIds };
}
