import { createAtlasSearchAdapter, type AtlasSearchResponse } from '../retrieval/search-runtime-adapter.js';
import type { RlmSearchRequest, RlmSearchResult } from './rlm-contract.js';

/** Supplied by the trusted server-side snapshot/policy owner, never by the caller. */
export interface RlmSearchScopeV1 {
	workspaceRevision: string;
	policyRevision: string;
	taxonomyRevision?: string;
	ontologyRevision?: string;
	contextArtifactId: string;
	candidateSnapshotRevision: string;
	ordinalMapChecksum: string;
	packetKeysByOrdinal: ReadonlyMap<number, string>;
}

export interface RlmSearchCache {
	get(key: string): Promise<string | null>;
	set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>;
}

export function createRlmSearchAdapter(options: {
	cache?: RlmSearchCache;
	search?: (request: RlmSearchRequest) => Promise<AtlasSearchResponse>;
	resolveScope?: (request: RlmSearchRequest) => Promise<RlmSearchScopeV1 | null>;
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
			const env = request.environment;
			if (!env || !options.resolveScope || !env.permittedOperations.includes('FILTER')
				|| !Number.isFinite(env.maxWallClockMs) || env.maxWallClockMs <= 0
				|| !Number.isFinite(request.budget.deadlineMs) || request.budget.deadlineMs <= 0) {
				throw new Error('RLM_ENVIRONMENT_INVALID');
			}
			const deadline = Math.min(env.maxWallClockMs, request.budget.deadlineMs);
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error('RLM_DEADLINE_EXCEEDED')), deadline);
			});
			try {
			const run = async () => {
			const scope = await options.resolveScope!(request);
			if (!scope || scope.workspaceRevision !== request.workspaceRevision
				|| scope.contextArtifactId !== env.contextArtifactId
				|| scope.policyRevision !== request.policyRevision
				|| scope.taxonomyRevision !== request.taxonomyRevision
				|| scope.ontologyRevision !== request.ontologyRevision
				|| scope.candidateSnapshotRevision !== env.candidateSnapshotRevision
				|| scope.ordinalMapChecksum !== env.ordinalMapChecksum
				|| new Set(env.candidateOrdinals).size !== env.candidateOrdinals.length) {
				throw new Error('RLM_ENVIRONMENT_INVALID');
			}
			const allowed = new Set(env.candidateOrdinals.map(ordinal => {
				const key = Number.isSafeInteger(ordinal) && ordinal >= 0 ? scope.packetKeysByOrdinal.get(ordinal) : undefined;
				if (!key) throw new Error('RLM_ENVIRONMENT_INVALID');
				return key;
			}));
			const priorKeys = new Map(env.candidateOrdinals.map(ordinal => [ordinal, scope.packetKeysByOrdinal.get(ordinal)]));
			const response = await search(request);
			const current = await options.resolveScope!(request);
			if (!current || current.workspaceRevision !== scope.workspaceRevision
				|| current.policyRevision !== scope.policyRevision
				|| current.taxonomyRevision !== scope.taxonomyRevision
				|| current.ontologyRevision !== scope.ontologyRevision
				|| current.contextArtifactId !== scope.contextArtifactId
				|| current.candidateSnapshotRevision !== scope.candidateSnapshotRevision
				|| current.ordinalMapChecksum !== scope.ordinalMapChecksum
				|| env.candidateOrdinals.some(ordinal => current.packetKeysByOrdinal.get(ordinal) !== priorKeys.get(ordinal))) {
				throw new Error('RLM_CANDIDATE_SCOPE_MISMATCH');
			}
			const keys = response.packets.map(p => p.packet_key);
			if (keys.some(key => !key || !allowed.has(key)) || new Set(keys).size !== keys.length
				|| response.topPacketKeys.some(key => !allowed.has(key) || !keys.includes(key))
				|| response.packets.some(p => p.workspace_revision !== request.workspaceRevision)) {
				throw new Error('RLM_CANDIDATE_SCOPE_MISMATCH');
			}
			return response;
			};
			const response = await Promise.race([run(), timeout]);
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
			} finally {
				if (timer) clearTimeout(timer);
			}
		},
	};
}
