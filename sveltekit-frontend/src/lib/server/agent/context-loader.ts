/**
 * Agent Context Loader
 *
 * Loads context packets based on current workflow state.
 * Central intelligence: NOT all packets get loaded, only state-appropriate ones.
 *
 * Pattern: HMM state → packet plan → load from cache/DB → assemble context
 */

import { z } from 'zod';
import { valkey } from '$lib/server/cache/valkey-client-corrected';
import { pool } from '$lib/server/db/client';

/**
 * Workflow state (from HMM classification)
 */
export type WorkflowState = 'retrieve' | 'graph_expand' | 'plan' | 'implement' | 'validate' | 'repair' | 'synthesize';

/**
 * Packet selection plan for each state
 */
const PACKET_PLANS: Record<WorkflowState, PacketSelector[]> = {
	retrieve: [
		{ type: 'source_identity', maxCount: 3, tokenBudget: 1024 },
		{ type: 'route_schema', maxCount: 2, tokenBudget: 512 },
		{ type: 'search_results', maxCount: 5, tokenBudget: 1500 },
	],
	graph_expand: [
		{ type: 'imports', maxCount: 4, tokenBudget: 1024 },
		{ type: 'callers', maxCount: 3, tokenBudget: 768 },
		{ type: 'dependencies', maxCount: 4, tokenBudget: 1024 },
		{ type: 'som_neighbors', maxCount: 3, tokenBudget: 512 },
	],
	plan: [
		{ type: 'feature_spec', maxCount: 1, tokenBudget: 2048 },
		{ type: 'acceptance_criteria', maxCount: 1, tokenBudget: 1024 },
		{ type: 'architecture_constraints', maxCount: 2, tokenBudget: 1024 },
		{ type: 'successful_patterns', maxCount: 3, tokenBudget: 1536 },
	],
	implement: [
		{ type: 'source_files', maxCount: 5, tokenBudget: 3072 },
		{ type: 'symbols', maxCount: 8, tokenBudget: 1536 },
		{ type: 'schema_contracts', maxCount: 2, tokenBudget: 512 },
		{ type: 'active_task', maxCount: 1, tokenBudget: 512 },
	],
	validate: [
		{ type: 'acceptance_criteria', maxCount: 1, tokenBudget: 1024 },
		{ type: 'changed_files', maxCount: 5, tokenBudget: 1536 },
		{ type: 'test_commands', maxCount: 3, tokenBudget: 768 },
		{ type: 'prior_failures', maxCount: 3, tokenBudget: 768 },
	],
	repair: [
		{ type: 'failing_output', maxCount: 1, tokenBudget: 1024 },
		{ type: 'relevant_implementation', maxCount: 3, tokenBudget: 1536 },
		{ type: 'known_fix_packets', maxCount: 2, tokenBudget: 1024 },
	],
	synthesize: [
		{ type: 'validated_results', maxCount: 5, tokenBudget: 2048 },
		{ type: 'evidence', maxCount: 3, tokenBudget: 768 },
		{ type: 'blockers', maxCount: 2, tokenBudget: 512 },
	],
};

/**
 * Packet selector: what kind of packet, how many, token budget
 */
export interface PacketSelector {
	type: string;
	maxCount: number;
	tokenBudget: number;
}

/**
 * Context packet in cache or DB
 */
export interface ContextPacket {
	packetId: string;
	packetType: string;
	sourceRef: string;
	contentHash: string;
	authority: number;
	relevance: number;
	stateCompatibility: number;
	validated: boolean;
	estimatedTokens: number;
	content: string;
	createdAt: Date;
	expiresAt?: Date;
}

/**
 * Agent context assembled for Gemma4
 */
export interface AgentContext {
	featureId: string;
	runId: string;
	workflowState: WorkflowState;
	hmState: string; // HMM state code
	packets: ContextPacket[];
	totalTokensEstimated: number;
	tokenBudget: number;
	packetSources: Record<string, number>; // type -> count
	cacheHits: number;
	dbHits: number;
	loadedAt: Date;
}

/**
 * Load context packets for a given state
 *
 * Priority: Redis cache → Postgres → reject if neither available
 */
interface LoadContextPacketsResult {
	packets: ContextPacket[];
	cacheHits: number;
	dbHits: number;
}

