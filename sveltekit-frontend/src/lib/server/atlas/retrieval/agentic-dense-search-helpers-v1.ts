/**
 * Bounded Agentic Dense Search Tool Helpers + Symbol Registry + GRPO Advantage (v1).
 *
 * Exposes the 10 read-only agentic dense search operations through existing
 * Parent Atlas owners (taskId, deadlineMs, candidateLimit, server-side auth,
 * representationId isolation) without creating a duplicate canonical store or RRF owner.
 */
import { z } from 'zod';
import {
	buildAgenticDenseSearchQueryV1,
	type IsolatedRepresentationFamilyV1,
} from '../tensors/codebase-semantic-mlp-context-v1.js';
import {
	filterTopology4dHilbertRangeV1,
	type Hilbert4dBitsV1,
	type Topology4dCandidateV1,
} from './hilbert-4d-hamming128-bridge-v1.js';
import type { HypergraphRetrievalResultV1 } from './hypergraph-retrieval-v1.js';

export const SymbolRegistryRecordV1Schema = z.object({
	symbol_id: z.string().min(1),
	symbol: z.string().min(1),
	language: z.string().min(1),
	kind: z.string().min(1),
	source_ref: z.string().min(1),
	source_revision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	start_byte: z.number().int().nonnegative(),
	end_byte: z.number().int().positive(),
	feature_label: z.string().min(1),
	concept_ids: z.array(z.string()),
	representation_id: z.string().min(1),
	vector_ref: z.string().min(1),
	relationships: z.array(z.string()),
}).strict().refine((record) => record.end_byte > record.start_byte, 'SYMBOL_EVIDENCE_SPAN_INVALID');

export type SymbolRegistryRecordV1 = z.infer<typeof SymbolRegistryRecordV1Schema>;

export interface AgenticSearchBudgetV1 {
	taskId: string;
	deadlineMs: number;
	candidateLimit: number;
	authorized: boolean;
}

/** Optional graph context for synthesis. It is advisory and never citation authority. */
export interface AgenticSynthesisAdvisoryContextV1 {
	status: 'ADVISORY_ONLY';
	hypergraph: HypergraphRetrievalResultV1 | null;
}

/** Retrieval hit with an exact source-relative UTF-8 byte range from its index owner. */
export interface AgenticRetrievedHitV1 {
	id: string;
	sourceRef: string;
	sourceRevision: string;
	startByte: number;
	endByte: number;
	score: number;
}

export function assertAgenticBudgetV1(budget: AgenticSearchBudgetV1): void {
	if (!budget.authorized) throw new Error('AGENTIC_SEARCH_UNAUTHORIZED');
	if (!budget.taskId.trim()) throw new Error('AGENTIC_TASK_ID_REQUIRED');
	if (!Number.isFinite(budget.deadlineMs) || budget.deadlineMs <= 0 ||
		!Number.isSafeInteger(budget.candidateLimit) || budget.candidateLimit <= 0) {
		throw new Error('AGENTIC_BUDGET_INVALID');
	}
}

/** GRPO group-relative advantage: A_i = (r_i - mean(r)) / (std(r) + eps). */
export function computeGrpoGroupAdvantagesV1(rewards: readonly number[], eps = 1e-8): number[] {
	if (!rewards.length) return [];
	for (const r of rewards) {
		if (!Number.isFinite(r)) throw new Error('GRPO_REWARD_NON_FINITE');
	}
	const mean = rewards.reduce((s, r) => s + r, 0) / rewards.length;
	const variance = rewards.reduce((s, r) => s + (r - mean) ** 2, 0) / rewards.length;
	const std = Math.sqrt(variance);
	return rewards.map((r) => (r - mean) / (std + eps));
}

export interface AgenticDenseSearchDepsV1 {
	lookupSymbol: (symbol: string, limit: number) => Promise<SymbolRegistryRecordV1[]>;
	searchLexicalAst: (query: string, limit: number) => Promise<AgenticRetrievedHitV1[]>;
	searchDenseBackend: (encodedQuery: string, representationId: IsolatedRepresentationFamilyV1, limit: number, signal?: AbortSignal) => Promise<AgenticRetrievedHitV1[]>;
	scoreHamming: (querySig: Uint8Array, maxRadius: number, limit: number) => Promise<Array<{ id: string; distance: number }>>;
	expandGraphBounded: (seedIds: readonly string[], maxHops: number, limit: number) => Promise<Array<{ fromId: string; toId: string; relation: string }>>;
	rescoreExactTopK: (queryVec: Float32Array, candidateIds: readonly string[], k: number) => Promise<Array<{ id: string; score: number; backend: string }>>;
	/**
	 * Production adapters must compose the authenticated source-readback owner and
	 * return the exact bytes/range plus independently resolved source/workspace revisions.
	 * Caller-provided path/hash pairs are not sufficient evidence.
	 */
	readVerifiedSpan: (
		sourceRef: string,
		startByte: number,
		endByte: number,
		expectedWorkspaceRevision: string,
		expectedSourceRevision: string,
	) => Promise<{
		sourceRef: string;
		text: string;
		workspaceRevision: string;
		sourceRevision: string;
		startByte: number;
		endByte: number;
		spanSha256: string;
	}>;
	synthesizeRecommendation: (
		query: string,
		verifiedSpans: readonly string[],
		advisoryContext?: AgenticSynthesisAdvisoryContextV1,
	) => Promise<{ recommendation: string; citedRefs: string[] }>;
}

