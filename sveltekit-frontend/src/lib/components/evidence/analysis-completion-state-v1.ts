/** Client view of the server's partial-analysis fields (`analysisStatus`, `stageFailures`). */
export interface ClientStageFailureV1 {
	stage: string;
	status: string;
	error: string;
}

export interface AnalysisCompletionStateV1 {
	partial: boolean;
	stageFailures: ClientStageFailureV1[];
	message: string;
}

export const COMPLETE_MESSAGE_V1 = 'Processing complete.';
export const PARTIAL_MESSAGE_V1 = 'Processing finished with failed stages. Analysis is partial.';

/** Accepts the SSE `complete` payload (object or JSON text) or a job row from the detail route. */
export function readAnalysisCompletionV1(input: unknown): AnalysisCompletionStateV1 {
	let value = input;
	if (typeof value === 'string') {
		try {
			value = JSON.parse(value);
		} catch {
			value = null;
		}
	}
	const root = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
	const stageFailures = (Array.isArray(root.stageFailures) ? root.stageFailures : []).flatMap(
		(entry): ClientStageFailureV1[] => {
			const item = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
			if (typeof item.stage !== 'string' || !item.stage) return [];
			return [{
				stage: item.stage.slice(0, 80),
				status: typeof item.status === 'string' ? item.status.slice(0, 80) : 'FAILED',
				error: typeof item.error === 'string' ? item.error.slice(0, 180) : '',
			}];
		},
	);
	const partial = root.analysisStatus === 'PARTIAL' || stageFailures.length > 0;
	return { partial, stageFailures, message: partial ? PARTIAL_MESSAGE_V1 : COMPLETE_MESSAGE_V1 };
}
