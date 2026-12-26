import { describe, expect, it } from 'vitest';
import {
	COMPLETE_MESSAGE_V1,
	PARTIAL_MESSAGE_V1,
	readAnalysisCompletionV1,
} from './analysis-completion-state-v1.js';

const failure = { stage: 'transcription', status: 'FAILED', error: 'boom' };

describe('readAnalysisCompletionV1', () => {
	it('reports partial analysis and the failed stages from SSE JSON text', () => {
		const state = readAnalysisCompletionV1(JSON.stringify({ analysisStatus: 'PARTIAL', stageFailures: [failure] }));
		expect(state).toEqual({ partial: true, stageFailures: [failure], message: PARTIAL_MESSAGE_V1 });
	});

	it('treats a detail job row with stage failures as partial', () => {
		expect(readAnalysisCompletionV1({ status: 'completed', stageFailures: [failure] }).partial).toBe(true);
	});

	it('stays complete for clean, empty or malformed input', () => {
		for (const input of [undefined, '', 'not json', {}, { stageFailures: null }, { stageFailures: [null, {}] }]) {
			expect(readAnalysisCompletionV1(input)).toEqual({
				partial: false,
				stageFailures: [],
				message: COMPLETE_MESSAGE_V1,
			});
		}
	});

	it('keeps PARTIAL even without a readable stage list', () => {
		expect(readAnalysisCompletionV1({ analysisStatus: 'PARTIAL' }).partial).toBe(true);
	});
});
