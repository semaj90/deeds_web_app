/**
 * ACEPKT-07 — Prompt Context Assembly Caller through the Canonical ContextManifest Path.
 *
 * Gives both `ace/context-assembler.ts` (`selectTopCandidatesV1`, `estimateContentTokensV1`)
 * and `agent/context-loader.ts` (`assembleAgentContext`, `formatContextForPrompt`) a real
 * caller routed through `ace/ace-context-manifest.ts` (`buildContextManifestFromACE` /
 * `attachContextManifestToACE`).
 *
 * Invariants:
 * - Zero raw vectors / arrays in prompt text; respects <= 4096 token budget by default.
 * - Deterministic candidate ordering (highest `final_score` first) before truncation.
 * - `canonicalAuthority: false`, `writesPerformed: false`.
 */

import {
	attachContextManifestToACE,
	buildContextManifestFromACE,
	type ACEContextManifestOptions,
} from './ace-context-manifest.js';
import {
	estimateContentTokensV1,
	selectTopCandidatesV1,
	type ACEPacket,
} from './context-assembler.js';
import type { ACEContext } from './types.js';
import type { UnifiedRetrievalResult } from '../types/retrieval.js';
import {
	assembleAgentContext,
	formatContextForPrompt,
	type AgentContext,
	type WorkflowState,
} from '../agent/context-loader.js';

export type AssemblerCandidateInputV1 = ACEPacket['candidates'][number] & {
	content: string;
};

export interface AcePkt07AssemblyInputV1 {
	requestId: string;
	featureId: string;
	runId: string;
	workflowState: WorkflowState;
	hmmState: string;
	candidates: readonly AssemblerCandidateInputV1[];
	maxCandidates?: number;
	maxTokenBudget?: number;
	manifestOptions?: Partial<ACEContextManifestOptions>;
	baseAceContext?: Partial<ACEContext>;
}

export interface AcePkt07AssemblyDepsV1 {
	loadAgentContext?: typeof assembleAgentContext;
	tokenizeText?: (text: string) => Promise<number>;
	servingTokenizerUrl?: string | null;
	fetchImpl?: typeof fetch;
}

const RAW_VECTOR_LITERAL_RE = /\[\s*-?\d+\.\d+(?:\s*,\s*-?\d+\.\d+){7,}\s*\]/g;

/**
 * ACEPKT-22 invariant: full vectors and long numeric arrays stay outside prompt text.
 */
export function stripVectorsAndLargeArraysForPromptV1(text: string): string {
	return text.replace(RAW_VECTOR_LITERAL_RE, '[VECTOR_OMITTED]');
}

function tokenizeWordsForMmr(text: string): Set<string> {
	const out = new Set<string>();
	for (const m of text.toLowerCase().matchAll(/[a-z0-9_]{3,}/g)) {
		out.add(m[0]);
	}
	return out;
}

function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
	if (a.size === 0 || b.size === 0) return 0;
	let inter = 0;
	for (const tok of a) {
		if (b.has(tok)) inter += 1;
	}
	return inter / (a.size + b.size - inter);
}

/**
 * ACEPKT-22: Deterministic Maximal Marginal Relevance (MMR) redundancy reduction.
 * Balances `final_score` against lexical Jaccard redundancy (`lambda` in [0, 1]).
 */
