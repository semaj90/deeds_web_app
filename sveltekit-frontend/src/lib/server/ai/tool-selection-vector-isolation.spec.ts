import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectToolsForQuery } from './tool-selection.js';

describe('tool selector representation isolation', () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		vi.restoreAllMocks();
	});

	it('uses bounded local selection without contacting legacy embedding or vector stores', async () => {
		const fetchMock = vi.fn<typeof fetch>();
		globalThis.fetch = fetchMock;

		const result = await selectToolsForQuery({
			query: 'find the AST symbol and source span retrieval tools',
			topK: 5,
		});

		expect(fetchMock).not.toHaveBeenCalled();
		expect(result.source).toBe('fallback');
		expect(result.embed_ok).toBe(false);
		expect(result.mcp_names.length).toBeLessThanOrEqual(5);
		expect(result.selection_trace.selector_source).toBe('fallback');
	});

	it('uses the existing local lexical catalog ranker for fallback ordering', async () => {
		const result = await selectToolsForQuery({
			query: 'ripgrep codebase relative paths',
			topK: 12,
	});

		expect(result.source).toBe('fallback');
		expect(result.mcp_names).toContain('codebase.rg_search');
	});
});
