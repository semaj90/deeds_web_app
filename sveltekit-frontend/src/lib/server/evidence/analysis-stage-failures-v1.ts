/** Stage failures behind a job that still completed with partial analysis. */
export interface AnalysisStageFailureV1 {
	stage: string;
	status: string;
	error: string;
}

export const STAGE_ERROR_NOT_RECORDED_V1 = 'NO_ERROR_TEXT_RECORDED';
const MAX_STAGE_ERROR_CHARS = 180;
const MAX_STAGE_SUMMARY_CHARS = 1_000;

const FAILED_STATUSES: Record<string, readonly string[]> = {
	transcription: ['FAILED', 'TRANSCRIPTION_BINARY_UNAVAILABLE'],
	keyframes: ['FAILED'],
	yolo: ['FAILED', 'UNAVAILABLE'],
	adaptiveKeyframeSelection: ['FAILED'],
	audioEmbedding: ['UNAVAILABLE'],
};

function record(value: unknown): Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? value as Record<string, unknown>
		: {};
}

function failure(stage: string, status: string, error: unknown): AnalysisStageFailureV1 {
	return {
		stage,
		status,
		error: typeof error === 'string' && error.trim()
			? error.slice(0, MAX_STAGE_ERROR_CHARS)
			: STAGE_ERROR_NOT_RECORDED_V1,
	};
}

/** Accepts a video analysis receipt (`substages` plus top-level statuses). Other shapes yield none. */
export function collectAnalysisStageFailuresV1(analysis: unknown): AnalysisStageFailureV1[] {
	const root = record(analysis);
	const substages = record(root.substages);
	const failures: AnalysisStageFailureV1[] = [];
	for (const [stage, failed] of Object.entries(FAILED_STATUSES)) {
		const { status, error } = record(substages[stage]);
		if (typeof status === 'string' && failed.includes(status)) failures.push(failure(stage, status, error));
	}
	if (root.embeddingStatus === 'UNAVAILABLE') {
		failures.push(failure('contentEmbedding', 'UNAVAILABLE', root.embeddingError));
	}
	if (root.skimPreviewStatus === 'FAILED') {
		failures.push(failure('skimPreview', 'FAILED', root.skimPreviewError));
	}
	if (root.motionSampleStatus === 'FAILED') {
		failures.push(failure('motionSampling', 'FAILED', root.motionSampleError));
	}
	return failures;
}

/** One-line reason for a job's error column; null when nothing failed. */
export function summarizeAnalysisStageFailuresV1(failures: unknown): string | null {
	if (!Array.isArray(failures) || failures.length === 0) return null;
	const parts = failures.map((entry) => {
		const { stage, status, error } = record(entry);
		return `${String(stage)} ${String(status)}: ${String(error)}`;
	});
	return `STAGE_FAILURES: ${parts.join('; ')}`.slice(0, MAX_STAGE_SUMMARY_CHARS);
}
