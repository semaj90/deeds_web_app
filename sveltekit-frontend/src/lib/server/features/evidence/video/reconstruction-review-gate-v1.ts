/**
 * VR-08 investigator review gate. A proposal is admitted only by an explicit reviewer action bound
 * to the exact manifest hash and source revision. The client sends an action only; the server
 * supplies the reviewer, the time and the current source revision. State is replayed from history,
 * so a supplied "status" field is never trusted. Persistence is not implemented here.
 */
import { z } from 'zod';
import { reconstructionRevisionSchema } from './reconstruction-common-v1.js';
import { verifyReconstructionSceneManifestV1 } from './reconstruction-scene-manifest-v1.js';

export type ReconstructionReviewStatusV1 = 'PROPOSED' | 'IN_REVIEW' | 'ACCEPTED_FOR_SCENE_PROPOSAL' | 'REJECTED';

/** The only shape a client may send. Extra keys such as `reviewState` or `reviewer` are rejected. */
export const reconstructionReviewActionV1Schema = z.object({
	action: z.enum(['OPEN_REVIEW', 'ACCEPT', 'REJECT', 'REVOKE']),
	manifestSha256: reconstructionRevisionSchema,
	sourceRevision: reconstructionRevisionSchema,
	notes: z.string().max(1000).default(''),
}).strict();

export interface ReconstructionReviewContextV1 {
	/** From the authenticated server session. */
	reviewerUserId: number;
	/** Result of the case authorization check for this reviewer. */
	reviewerAuthorizedForCase: boolean;
	currentSourceRevision: string;
	decidedAt: string;
}

export interface ReconstructionReviewEventV1 {
	action: 'OPEN_REVIEW' | 'ACCEPT' | 'REJECT' | 'REVOKE';
	manifestSha256: string;
	sourceRevision: string;
	reviewerUserId: number;
	decidedAt: string;
	notes: string;
}

export interface ReconstructionReviewV1 {
	schema: 'atlas.reconstruction-review.v1';
	manifestSha256: string;
	sourceRevision: string;
	history: readonly ReconstructionReviewEventV1[];
}

export class ReconstructionReviewErrorV1 extends Error {
	constructor(readonly code: 'INVALID_ACTION' | 'REVIEWER_REQUIRED' | 'NOT_AUTHORIZED' | 'STALE_SOURCE' | 'WRONG_PROPOSAL' | 'ILLEGAL_TRANSITION') {
		super(code);
		this.name = 'ReconstructionReviewErrorV1';
	}
}

const TRANSITIONS: Record<ReconstructionReviewStatusV1, Partial<Record<ReconstructionReviewEventV1['action'], ReconstructionReviewStatusV1>>> = {
	PROPOSED: { OPEN_REVIEW: 'IN_REVIEW' },
	IN_REVIEW: { ACCEPT: 'ACCEPTED_FOR_SCENE_PROPOSAL', REJECT: 'REJECTED' },
	ACCEPTED_FOR_SCENE_PROPOSAL: { REVOKE: 'REJECTED' },
	REJECTED: {},
};

export function createReconstructionReviewV1(manifest: unknown): ReconstructionReviewV1 {
	const verified = verifyReconstructionSceneManifestV1(manifest);
	return { schema: 'atlas.reconstruction-review.v1', manifestSha256: verified.manifestSha256, sourceRevision: verified.sourceRevision, history: [] };
}

export function reconstructionReviewStatusV1(review: ReconstructionReviewV1): ReconstructionReviewStatusV1 {
	let status: ReconstructionReviewStatusV1 = 'PROPOSED';
	for (const event of review.history) {
		const next: ReconstructionReviewStatusV1 | undefined = TRANSITIONS[status][event.action];
		if (!next || event.manifestSha256 !== review.manifestSha256 || event.sourceRevision !== review.sourceRevision
			|| !Number.isSafeInteger(event.reviewerUserId) || event.reviewerUserId <= 0) {
			throw new ReconstructionReviewErrorV1('ILLEGAL_TRANSITION');
		}
		status = next;
	}
	return status;
}

export function applyReconstructionReviewActionV1(
	review: ReconstructionReviewV1,
	rawAction: unknown,
	context: ReconstructionReviewContextV1,
): ReconstructionReviewV1 {
	const parsed = reconstructionReviewActionV1Schema.safeParse(rawAction);
	if (!parsed.success) throw new ReconstructionReviewErrorV1('INVALID_ACTION');
	const action = parsed.data;
	if (!Number.isSafeInteger(context.reviewerUserId) || context.reviewerUserId <= 0) throw new ReconstructionReviewErrorV1('REVIEWER_REQUIRED');
	if (context.reviewerAuthorizedForCase !== true) throw new ReconstructionReviewErrorV1('NOT_AUTHORIZED');
	if (action.manifestSha256 !== review.manifestSha256) throw new ReconstructionReviewErrorV1('WRONG_PROPOSAL');
	// Rejecting or revoking stays possible after the source changes; admitting does not.
	const admitting = action.action === 'OPEN_REVIEW' || action.action === 'ACCEPT';
	if (action.sourceRevision !== review.sourceRevision || (admitting && context.currentSourceRevision !== review.sourceRevision)) {
		throw new ReconstructionReviewErrorV1('STALE_SOURCE');
	}
	if (!TRANSITIONS[reconstructionReviewStatusV1(review)][action.action]) throw new ReconstructionReviewErrorV1('ILLEGAL_TRANSITION');
	return {
		...review,
		history: [...review.history, {
			action: action.action,
			manifestSha256: action.manifestSha256,
			sourceRevision: action.sourceRevision,
			reviewerUserId: context.reviewerUserId,
			decidedAt: z.string().datetime().parse(context.decidedAt),
			notes: action.notes.trim(),
		}],
	};
}

/** The single question a scene writer should ask before admitting a proposal. */
export function isReconstructionAdmittedForSceneV1(review: ReconstructionReviewV1, manifest: unknown, currentSourceRevision: string): boolean {
	const verified = verifyReconstructionSceneManifestV1(manifest);
	return verified.manifestSha256 === review.manifestSha256
		&& verified.sourceRevision === review.sourceRevision
		&& currentSourceRevision === review.sourceRevision
		&& reconstructionReviewStatusV1(review) === 'ACCEPTED_FOR_SCENE_PROPOSAL';
}
