/**
 * RLM-05 / RLM-06 — fail-closed preflight, deterministic response validation and a bounded
 * two-pass review. Pure: the model is an injected function and nothing is written.
 *
 * Source facts are never repaired. A bad request is rejected or abstained before any model call.
 * The text screens below are a heuristic backstop; the closed schema and exact-citation checks are
 * the actual boundary.
 */
import { resolveScenePrimitiveV1, SCENE_PRIMITIVE_KINDS_V1, type ScenePrimitiveKindV1 } from '$lib/splat/scene-primitive-registry-v1.js';
import { sha256Hex, stableStringify } from '../../analysis/stable-hash.js';
import {
	SCENE_CELL_ILLUSTRATIVE_LABEL_V1,
	SCENE_CELL_LIMITS_V1,
	SCENE_CELL_PROMPT_REVISION_V1,
	SCENE_CELL_REQUEST_SCHEMA_V1,
	SCENE_CELL_RESPONSE_SCHEMA_V1,
	sceneCellRequestSchemaV1,
	sceneCellResponseSchemaV1,
	type BoxXyxyV1,
	type SceneCellProposalV1,
	type SceneCellRequestV1,
	type SceneCellResponseV1,
} from './scene-cell-contract-v1.js';
import { mapSceneCellV1, resolveSceneCalibrationV1, type SceneCellCoordinatesV1 } from './scene-cell-coordinates-v1.js';
import { buildSceneCellPromptV1, type SceneCellPromptV1, type SceneCellValidationErrorV1 } from './scene-cell-prompt-v1.js';

/** Current revisions read by the caller from canonical storage, never taken from the request. */
export type SceneCellCurrentRevisionsV1 = {
	caseId: string;
	evidenceId: string;
	sourceRevision: string;
	analysisRevision: string;
};