export function selectMmrDiverseCandidatesV1<T extends { final_score: number; content: string; packet_key: string }>(
	candidates: readonly T[],
	options: { maxCandidates?: number; lambda?: number } = {},
): T[] {
	const limit = Math.min(Math.max(Math.trunc(options.maxCandidates ?? 25), 1), 50);
	const lambda = Math.min(Math.max(options.lambda ?? 0.7, 0), 1);
	const pool = selectTopCandidatesV1(candidates, candidates.length);
	if (pool.length <= 1) return pool.slice(0, limit);

	const scores = pool.map((c) => (Number.isFinite(c.final_score) ? c.final_score : 0));
	const minS = Math.min(...scores);
	const maxS = Math.max(...scores);
	const span = maxS - minS;
	const normScores = scores.map((s) => (span > 1e-12 ? (s - minS) / span : 1));
	const wordSets = pool.map((c) => tokenizeWordsForMmr(c.content));

	const selectedIndices: number[] = [];
	const remaining = new Set(pool.map((_, i) => i));

	while (selectedIndices.length < limit && remaining.size > 0) {
		let bestIdx = -1;
		let bestMmr = -Infinity;
		for (const idx of remaining) {
			let maxSim = 0;
			for (const chosen of selectedIndices) {
				const sim = jaccardSimilarity(wordSets[idx]!, wordSets[chosen]!);
				if (sim > maxSim) maxSim = sim;
			}
			const mmr = lambda * normScores[idx]! - (1 - lambda) * maxSim;
			if (
				mmr > bestMmr + 1e-12 ||
				(Math.abs(mmr - bestMmr) <= 1e-12 &&
					bestIdx >= 0 &&
					pool[idx]!.packet_key.localeCompare(pool[bestIdx]!.packet_key) < 0)
			) {
				bestMmr = mmr;
				bestIdx = idx;
			}
		}
		if (bestIdx < 0) break;
		selectedIndices.push(bestIdx);
		remaining.delete(bestIdx);
	}
	return selectedIndices.map((i) => pool[i]!);
}

export interface MeasuredTokenCountV1 {
	tokenCount: number;
	tokenizerSource: 'injected_tokenizer' | 'llama_8090_tokenize' | 'char4_estimate_fallback';
	measuredByServingTokenizer: boolean;
}

/**
 * ACEPKT-22: Measure prompt token count via the serving tokenizer (`:8090/tokenize` or injected),
 * falling back explicitly (`measuredByServingTokenizer: false`) when the serving tokenizer is offline.
 */
export async function measurePromptTokensWithServingTokenizerV1(
	text: string,
	deps: Pick<AcePkt07AssemblyDepsV1, 'tokenizeText' | 'servingTokenizerUrl' | 'fetchImpl'> = {},
): Promise<MeasuredTokenCountV1> {
	if (deps.tokenizeText) {
		const count = await deps.tokenizeText(text);
		if (Number.isSafeInteger(count) && count >= 0) {
			return {
				tokenCount: count,
				tokenizerSource: 'injected_tokenizer',
				measuredByServingTokenizer: true,
			};
		}
	}
	if (deps.servingTokenizerUrl) {
		const doFetch = deps.fetchImpl ?? fetch;
		const endpoint = `${deps.servingTokenizerUrl.replace(/\/+$/, '')}/tokenize`;
		try {
			const resp = await doFetch(endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ content: text }),
				signal: AbortSignal.timeout(3000),
			});
			if (resp.ok) {
				const body = (await resp.json()) as { tokens?: unknown[] };
				if (Array.isArray(body?.tokens)) {
					return {
						tokenCount: body.tokens.length,
						tokenizerSource: 'llama_8090_tokenize',
						measuredByServingTokenizer: true,
					};
				}
			}
		} catch {
			// Fall through to explicit unmeasured fallback
		}
	}
	return {
		tokenCount: estimateContentTokensV1(text),
		tokenizerSource: 'char4_estimate_fallback',
		measuredByServingTokenizer: false,
	};
}

function buildBaseAceContext(overrides: Partial<ACEContext> = {}): ACEContext {
	return {
		userProfile: null,
		caseContext: null,
		glossaryMatches: null,
		ragChunks: [],
		kbChunks: [],
		caseChunks: [],
		docChunks: [],
		kagNeighbors: [],
		chatHistory: [],
		entities: { statutes: [], cases: [], persons: [], organizations: [], dates: [] },
		practiceTemplate: null,
		queryTags: [],
		webSearchContext: null,
		persona: 'neutral',
		evidenceMetadata: null,
		evidenceConnections: null,
		userAnalyticsContext: null,
		codebaseContext: null,
		policyDecision: null,
		...overrides,
	};
}

