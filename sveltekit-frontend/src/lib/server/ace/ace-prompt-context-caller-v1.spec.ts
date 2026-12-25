import { describe, expect, it, vi } from 'vitest';
import {
	assembleMeasuredMmrPromptContextV1,
	assemblePromptContextThroughManifestV1,
	selectMmrDiverseCandidatesV1,
	stripVectorsAndLargeArraysForPromptV1,
} from './ace-prompt-context-caller-v1.js';
import type { AgentContext } from '../agent/context-loader.js';

describe('ACEPKT-07 prompt context assembly caller through ContextManifest', () => {
	it('calls context-loader + context-assembler top-K sorting and compiles a deterministic ContextManifest', async () => {
		const fakeAgentContext: AgentContext = {
			featureId: 'ACEPKT-07',
			runId: 'run-1',
			workflowState: 'implement',
			hmState: 'KNOWN_SYMBOL',
			packets: [
				{
					packetId: 'pkt-agent-1',
					packetType: 'active_task',
					sourceRef: 'openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md',
					contentHash: 'sha256:abc',
					authority: 0,
					relevance: 0,
					stateCompatibility: 0,
					validated: false,
					estimatedTokens: 24,
					content: 'ACEPKT-07 Prompt context assembly caller through ContextManifest.',
					createdAt: new Date('2026-12-25T00:00:00Z'),
				},
			],
			totalTokensEstimated: 24,
			tokenBudget: 4096,
			packetSources: { active_task: 1 },
			cacheHits: 0,
			dbHits: 1,
			loadedAt: new Date('2026-12-25T00:00:00Z'),
		};

		const loadAgentContext = vi.fn(async () => fakeAgentContext);
		const now = new Date('2026-12-25T00:00:00Z');

		const input = {
			requestId: 'req-acepkt07-1',
			featureId: 'ACEPKT-07',
			runId: 'run-1',
			workflowState: 'implement' as const,
			hmmState: 'KNOWN_SYMBOL',
			maxCandidates: 2,
			maxTokenBudget: 4096,
			manifestOptions: { now },
			candidates: [
				{
					packet_key: 'pkt-low',
					source_ref: 'src/low.ts',
					feature_id: 'f-low',
					authority_score: 0.2,
					final_score: 0.15,
					retrieval_trace: [],
					content: 'Low-scoring candidate that should be dropped when maxCandidates=2.',
				},
				{
					packet_key: 'pkt-high',
					source_ref: 'src/high.ts',
					feature_id: 'f-high',
					authority_score: 0.9,
					final_score: 0.95,
					retrieval_trace: [],
					content: 'High-scoring candidate from context-assembler.',
				},
				{
					packet_key: 'pkt-mid',
					source_ref: 'src/mid.ts',
					feature_id: 'f-mid',
					authority_score: 0.7,
					final_score: 0.72,
					retrieval_trace: [],
					content: 'Medium-scoring candidate from context-assembler.',
				},
			],
		};

		const r1 = await assemblePromptContextThroughManifestV1(input, { loadAgentContext });
		const r2 = await assemblePromptContextThroughManifestV1(input, { loadAgentContext });

		expect(loadAgentContext).toHaveBeenCalledTimes(2);
		expect(r1.schema).toBe('atlas.acepkt07-prompt-context-manifest.v1');
		expect(r1.selectedCandidateCount).toBe(2);
		expect(r1.loadedAgentPacketCount).toBe(1);
		expect(r1.aceContext.kbChunks.map((c) => c.sourceRef)).toEqual(['src/high.ts', 'src/mid.ts']);
		expect(r1.aceContext.docChunks.map((c) => c.sourceRef)).toContain(
			'openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md',
		);
		expect(r1.aceContext.contextManifest).toEqual(r1.manifest);
		expect(r1.manifest.retrieved_candidates).toBeGreaterThanOrEqual(3);
		expect(r1.manifest.manifest_checksum).toBe(r2.manifest.manifest_checksum);
		expect(r1.formattedAgentPrompt).toContain('# Agent Context');
		expect(r1.canonicalAuthority).toBe(false);
		expect(r1.writesPerformed).toBe(false);
	});

	it('ACEPKT-22 applies MMR redundancy reduction, strips raw vectors, and enforces <= 4096 measured tokens', async () => {
		const rawVec = `[${Array.from({ length: 16 }, (_, i) => (i * 0.01).toFixed(3)).join(', ')}]`;
		expect(stripVectorsAndLargeArraysForPromptV1(`vec=${rawVec}`)).toBe('vec=[VECTOR_OMITTED]');

		// Duplicate high-scoring chunk should yield to distinct chunk under MMR
		const mmr = selectMmrDiverseCandidatesV1(
			[
				{ packet_key: 'a', final_score: 0.95, content: 'postgresql gin index array containment query planner' },
				{ packet_key: 'b', final_score: 0.94, content: 'postgresql gin index array containment query planner' },
				{ packet_key: 'c', final_score: 0.90, content: 'sveltekit context manifest token budget tokenizer' },
			],
			{ maxCandidates: 2, lambda: 0.5 },
		);
		expect(mmr.map((x) => x.packet_key)).toEqual(['a', 'c']);

		const fakeAgentContext: AgentContext = {
			featureId: 'ACEPKT-22',
			runId: 'run-22',
			workflowState: 'synthesize',
			hmState: 'KNOWN_DOMAIN',
			packets: [],
			totalTokensEstimated: 0,
			tokenBudget: 4096,
			packetSources: {},
			cacheHits: 0,
			dbHits: 0,
			loadedAt: new Date('2026-12-25T00:00:00Z'),
		};

		const res = await assembleMeasuredMmrPromptContextV1(
			{
				requestId: 'req-acepkt22',
				featureId: 'ACEPKT-22',
				runId: 'run-22',
				workflowState: 'synthesize',
				hmmState: 'KNOWN_DOMAIN',
				maxTokenBudget: 4096,
				candidates: [
					{
						packet_key: 'p1',
						source_ref: 'src/a.ts',
						feature_id: 'f1',
						authority_score: 0.8,
						final_score: 0.92,
						retrieval_trace: [],
						content: `Safe summary with vector ${rawVec}`,
					},
					{
						packet_key: 'p2',
						source_ref: 'src/b.ts',
						feature_id: 'f2',
						authority_score: 0.7,
						final_score: 0.88,
						retrieval_trace: [],
						content: 'x '.repeat(5000), // exceeds 4096 budget -> must be excluded
					},
				],
			},
			{
				loadAgentContext: async () => fakeAgentContext,
				tokenizeText: async (txt) => txt.trim().split(/\s+/).filter(Boolean).length,
			},
		);

		expect(res.schema).toBe('atlas.acepkt22-mmr-measured-prompt-context.v1');
		expect(res.measuredByServingTokenizer).toBe(true);
		expect(res.tokenizerSource).toBe('injected_tokenizer');
		expect(res.withinTokenBudget).toBe(true);
		expect(res.measuredTokenCount).toBeLessThanOrEqual(4096);
		expect(res.selectedCandidateCount).toBe(1);
		expect(res.aceContext.kbChunks[0]!.content).toContain('[VECTOR_OMITTED]');
		expect(res.readerWriterSchemaAudit.acePacketReaderWriterAligned).toBe(true);
	});
});
