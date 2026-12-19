import { createAtlasSearchAdapter, type AtlasSearchResponse } from '../retrieval/search-runtime-adapter.js';
import type { RlmSearchRequest, RlmSearchResult } from './rlm-contract.js';

export interface RlmSearchCache {
	get(key: string): Promise<string | null>;
	set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>;
}

export function createRlmSearchAdapter(options: {
	cache?: RlmSearchCache;
	search?: (request: RlmSearchRequest) => Promise<AtlasSearchResponse>;
	cacheTtlSeconds?: number;
}) {
	const search = options.search ?? (async (request: RlmSearchRequest) => createAtlasSearchAdapter().search({
		query: request.query,
		topK: request.topK,
		filters: request.filters,
		workspaceRevision: request.workspaceRevision,
	}));

	return {
		async search(request: RlmSearchRequest): Promise<RlmSearchResult> {
			// Raw responses lack descriptor-only and current authorization admission.
			// Cache only through the qualified ACE/BitFrost owner.
			const started = Date.now();
			const response = await search(request);
			const result: RlmSearchResult = {
				response,
				trace: {
					requestId: request.requestId,
					workspaceRevision: request.workspaceRevision,
					policyRevision: request.policyRevision,
					depthReached: 0,
					subcalls: 1,
					steps: [{
						sequence: 0,
						kind: 'SEARCH',
						query: request.query,
						selectedCanonicalIds: response.topPacketKeys,
						cacheStatus: 'BYPASS',
						durationMs: Date.now() - started,
					}],
					status: 'COMPLETED',
				},
			};
			return result;
		},
	};
}
