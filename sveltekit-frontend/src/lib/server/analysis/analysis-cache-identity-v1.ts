import { createHash } from 'node:crypto';

/** Bump when the synthesis prompt template or its JSON output shape changes. */
export const EVIDENCE_SYNTHESIS_PROMPT_REVISION = 'evidence-synthesis-prompt.v1';

const SOURCE_REVISION = /^sha256:[0-9a-f]{64}$/;

export interface AnalysisIdentityV1 {
	schema: 'atlas.evidence-analysis-identity.v1';
	sourceRevision: string;
	detectorRevision: string;
	synthesisModel: string | null;
	promptRevision: string | null;
}

export type AnalysisRevisionState = 'CURRENT' | 'STALE' | 'UNVERIFIED';

const digest = (parts: readonly string[]) =>
	createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export function sourceRevisionOf(bytes: Uint8Array): string {
	return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** An unpinned detector is named as such: two unpinned models are not told apart. */
export function detectorRevision(env: Record<string, string | undefined> = process.env): string {
	return env.YOLO_MODEL_SHA256?.trim().toLowerCase() || 'unpinned';
}

export function yoloCacheKey(prefix: string, sourceRevision: string, detector: string): string {
	return `${prefix}v2:${digest([sourceRevision, detector])}`;
}

/** The full prompt is part of the key, so changed text, detections or tags never reuse an old answer. */
export function synthesisCacheKey(input: {
	caseId: string | null;
	evidenceId: string;
	sourceRevision: string;
	model: string;
	prompt: string;
}): string {
	const { caseId, evidenceId, sourceRevision, model, prompt } = input;
	if (!SOURCE_REVISION.test(sourceRevision)) throw new Error('ANALYSIS_SOURCE_REVISION_INVALID');
	return `llm_synthesis:v2:${evidenceId}:${digest([caseId ?? '', evidenceId, sourceRevision, model, EVIDENCE_SYNTHESIS_PROMPT_REVISION, prompt])}`;
}

/** What a new analysis would use now. */
export interface CurrentAnalysisRevisionV1 {
	detectorRevision: string;
	synthesisModel: string;
	promptRevision: string;
}

export function currentAnalysisRevision(synthesisModel: string): CurrentAnalysisRevisionV1 {
	return {
		detectorRevision: detectorRevision(),
		synthesisModel,
		promptRevision: EVIDENCE_SYNTHESIS_PROMPT_REVISION
	};
}

export function analysisRevisionDigest(current: CurrentAnalysisRevisionV1): string {
	return digest([current.detectorRevision, current.synthesisModel, current.promptRevision]);
}

/**
 * Compare a stored analysis with the current evidence bytes and analysis revisions.
 * - STALE: a recorded source, detector, model or prompt revision is known to differ.
 * - UNVERIFIED: nothing is known to differ, but something needed to prove a match is missing. Detections
 *   from an unpinned detector land here, because the name `unpinned` does not identify any weights.
 * A stage that produced nothing is not compared, so an analysis without LLM synthesis can be CURRENT.
 */
export function analysisRevisionState(
	result: unknown,
	currentSourceRevision: unknown,
	current: CurrentAnalysisRevisionV1
): AnalysisRevisionState {
	const stored = result as {
		analysisIdentity?: Partial<AnalysisIdentityV1>;
		yolo?: unknown;
		synthesis?: unknown;
	} | null;
	const recorded = stored?.analysisIdentity;
	const isSource = (value: unknown) => typeof value === 'string' && SOURCE_REVISION.test(value);
	if (!recorded || !isSource(recorded.sourceRevision) || !isSource(currentSourceRevision)) return 'UNVERIFIED';

	const pairs: [string | null | undefined, string][] = [[recorded.sourceRevision, currentSourceRevision as string]];
	if (stored.yolo) pairs.push([recorded.detectorRevision, current.detectorRevision]);
	if (stored.synthesis || recorded.synthesisModel || recorded.promptRevision) {
		pairs.push([recorded.synthesisModel, current.synthesisModel], [recorded.promptRevision, current.promptRevision]);
	}
	const known = (value: string | null | undefined) => !!value && value !== 'unpinned';
	if (pairs.some(([was, now]) => known(was) && known(now) && was !== now)) return 'STALE';
	return pairs.every(([was, now]) => known(was) && known(now)) ? 'CURRENT' : 'UNVERIFIED';
}
