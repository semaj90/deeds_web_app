// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	analysisRevisionState,
	detectorRevision,
	sourceRevisionOf,
	synthesisCacheKey,
	yoloCacheKey
} from './analysis-cache-identity-v1.js';

const revision = sourceRevisionOf(Buffer.from('original bytes'));
const base = { caseId: 'case-a', evidenceId: 'ev-1', sourceRevision: revision, model: 'model-a', prompt: 'prompt' };

describe('analysis cache identity', () => {
	it('separates synthesis by case, source bytes, model and prompt', () => {
		const keys = [
			base,
			{ ...base, caseId: 'case-b' },
			{ ...base, sourceRevision: sourceRevisionOf(Buffer.from('replaced bytes')) },
			{ ...base, model: 'model-b' },
			{ ...base, prompt: 'prompt with new detections' }
		].map(synthesisCacheKey);
		expect(new Set(keys).size).toBe(keys.length);
		expect(synthesisCacheKey({ ...base })).toBe(keys[0]);
	});

	it('refuses a synthesis key without an exact source revision', () => {
		expect(() => synthesisCacheKey({ ...base, sourceRevision: 'latest' })).toThrow('ANALYSIS_SOURCE_REVISION_INVALID');
	});

	it('separates detections by detector weights', () => {
		expect(yoloCacheKey('yolo:', revision, 'a')).not.toBe(yoloCacheKey('yolo:', revision, 'b'));
		expect(detectorRevision({})).toBe('unpinned');
		expect(detectorRevision({ YOLO_MODEL_SHA256: ' ABC ' })).toBe('abc');
	});

	const now = { detectorRevision: 'w1', synthesisModel: 'model-a', promptRevision: 'p1' };
	const saved = (identity: object = {}, stages: object = { yolo: {}, synthesis: {} }) => ({
		...stages,
		analysisIdentity: { sourceRevision: revision, ...now, ...identity }
	});

	it('marks analysis of earlier bytes stale and old rows unverified', () => {
		expect(analysisRevisionState(saved(), revision, now)).toBe('CURRENT');
		expect(analysisRevisionState(saved(), sourceRevisionOf(Buffer.from('replaced bytes')), now)).toBe('STALE');
		expect(analysisRevisionState({ yolo: null }, revision, now)).toBe('UNVERIFIED');
		expect(analysisRevisionState(null, revision, now)).toBe('UNVERIFIED');
		expect(analysisRevisionState(saved(), null, now)).toBe('UNVERIFIED');
	});

	it.each([{ detectorRevision: 'w0' }, { synthesisModel: 'model-old' }, { promptRevision: 'p0' }])(
		'marks an analysis from another revision stale: %o',
		(identity) => expect(analysisRevisionState(saved(identity), revision, now)).toBe('STALE')
	);

	it('does not compare a stage that did not run', () => {
		const noLlm = { synthesisModel: null, promptRevision: null };
		expect(analysisRevisionState(saved(noLlm, { yolo: {}, synthesis: null }), revision, now)).toBe('CURRENT');
		expect(analysisRevisionState(saved({ detectorRevision: 'w0' }, { yolo: null, synthesis: {} }), revision, now)).toBe('CURRENT');
	});

	it('never calls unpinned detections current, and a known mismatch still wins', () => {
		const unpinned = { ...now, detectorRevision: 'unpinned' };
		expect(analysisRevisionState(saved({ detectorRevision: 'unpinned' }), revision, unpinned)).toBe('UNVERIFIED');
		expect(analysisRevisionState(saved(), revision, unpinned)).toBe('UNVERIFIED');
		expect(analysisRevisionState(saved({ detectorRevision: 'unpinned', promptRevision: 'p0' }), revision, now)).toBe('STALE');
	});

	it('does not call a synthesis without a recorded model current', () => {
		expect(analysisRevisionState(saved({ synthesisModel: null }), revision, now)).toBe('UNVERIFIED');
	});
});
