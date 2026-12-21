import { createAtlasSearchAdapter, type AtlasSearchResponse } from '../retrieval/search-runtime-adapter.js';
import type { RlmSearchRequest, RlmSearchResult } from './rlm-contract.js';
import type { VerifiedContextWorkspaceScopeV1 } from '../execution/verified-context-service-v1.js';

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
	/** Current server-verified grant and source revisions for the default read-only runtime. */
	actorGrant?: VerifiedContextWorkspaceScopeV1 & { expiresAt?: string; revoked?: boolean };
	sourceRevisionByRef?: Readonly<Record<string, string>>;
	/** Trusted packet-to-source binding from the same frozen candidate snapshot. */
	sourceRefByPacketKey?: Readonly<Record<string, string>>;
}

export interface RlmSearchCache {
	get(key: string): Promise<string | null>;
	set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>;
}

export function createRlmSearchAdapter(options: {
	cache?: RlmSearchCache;
	search?: (request: RlmSearchRequest, signal: AbortSignal, scope: RlmSearchScopeV1) => Promise<AtlasSearchResponse>;
	resolveScope?: (request: RlmSearchRequest, signal: AbortSignal) => Promise<RlmSearchScopeV1 | null>;
	cacheTtlSeconds?: number;
}) {
	const search = options.search ?? (async (request: RlmSearchRequest, signal: AbortSignal, scope: RlmSearchScopeV1) => {
		const grant = scope.actorGrant;
		const revisions = scope.sourceRevisionByRef;
		if (!grant || grant.status !== 'AUTHORIZED' || grant.revoked || grant.workspaceRevision !== request.workspaceRevision
			|| !grant.expiresAt || !Number.isFinite(Date.parse(grant.expiresAt)) || Date.parse(grant.expiresAt) <= Date.now()
			|| !revisions || grant.allowedSourceRefs.some(ref => !/^sha256:[a-f0-9]{64}$/.test(revisions[ref] ?? ''))) {
			throw new Error('RLM_SEARCH_GRANT_REQUIRED');
		}
		return createAtlasSearchAdapter({ userId: grant.actorId, readOnly: true }).search({
			query: request.query, topK: request.topK, workspaceId: grant.workspaceId,
			workspaceRevision: request.workspaceRevision,
			filters: { includeGenerated: false, includeLegacy: false, sourceRefs: grant.allowedSourceRefs },
		}, { signal, runId: request.requestId, actorGrant: grant, requireActorGrant: true, sourceRevisionByRef: revisions });
	});

	return {
		async search(input: RlmSearchRequest): Promise<RlmSearchResult> {
			// Capture the caller's request before any asynchronous authority reads.
			// A mutable environment must not expand the admitted candidate set in flight.
			let request: RlmSearchRequest;
			try { request = structuredClone(input); }
			catch { throw new Error('RLM_ENVIRONMENT_INVALID'); }
			// Raw responses lack descriptor-only and current authorization admission.
			// Cache only through the qualified ACE/BitFrost owner.
			const started = Date.now();
			const env = request.environment;
			if (!env || !options.resolveScope || !env.permittedOperations.includes('FILTER')
				|| !Number.isFinite(env.maxWallClockMs) || env.maxWallClockMs <= 0
				|| !Number.isFinite(request.budget.deadlineMs) || request.budget.deadlineMs <= 0
				|| !Number.isSafeInteger(env.maxCandidateExpansion) || env.maxCandidateExpansion < 0
				|| !Number.isSafeInteger(request.budget.maxPacketsHydrated) || request.budget.maxPacketsHydrated < 0
				|| (request.budget.maxCandidateExpansion !== undefined && (!Number.isSafeInteger(request.budget.maxCandidateExpansion) || request.budget.maxCandidateExpansion < 0))
				|| (request.topK !== undefined && (!Number.isSafeInteger(request.topK) || request.topK < 1))) {
				throw new Error('RLM_ENVIRONMENT_INVALID');
			}
			const maxExpansion = Math.min(env.maxCandidateExpansion, request.budget.maxCandidateExpansion ?? Infinity,
				request.budget.maxPacketsHydrated, request.topK ?? Infinity);
			if (maxExpansion < 1) throw new Error('RLM_ENVIRONMENT_INVALID');
			const deadline = Math.min(env.maxWallClockMs, request.budget.deadlineMs);
			const controller = new AbortController();
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					const error = new Error('RLM_DEADLINE_EXCEEDED');
					controller.abort(error);
					reject(error);
				}, deadline);
			});
			try {
			const run = async () => {
			const observedScope = await options.resolveScope!(request, controller.signal);
			controller.signal.throwIfAborted();
			// The scope owner may reuse a mutable map across reads. Keep the first
			// observation independent so the final read detects revocation or changes.
			const scope = observedScope && { ...observedScope, packetKeysByOrdinal: new Map(observedScope.packetKeysByOrdinal),
				actorGrant: observedScope.actorGrant && structuredClone(observedScope.actorGrant),
				sourceRevisionByRef: observedScope.sourceRevisionByRef && { ...observedScope.sourceRevisionByRef },
				sourceRefByPacketKey: observedScope.sourceRefByPacketKey && { ...observedScope.sourceRefByPacketKey } };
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
			if (!options.search && !scope.actorGrant) throw new Error('RLM_SEARCH_GRANT_REQUIRED');
			if (scope.actorGrant || scope.sourceRevisionByRef || scope.sourceRefByPacketKey) {
				if (!scope.actorGrant || !scope.sourceRevisionByRef || !scope.sourceRefByPacketKey
					|| [...allowed].some(key => {
						const ref = scope.sourceRefByPacketKey?.[key];
						return !ref || !scope.actorGrant!.allowedSourceRefs.includes(ref)
							|| !/^sha256:[a-f0-9]{64}$/.test(scope.sourceRevisionByRef?.[ref] ?? '');
					})) throw new Error('RLM_CANDIDATE_SCOPE_MISMATCH');
			}
			const response = await search({ ...request, topK: maxExpansion }, controller.signal, scope);
			controller.signal.throwIfAborted();
			const current = await options.resolveScope!(request, controller.signal);
			controller.signal.throwIfAborted();
			if (!current || current.workspaceRevision !== scope.workspaceRevision
				|| current.policyRevision !== scope.policyRevision
				|| current.taxonomyRevision !== scope.taxonomyRevision
				|| current.ontologyRevision !== scope.ontologyRevision
				|| current.contextArtifactId !== scope.contextArtifactId
				|| current.candidateSnapshotRevision !== scope.candidateSnapshotRevision
				|| current.ordinalMapChecksum !== scope.ordinalMapChecksum
				|| JSON.stringify(current.actorGrant) !== JSON.stringify(scope.actorGrant)
				|| JSON.stringify(current.sourceRevisionByRef) !== JSON.stringify(scope.sourceRevisionByRef)
				|| JSON.stringify(current.sourceRefByPacketKey) !== JSON.stringify(scope.sourceRefByPacketKey)
				|| (current.actorGrant?.expiresAt !== undefined && Date.parse(current.actorGrant.expiresAt) <= Date.now())
				|| env.candidateOrdinals.some(ordinal => current.packetKeysByOrdinal.get(ordinal) !== priorKeys.get(ordinal))) {
				throw new Error('RLM_CANDIDATE_SCOPE_MISMATCH');
			}
			const keys = response.packets.map(p => p.packet_key);
			if (!Number.isSafeInteger(maxExpansion) || maxExpansion < 0 || keys.length > maxExpansion
				|| keys.some(key => !key || !allowed.has(key)) || new Set(keys).size !== keys.length
				|| response.topPacketKeys.some(key => !allowed.has(key) || !keys.includes(key))
				|| response.packets.some(p => {
					if (p.workspace_revision !== request.workspaceRevision) return true;
					if (!scope.sourceRefByPacketKey) return false;
					const ref = scope.sourceRefByPacketKey[p.packet_key ?? ''];
					return !ref || p.source_ref !== ref || p.source_revision !== scope.sourceRevisionByRef?.[ref];
				})) {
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