export function createAgenticDenseSearchToolsetV1(deps: AgenticDenseSearchDepsV1) {
	return {
		async resolve_symbol(budget: AgenticSearchBudgetV1, symbol: string) {
			assertAgenticBudgetV1(budget);
			const records = await deps.lookupSymbol(symbol, budget.candidateLimit);
			return records.map((record) => SymbolRegistryRecordV1Schema.parse(record));
		},
		async search_symbols(budget: AgenticSearchBudgetV1, query: string) {
			assertAgenticBudgetV1(budget);
			return deps.searchLexicalAst(query, budget.candidateLimit);
		},
		async search_dense(
			budget: AgenticSearchBudgetV1,
			query: string,
			representationId: IsolatedRepresentationFamilyV1,
			signal?: AbortSignal,
		) {
			assertAgenticBudgetV1(budget);
			if (signal?.aborted) throw new Error('AGENTIC_SEARCH_CANCELLED');
			if (budget.deadlineMs > 2_147_483_647) throw new Error('AGENTIC_BUDGET_INVALID');
			const encoded = buildAgenticDenseSearchQueryV1(query, representationId);
			const controller = new AbortController();
			let timer: ReturnType<typeof setTimeout> | undefined;
			let onAbort: (() => void) | undefined;
			const interrupted = new Promise<never>((_, reject) => {
				onAbort = () => { reject(new Error('AGENTIC_SEARCH_CANCELLED')); controller.abort(); };
				signal?.addEventListener('abort', onAbort, { once: true });
				timer = setTimeout(() => { reject(new Error('AGENTIC_SEARCH_TIMEOUT')); controller.abort(); }, budget.deadlineMs);
			});
			try {
				const hits = await Promise.race([
					Promise.resolve().then(() => {
						if (controller.signal.aborted) throw new Error('AGENTIC_SEARCH_CANCELLED');
						return deps.searchDenseBackend(encoded, representationId, budget.candidateLimit, controller.signal);
					}),
					interrupted,
				]);
				if (!Array.isArray(hits) || hits.length > budget.candidateLimit) throw new Error('AGENTIC_DENSE_RESULT_LIMIT_EXCEEDED');
				return hits;
			} finally {
				if (timer !== undefined) clearTimeout(timer);
				if (onAbort) signal?.removeEventListener('abort', onAbort);
			}
		},
		async search_hamming_range(
			budget: AgenticSearchBudgetV1,
			querySig: Uint8Array,
			maxRadius: number,
		) {
			assertAgenticBudgetV1(budget);
			return deps.scoreHamming(querySig, maxRadius, budget.candidateLimit);
		},
		search_topology_range(
			budget: AgenticSearchBudgetV1,
			candidates: readonly Topology4dCandidateV1[],
			minBox: readonly [number, number, number, number],
			maxBox: readonly [number, number, number, number],
			bitsPerAxis: Hilbert4dBitsV1 = 8,
		) {
			assertAgenticBudgetV1(budget);
			return filterTopology4dHilbertRangeV1({
				candidates: candidates.slice(0, budget.candidateLimit),
				minBox,
				maxBox,
				bitsPerAxis,
				limits: { maxCandidateRows: budget.candidateLimit },
			});
		},
		async expand_graph(budget: AgenticSearchBudgetV1, seedIds: readonly string[], maxHops = 2) {
			assertAgenticBudgetV1(budget);
			return deps.expandGraphBounded(seedIds, Math.min(2, maxHops), budget.candidateLimit);
		},
		async rescore_topk(budget: AgenticSearchBudgetV1, queryVec: Float32Array, candidateIds: readonly string[], k: number) {
			assertAgenticBudgetV1(budget);
			return deps.rescoreExactTopK(queryVec, candidateIds.slice(0, budget.candidateLimit), Math.min(k, budget.candidateLimit));
		},
		async read_source_span(
			budget: AgenticSearchBudgetV1,
			sourceRef: string,
			startByte: number,
			endByte: number,
			expectedWorkspaceRevision: string,
			expectedSourceRevision: string,
		) {
			assertAgenticBudgetV1(budget);
			return deps.readVerifiedSpan(
				sourceRef,
				startByte,
				endByte,
				expectedWorkspaceRevision,
				expectedSourceRevision,
			);
		},
		async recommend_functions(
			budget: AgenticSearchBudgetV1,
			query: string,
			verifiedSpans: readonly string[],
			advisoryContext?: AgenticSynthesisAdvisoryContextV1,
		) {
			assertAgenticBudgetV1(budget);
			return deps.synthesizeRecommendation(query, verifiedSpans, advisoryContext);
		},
		verify_recommendation(
			budget: AgenticSearchBudgetV1,
			citedRefs: readonly string[],
			admittedRefs: readonly string[],
		) {
			assertAgenticBudgetV1(budget);
			return verifyAgenticRecommendationRefsV1(citedRefs, admittedRefs);
		},
	};
}

export function verifyAgenticRecommendationRefsV1(
	citedRefs: readonly string[],
	readBackRefs: readonly string[],
) {
	const allowed = new Set(readBackRefs);
	const unsupported = citedRefs.filter((ref) => !allowed.has(ref));
	return {
		verified: citedRefs.length > 0 && unsupported.length === 0,
		unsupported,
		canonicalAuthority: false as const,
	};
}