const INJECTION_PATTERNS = [
	/\b(ignore|disregard|forget|override)\b.{0,40}\b(instruction|rule|prompt|above|previous)/i,
	/\b(system|assistant|developer)\s*:/i,
	/\byou (are|must|should) (now )?/i,
	/<\/?[a-z|_-]+>|```|\[INST\]/i,
];
const INFERENCE_PATTERN =
	/\b(suspect|victim|perpetrator|defendant|culprit|guilt\w*|innocen\w*|intent\w*|motive|murder\w*|assault\w*|theft|thief|robb\w+|criminal|crime|caused|identified as)\b/i;

const CONTRADICTION_IOU = 0.9;

function iou(a: BoxXyxyV1, b: BoxXyxyV1): number {
	const w = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
	const h = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
	const overlap = w * h;
	const union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - overlap;
	return union > 0 ? overlap / union : 0;
}

export type SceneCellPreflightV1 =
	| { ok: true; request: SceneCellRequestV1 }
	| { ok: false; outcome: 'REJECTED' | 'ABSTAIN'; issues: SceneCellValidationErrorV1[] };

export function preflightSceneCellRequestV1(input: unknown, current: SceneCellCurrentRevisionsV1): SceneCellPreflightV1 {
	const parsed = sceneCellRequestSchemaV1.safeParse(input);
	if (!parsed.success) {
		return {
			ok: false,
			outcome: 'REJECTED',
			issues: parsed.error.issues.slice(0, 32).map((issue) => ({
				code: issue.path.includes('allowedPrimitiveIds') ? 'UNSUPPORTED_PRIMITIVE' : 'REQUEST_SCHEMA_INVALID',
				path: issue.path.join('.'),
			})),
		};
	}
	const request = parsed.data;
	const rejected: SceneCellValidationErrorV1[] = [];
	const abstain: SceneCellValidationErrorV1[] = [];
	const reject = (code: string, path: string) => rejected.push({ code, path });

	if (request.caseId !== current.caseId) reject('CASE_MISMATCH', 'caseId');
	if (request.evidenceId !== current.evidenceId) reject('EVIDENCE_MISMATCH', 'evidenceId');
	if (request.sourceRevision !== current.sourceRevision) reject('SOURCE_REVISION_STALE', 'sourceRevision');
	if (request.analysisRevision !== current.analysisRevision) reject('ANALYSIS_REVISION_STALE', 'analysisRevision');

	const ids = new Set<string>();
	const frameByPts = new Map<number, number>();
	request.observations.forEach((observation, index) => {
		const path = `observations.${index}`;
		if (ids.has(observation.observationId)) reject('DUPLICATE_OBSERVATION_ID', path);
		ids.add(observation.observationId);
		if (observation.evidenceId !== request.evidenceId) reject('EVIDENCE_MISMATCH', path);
		if (observation.sourceRevision !== request.sourceRevision) reject('SOURCE_REVISION_STALE', path);
		if (observation.analysisRevision !== request.analysisRevision) reject('ANALYSIS_REVISION_STALE', path);
		if (observation.imageWidth !== request.frame.widthPx || observation.imageHeight !== request.frame.heightPx) {
			reject('FRAME_SIZE_MISMATCH', path);
		}
		const [x0, y0, x1, y1] = observation.bboxXYXY;
		if (!(0 <= x0 && x0 < x1 && x1 <= observation.imageWidth && 0 <= y0 && y0 < y1 && y1 <= observation.imageHeight)) {
			reject('BBOX_OUTSIDE_IMAGE_OR_DEGENERATE', path);
		}
		// Many observations may share one frame. One PTS claimed by two frames is a broken timeline.
		const frame = frameByPts.get(observation.framePtsUs);
		if (frame !== undefined && frame !== observation.frameIndex) reject('DUPLICATE_PTS', path);
		frameByPts.set(observation.framePtsUs, observation.frameIndex);
		const text = [observation.label, observation.observationId, observation.maskRef ?? '', observation.provenance.producer];
		if (text.some((value) => INJECTION_PATTERNS.some((pattern) => pattern.test(value)))) {
			reject('PROMPT_INJECTION_SUSPECTED', path);
		}
	});

	request.observations.forEach((a, i) => {
		request.observations.slice(i + 1).forEach((b) => {
			if (a.frameIndex === b.frameIndex && a.label !== b.label && iou(a.bboxXYXY, b.bboxXYXY) >= CONTRADICTION_IOU) {
				abstain.push({ code: 'CONTRADICTORY_DETECTIONS', path: `${a.observationId}|${b.observationId}` });
			}
		});
	});

	const calibration = resolveSceneCalibrationV1(request);
	if (calibration.status === 'INVALID') reject(calibration.reason, 'calibration');
	if (!request.observations.some((observation) => observation.occlusion !== 'full')) {
		abstain.push({ code: 'NO_PLACEABLE_OBSERVATION', path: 'observations' });
	}

	if (rejected.length) return { ok: false, outcome: 'REJECTED', issues: rejected };
	if (abstain.length) return { ok: false, outcome: 'ABSTAIN', issues: abstain };
	return { ok: true, request };
}

export type SceneCellResponseValidationV1 =
	| { ok: true; response: SceneCellResponseV1 }
	| { ok: false; errors: SceneCellValidationErrorV1[] };

export function validateSceneCellResponseV1(request: SceneCellRequestV1, raw: string): SceneCellResponseValidationV1 {
	const fail = (code: string, path = ''): SceneCellResponseValidationV1 => ({ ok: false, errors: [{ code, path }] });
	if (typeof raw !== 'string' || raw.length > SCENE_CELL_LIMITS_V1.maxResponseChars) return fail('RESPONSE_TOO_LARGE');
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		return fail('RESPONSE_NOT_JSON');
	}
	const parsed = sceneCellResponseSchemaV1.safeParse(json);
	if (!parsed.success) {
		return {
			ok: false,
			errors: parsed.error.issues.slice(0, 32).map((issue) => ({ code: 'RESPONSE_SCHEMA_INVALID', path: issue.path.join('.') })),
		};
	}
	const response = parsed.data;
	const errors: SceneCellValidationErrorV1[] = [];
	const byId = new Map(request.observations.map((observation) => [observation.observationId, observation]));
	const seen = new Set<string>();
	const allowed = new Set<string>(request.primitives.allowedPrimitiveIds);
	let triangles = 0;
	response.proposals.forEach((proposal, index) => {
		const path = `proposals.${index}`;
		const error = (code: string, field: string) => errors.push({ code, path: `${path}.${field}` });
		if (seen.has(proposal.observationId)) error('DUPLICATE_PROPOSAL', 'observationId');
		seen.add(proposal.observationId);
		const source = byId.get(proposal.observationId);
		if (!source) {
			error('UNKNOWN_OBSERVATION', 'observationId');
		} else {
			for (const field of ['evidenceId', 'sourceRevision', 'analysisRevision', 'framePtsUs', 'maskRef'] as const) {
				if (proposal[field] !== source[field]) error('CITATION_MISMATCH', field);
			}
			if (stableStringify(proposal.bboxXYXY) !== stableStringify(source.bboxXYXY)) error('CITATION_MISMATCH', 'bboxXYXY');
			if (source.occlusion === 'full') error('OCCLUDED_OBSERVATION', 'observationId');
		}
		if (!allowed.has(proposal.primitiveId) || !(SCENE_PRIMITIVE_KINDS_V1 as readonly string[]).includes(proposal.primitiveId)) {
			error('UNSUPPORTED_PRIMITIVE', 'primitiveId');
		} else {
			triangles += resolveScenePrimitiveV1(proposal.primitiveId as ScenePrimitiveKindV1, request.primitives.detail).estimatedTriangles;
		}
		if (INFERENCE_PATTERN.test(proposal.uncertaintyNote)) error('UNSUPPORTED_INFERENCE', 'uncertaintyNote');
	});
	if (triangles > request.primitives.triangleBudget) errors.push({ code: 'OVER_BUDGET_MESH', path: 'proposals' });
	return errors.length ? { ok: false, errors } : { ok: true, response };
}

export type SceneCellPlacementV1 = {
	proposal: SceneCellProposalV1;
	coordinates: SceneCellCoordinatesV1;
	label: typeof SCENE_CELL_ILLUSTRATIVE_LABEL_V1;
};

export type SceneCellReviewReceiptV1 = {
	schema: 'atlas.scene-cell-review-receipt.v1';
	status: 'PROPOSED' | 'ABSTAIN' | 'REJECTED';
	promptRevision: typeof SCENE_CELL_PROMPT_REVISION_V1;
	requestSchema: typeof SCENE_CELL_REQUEST_SCHEMA_V1;
	responseSchema: typeof SCENE_CELL_RESPONSE_SCHEMA_V1;
	modelRevision: string;
	passes: Array<{ pass: number; promptSha256: string; contextSha256: string; errors: SceneCellValidationErrorV1[] }>;
	issues: SceneCellValidationErrorV1[];
	abstainReasons: string[];
	placements: SceneCellPlacementV1[];
	proposalSha256: string | null;
	admission: 'PENDING_REVIEWER' | 'NOT_ADMITTED';
	canonicalAuthority: false;
};

export async function runSceneCellReviewV1(input: {
	request: unknown;
	current: SceneCellCurrentRevisionsV1;
	modelRevision: string;
	propose: (prompt: SceneCellPromptV1, pass: number) => Promise<string>;
}): Promise<SceneCellReviewReceiptV1> {
	const receipt: SceneCellReviewReceiptV1 = {
		schema: 'atlas.scene-cell-review-receipt.v1',
		status: 'REJECTED',
		promptRevision: SCENE_CELL_PROMPT_REVISION_V1,
		requestSchema: SCENE_CELL_REQUEST_SCHEMA_V1,
		responseSchema: SCENE_CELL_RESPONSE_SCHEMA_V1,
		modelRevision: input.modelRevision,
		passes: [],
		issues: [],
		abstainReasons: [],
		placements: [],
		proposalSha256: null,
		admission: 'NOT_ADMITTED',
		canonicalAuthority: false,
	};
	if (!input.modelRevision?.trim()) return { ...receipt, issues: [{ code: 'MODEL_REVISION_REQUIRED', path: 'modelRevision' }] };
	const preflight = preflightSceneCellRequestV1(input.request, input.current);
	if ('issues' in preflight) return { ...receipt, status: preflight.outcome, issues: preflight.issues };
	const request = preflight.request;

	let errors: SceneCellValidationErrorV1[] = [];
	for (let pass = 1; pass <= SCENE_CELL_LIMITS_V1.maxPasses; pass += 1) {
		const prompt = buildSceneCellPromptV1(request, errors);
		let raw: string;
		try {
			raw = await input.propose(prompt, pass);
		} catch {
			return { ...receipt, issues: [{ code: 'MODEL_CALL_FAILED', path: `passes.${pass}` }] };
		}
		const result = validateSceneCellResponseV1(request, raw);
		errors = 'errors' in result ? result.errors : [];
		receipt.passes.push({ pass, promptSha256: prompt.promptSha256, contextSha256: prompt.contextSha256, errors });
		if (!('response' in result)) continue;
		const { response } = result;
		if (response.status === 'ABSTAIN') return { ...receipt, status: 'ABSTAIN', abstainReasons: response.abstainReasons };
		const calibration = resolveSceneCalibrationV1(request);
		const byId = new Map(request.observations.map((observation) => [observation.observationId, observation]));
		const placements: SceneCellPlacementV1[] = [...response.proposals]
			.sort((a, b) => a.observationId.localeCompare(b.observationId))
			.map((proposal) => ({
				proposal,
				coordinates: mapSceneCellV1(request, byId.get(proposal.observationId)!, calibration),
				label: SCENE_CELL_ILLUSTRATIVE_LABEL_V1,
			}));
		return {
			...receipt,
			status: 'PROPOSED',
			placements,
			proposalSha256: `sha256:${sha256Hex(stableStringify(placements))}`,
			admission: 'PENDING_REVIEWER',
		};
	}
	return { ...receipt, issues: errors };
}

export type SceneCellReviewerDecisionV1 = {
	decision: 'ACCEPTED' | 'REJECTED';
	reviewerId: number;
	proposalSha256: string;
	/** Scene revision the reviewer looked at. */
	sceneRevision: string;
};

export type ScenePlaceholderPlanV1 =
	| { ok: true; sceneRevision: string; placeholders: Array<SceneCellPlacementV1 & { admission: 'ILLUSTRATIVE_ONLY' }> }
	| { ok: false; reason: string };

/** RLM-04 gate: placeholder plans exist only after a reviewer accepts this exact proposal and scene revision. */
export function planScenePlaceholdersV1(
	receipt: SceneCellReviewReceiptV1,
	decision: SceneCellReviewerDecisionV1 | null,
	currentSceneRevision: string,
): ScenePlaceholderPlanV1 {
	if (receipt.status !== 'PROPOSED' || !receipt.proposalSha256) return { ok: false, reason: 'NO_PROPOSAL' };
	if (!decision || decision.decision !== 'ACCEPTED') return { ok: false, reason: 'REVIEW_NOT_ACCEPTED' };
	if (!Number.isSafeInteger(decision.reviewerId) || decision.reviewerId <= 0) return { ok: false, reason: 'REVIEWER_REQUIRED' };
	if (decision.proposalSha256 !== receipt.proposalSha256) return { ok: false, reason: 'PROPOSAL_HASH_MISMATCH' };
	if (`sha256:${sha256Hex(stableStringify(receipt.placements))}` !== receipt.proposalSha256) {
		return { ok: false, reason: 'PROPOSAL_CONTENT_CHANGED' };
	}
	if (!currentSceneRevision || decision.sceneRevision !== currentSceneRevision) return { ok: false, reason: 'SCENE_REVISION_STALE' };
	return {
		ok: true,
		sceneRevision: currentSceneRevision,
		placeholders: receipt.placements.map((placement) => ({ ...placement, admission: 'ILLUSTRATIVE_ONLY' as const })),
	};
}
