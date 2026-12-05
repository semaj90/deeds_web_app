import { describe, expect, it } from 'vitest';
import { buildKagLangfuseTraceMetadataV1 } from './trace-kag-run.js';

describe('buildKagLangfuseTraceMetadataV1', () => {
	it('retains only bounded operational counts and model identity', () => {
		const metadata = buildKagLangfuseTraceMetadataV1({
			query: 'private legal prompt',
			selectedCards: [{ sourceRef: 'private/path.md', body: 'private evidence' }],
			mcpCalls: [{ tool: 'atlas.query', input: { query: 'private query' }, output: 'private answer' }],
			cacheHits: 2,
			bifrostModel: 'gemma4-legal-iq4xs-direct.gguf',
			error: undefined,
		});

		expect(metadata).toEqual({
			queryLength: Buffer.byteLength('private legal prompt', 'utf8'),
			cardsCount: 1,
			callCount: 1,
			cacheHits: 2,
			model: 'gemma4-legal-iq4xs-direct.gguf',
			hasError: false,
		});
		expect(JSON.stringify(metadata)).not.toMatch(/private|atlas\.query/);
	});
});