async function loadContextPacketsWithStats(
	featureId: string,
	state: WorkflowState,
	tokenBudget: number = 8192
): Promise<LoadContextPacketsResult> {
	const plan = PACKET_PLANS[state] || [];
	const packets: ContextPacket[] = [];
	let tokensUsed = 0;
	let cacheHits = 0;
	let dbHits = 0;

	for (const selector of plan) {
		if (tokensUsed >= tokenBudget) break;

		const remaining = tokenBudget - tokensUsed;
		const budget = Math.min(selector.tokenBudget, remaining);

		// Try cache first
		const cacheKey = `feature:${featureId}:packets:${selector.type}`;
		let cached: ContextPacket[] | null = null;

		try {
			const cachedJson = await valkey.get(cacheKey);
			if (typeof cachedJson === 'string' && cachedJson.length > 0) {
				const parsed = JSON.parse(cachedJson) as unknown;
				cached = Array.isArray(parsed) ? (parsed as ContextPacket[]) : null;
			}
		} catch {
			// Cache miss or parse error, fall through to DB
		}

		if (cached && cached.length > 0) {
			// Use cached packets up to selector limit
			const selected = cached.slice(0, selector.maxCount);
			packets.push(...selected);
			tokensUsed += selected.reduce((sum, p) => sum + p.estimatedTokens, 0);
			cacheHits += selected.length;
		} else {
			// Load from DB
			const dbPackets = await loadPacketsFromDb(featureId, selector.type, selector.maxCount, budget);
			packets.push(...dbPackets);
			tokensUsed += dbPackets.reduce((sum, p) => sum + p.estimatedTokens, 0);
			dbHits += dbPackets.length;

			// Cache for next time
			if (dbPackets.length > 0) {
				try {
					await valkey.setex(cacheKey, 3600, JSON.stringify(dbPackets));
				} catch {
					// Cache write failed, non-blocking
				}
			}
		}
	}

	return { packets, cacheHits, dbHits };
}

export async function loadContextPackets(
	featureId: string,
	state: WorkflowState,
	tokenBudget: number = 8192
): Promise<ContextPacket[]> {
	return (await loadContextPacketsWithStats(featureId, state, tokenBudget)).packets;
}

/**
 * Load packets from database.
 *
 * ace_context_packets holds task-bound packets (task_id, query, context_json, tuples). It has no packet type,
 * authority or relevance columns, so it can only supply `active_task`, keyed by task id; every other type has
 * no stored source here and returns nothing. Authority and relevance are not measured (0, validated false).
 */
async function loadPacketsFromDb(
	featureId: string,
	packetType: string,
	limit: number,
	tokenBudget: number
): Promise<ContextPacket[]> {
	if (packetType !== 'active_task') return [];
	const result = await pool.query(
		`SELECT id, context_hash, query, context_json, created_at
		 FROM ace_context_packets
		 WHERE task_id = $1
		 ORDER BY created_at DESC, id
		 LIMIT $2`,
		[featureId, limit]
	);

	const packets: ContextPacket[] = [];
	let used = 0;
	for (const row of result.rows ?? []) {
		const recommendation = row.context_json?.recommendation;
		const content = recommendation
			? `${row.query}\n\nProposed (unreviewed): ${recommendation.recommendation}`
			: String(row.query);
		// Character estimate only; the writer measures real prompt tokens with the serving tokenizer.
		const estimatedTokens = Math.ceil(content.length / 4);
		if (used + estimatedTokens > tokenBudget) break;
		used += estimatedTokens;
		packets.push({
			packetId: row.id,
			packetType,
			sourceRef: row.context_json?.sourceRef ?? '',
			contentHash: row.context_hash,
			authority: 0,
			relevance: 0,
			stateCompatibility: 0,
			validated: false,
			estimatedTokens,
			content,
			createdAt: row.created_at,
		});
	}
	return packets;
}

/**
 * Assemble full agent context for Ornith 1.5
 */
export async function assembleAgentContext(
	featureId: string,
	runId: string,
	workflowState: WorkflowState,
	hmState: string,
	tokenBudget: number = 8192
): Promise<AgentContext> {
	const { packets, cacheHits, dbHits } = await loadContextPacketsWithStats(featureId, workflowState, tokenBudget);

	const tokensUsed = packets.reduce((sum, p) => sum + p.estimatedTokens, 0);
	const packetSources: Record<string, number> = {};
	packets.forEach((p) => {
		packetSources[p.packetType] = (packetSources[p.packetType] || 0) + 1;
	});

	return {
		featureId,
		runId,
		workflowState,
		hmState,
		packets,
		totalTokensEstimated: tokensUsed,
		tokenBudget,
		packetSources,
		cacheHits,
		dbHits,
		loadedAt: new Date(),
	};
}

/**
 * Format context for Ornith 1.5 prompt
 */
export function formatContextForPrompt(context: AgentContext): string {
	const lines: string[] = [];

	lines.push(`# Agent Context`);
	lines.push(`State: ${context.workflowState}`);
	lines.push(`Feature: ${context.featureId}`);
	lines.push(`Tokens: ${context.totalTokensEstimated}/${context.tokenBudget}`);
	lines.push(``);

	const grouped: Record<string, ContextPacket[]> = {};
	context.packets.forEach((p) => {
		if (!grouped[p.packetType]) {
			grouped[p.packetType] = [];
		}
		grouped[p.packetType].push(p);
	});

	Object.entries(grouped).forEach(([type, packets]) => {
		lines.push(`## ${type}`);
		packets.forEach((p) => {
			lines.push(`### ${p.sourceRef} (authority: ${p.authority.toFixed(2)})`);
			lines.push(p.content);
			lines.push(``);
		});
	});

	return lines.join('\n');
}