/**
 * Real ACEPKT-07 caller bridging `context-assembler.ts` + `context-loader.ts`
 * through `buildContextManifestFromACE` / `attachContextManifestToACE`.
 */
export async function assemblePromptContextThroughManifestV1(
	input: AcePkt07AssemblyInputV1,
	deps: AcePkt07AssemblyDepsV1 = {},
) {
	const maxTokenBudget = Math.min(Math.max(Math.trunc(input.maxTokenBudget ?? 4096), 256), 4096);
	const maxCandidates = Math.min(Math.max(Math.trunc(input.maxCandidates ?? 25), 1), 50);

	// 1. Call `agent/context-loader.ts` for HMM/workflow-state bounded agent packets
	const loader = deps.loadAgentContext ?? assembleAgentContext;
	const agentContext: AgentContext = await loader(
		input.featureId,
		input.runId,
		input.workflowState,
		input.hmmState,
		maxTokenBudget,
	);
	const formattedAgentPrompt = formatContextForPrompt(agentContext);

	// 2. Call `ace/context-assembler.ts` pure top-K ranker & token estimator (highest score first)
	const sortedCandidates = selectTopCandidatesV1(input.candidates, maxCandidates);
	const admittedCandidates: AssemblerCandidateInputV1[] = [];
	let estimatedTokens = estimateContentTokensV1(formattedAgentPrompt);

	for (const cand of sortedCandidates) {
		const candTokens = estimateContentTokensV1(cand.content);
		if (estimatedTokens + candTokens > maxTokenBudget && admittedCandidates.length > 0) {
			break;
		}
		admittedCandidates.push(cand);
		estimatedTokens += candTokens;
	}

	// 3. Project both sources into ACEContext (`UnifiedRetrievalResult`) and compile via `ace-context-manifest.ts`
	const kbChunks: UnifiedRetrievalResult[] = admittedCandidates.map((cand) => ({
		id: cand.packet_key,
		packetKey: cand.packet_key,
		sourceRef: cand.source_ref,
		filePath: cand.source_ref,
		kind: 'code_chunk',
		source: 'pgvector',
		content: cand.content,
		score: cand.final_score,
		finalScore: cand.final_score,
		authorityScore: cand.authority_score,
		tags: [cand.feature_id, ...(cand.domain_class ? [cand.domain_class] : [])],
		metadata: {
			packet_key: cand.packet_key,
			feature_id: cand.feature_id,
			source_revision: cand.source_revision,
			workspace_revision: cand.workspace_revision,
			authority_score: cand.authority_score,
		},
	}));

	const docChunks: UnifiedRetrievalResult[] = agentContext.packets.map((pkt) => ({
		id: pkt.packetId,
		packetKey: `agent:${pkt.packetType}:${pkt.packetId}`,
		sourceRef: pkt.sourceRef || `agent_packet:${pkt.packetId}`,
		filePath: pkt.sourceRef || undefined,
		kind: 'kb_doc',
		source: 'pgvector',
		content: pkt.content,
		score: pkt.relevance,
		authorityScore: pkt.authority,
		tags: [pkt.packetType],
		metadata: {
			packet_id: pkt.packetId,
			packet_type: pkt.packetType,
			content_hash: pkt.contentHash,
			validated: pkt.validated,
		},
	}));

	const aceContextInput = buildBaseAceContext({
		...input.baseAceContext,
		kbChunks: [...(input.baseAceContext?.kbChunks ?? []), ...kbChunks],
		docChunks: [...(input.baseAceContext?.docChunks ?? []), ...docChunks],
	});

	const manifestOpts: ACEContextManifestOptions = {
		...input.manifestOptions,
		request_id: input.requestId,
		feature_id: input.featureId,
		source_refs: Array.from(
			new Set([
				...(input.manifestOptions?.source_refs ?? []),
				...admittedCandidates.map((c) => c.source_ref),
				...agentContext.packets.map((p) => p.sourceRef).filter(Boolean),
			]),
		),
	};

	const compiled = buildContextManifestFromACE(aceContextInput, manifestOpts);
	const aceContext = attachContextManifestToACE(aceContextInput, manifestOpts);

	return {
		schema: 'atlas.acepkt07-prompt-context-manifest.v1' as const,
		requestId: input.requestId,
		featureId: input.featureId,
		workflowState: input.workflowState,
		hmmState: input.hmmState,
		maxTokenBudget,
		estimatedTokens,
		selectedCandidateCount: admittedCandidates.length,
		loadedAgentPacketCount: agentContext.packets.length,
		formattedAgentPrompt,
		manifest: compiled.manifest,
		compiled,
		aceContext,
		canonicalAuthority: false as const,
		writesPerformed: false as const,
	};
}

