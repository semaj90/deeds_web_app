import { describe, expect, it } from 'vitest';
import { compressContext } from './centroid-compression.js';

describe('centroid-compression', () => {
	it('uses structured JSON replacement so quotes/newlines in summary never break JSON', () => {
		const payload = JSON.stringify({
			candidates: [
				{ feature_id: 'auth.session', score: 0.91, body: 'long raw body' },
				{ feature_id: 'other.node', score: 0.5, body: 'untouched' },
			],
		});
		const compressed = new Map<string, string>([
			['auth.session', 'Summary with "quotes"\nand newline'],
		]);
		const out = compressContext([{ role: 'user', content: payload }], compressed);
		const parsed = JSON.parse(out[0].content) as { candidates: Array<Record<string, unknown>> };
		expect(parsed.candidates[0]).toEqual({
			feature_id: 'auth.session',
			_summary: 'Summary with "quotes"\nand newline',
		});
		expect(parsed.candidates[1]).toEqual({
			feature_id: 'other.node',
			score: 0.5,
			body: 'untouched',
		});
	});
});
