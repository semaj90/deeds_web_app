import { describe, expect, it } from 'vitest';
import {
	extractSymbolAwareQueryKeywordsV1,
	filterStoredTaskKeywordsV1,
	suggestTaskAndCodeAutocompleteV1,
} from './task-code-autocomplete-v1.js';

describe('Rec 3 + Rec 5: filtered task/code autocomplete & symbol-aware intent keywords', () => {
	const SYMBOLS = [
		{
			stableSymbolId: 'sym:engram:1',
			canonicalName: 'recordAgenticProposalEngram',
			symbolKind: 'function',
			sourceRef: 'sveltekit-frontend/src/lib/server/ai/engram-registry.ts',
		},
		{
			stableSymbolId: 'sym:engram:2',
			canonicalName: 'lookupEngramHistoricalMemoryV1',
			symbolKind: 'function',
			sourceRef: 'sveltekit-frontend/src/lib/server/ai/engram-memory.ts',
		},
		{
			stableSymbolId: 'sym:ace:1',
			canonicalName: 'assembleMeasuredMmrPromptContextV1',
			symbolKind: 'function',
			sourceRef: 'sveltekit-frontend/src/lib/server/ace/ace-prompt-context-caller-v1.ts',
		},
	];

	const TASKS = [
		{
			taskId: 'ACEPKT-21',
			title: 'Historical memory lookup in engram-memory.ts',
			keywords: ['chat', 'task', 'engram', 'memory', 'lookup', 'file'],
		},
		{
			taskId: 'ACEPKT-22',
			title: 'MMR and measured assembly',
			keywords: ['chat', 'mmr', 'tokenizer', 'context', 'manifest'],
		},
	];

	it('filters generic stopwords like "chat" and ranks symbols + task keywords for autocomplete', () => {
		expect(filterStoredTaskKeywordsV1(['chat', 'task', 'engram', 'memory', 'file'])).toEqual([
			'engram',
			'memory',
		]);

		const res = suggestTaskAndCodeAutocompleteV1('engram', { tasks: TASKS, symbols: SYMBOLS });
		expect(res.suggestions.map((s) => s.value)).toContain('engram');
		expect(res.suggestions.map((s) => s.value)).toContain('recordAgenticProposalEngram');
		expect(res.suggestions.map((s) => s.value)).not.toContain('chat');
		expect(res.canonicalAuthority).toBe(false);
		expect(res.writesPerformed).toBe(false);
	});

	it('resolves "engram registry proposal write failure" to recordAgenticProposalEngram instead of domain general', () => {
		const intent = extractSymbolAwareQueryKeywordsV1(
			'engram registry proposal write failure',
			SYMBOLS,
		);
		expect(intent.inferredDomainHint).toBe('memory_and_cache');
		expect(intent.matchedSymbols[0]?.canonicalName).toBe('recordAgenticProposalEngram');
		expect(intent.matchedSymbols[0]?.matchedTokens).toEqual(
			expect.arrayContaining(['engram', 'registry', 'proposal']),
		);
		expect(intent.canonicalAuthority).toBe(false);
		expect(intent.writesPerformed).toBe(false);
	});
});