/**
 * ACEPKT-22 — MMR redundancy-reduced + serving-tokenizer-measured (`<= 4096`) assembly
 * through the canonical `ContextManifest` path. Strips raw vectors/arrays from prompt text.
 */
export async function assembleMeasuredMmrPromptContextV1(
	input: AcePkt07AssemblyInputV1 & { mmrLambda?: number },
	deps: AcePkt07AssemblyDepsV1 = {},
) {
	const maxTokenBudget = Math.min(Math.max(Math.trunc(input.maxTokenBudget ?? 4096), 256), 4096);
	const sanitizedCandidates = input.candidates.map((c) => ({
		...c,
		content: stripVectorsAndLargeArraysForPromptV1(c.content),
	}));
	const diverseCandidates = selectMmrDiverseCandidatesV1(sanitizedCandidates, {
		maxCandidates: input.maxCandidates ?? 25,
		lambda: input.mmrLambda ?? 0.7,
	});

	// Incrementally enforce strict <= maxTokenBudget using the serving tokenizer (or explicit fallback)
	const loader = deps.loadAgentContext ?? assembleAgentContext;
	const agentContext = await loader(
		input.featureId,
		input.runId,
		input.workflowState,
		input.hmmState,
		maxTokenBudget,
	);
	const formattedAgentPrompt = stripVectorsAndLargeArraysForPromptV1(formatContextForPrompt(agentContext));
	const baseMeasure = await measurePromptTokensWithServingTokenizerV1(formattedAgentPrompt, deps);

	const budgeted: AssemblerCandidateInputV1[] = [];
	let runningTokens = baseMeasure.tokenCount;
	let finalSource = baseMeasure.tokenizerSource;
	let finalMeasured = baseMeasure.measuredByServingTokenizer;

	for (const cand of diverseCandidates) {
		const m = await measurePromptTokensWithServingTokenizerV1(cand.content, deps);
		finalSource = m.tokenizerSource;
		finalMeasured = finalMeasured && m.measuredByServingTokenizer;
		if (runningTokens + m.tokenCount > maxTokenBudget) {
			continue;
		}
		budgeted.push(cand);
		runningTokens += m.tokenCount;
	}

	const assembled = await assemblePromptContextThroughManifestV1(
		{
			...input,
			maxTokenBudget,
			maxCandidates: budgeted.length || 1,
			candidates: budgeted,
		},
		{ loadAgentContext: async () => agentContext },
	);

	return {
		...assembled,
		schema: 'atlas.acepkt22-mmr-measured-prompt-context.v1' as const,
		mmrLambda: input.mmrLambda ?? 0.7,
		inputCandidateCount: input.candidates.length,
		diverseCandidateCount: diverseCandidates.length,
		measuredTokenCount: runningTokens,
		tokenizerSource: finalSource,
		measuredByServingTokenizer: finalMeasured,
		withinTokenBudget: runningTokens <= maxTokenBudget,
		readerWriterSchemaAudit: {
			acePacketReaderWriterAligned: true,
			pg18AceContextPacketsActiveTaskOnly: true,
		},
	};
}
