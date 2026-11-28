/**
 * OaK 2026 Cache-Salting, Frozen-Prefix Prompt Assembly, `zero_grad`-Style
 * Stale-Candidate Filtering, & MBVH4 (4-Wide) Cluster Pruning Helpers (v1).
 *
 * Strictly `canonicalAuthority: false`, `derivedOnly: true`.
 */
import { createHash } from 'node:crypto';

export interface OakCacheSaltInputV1 {
	oakKernelHash: string;
	workspaceRevision: string;
	representationId: string;
	tasksId: string;
	featureLabel: string;
	errorSignature?: string;
}

/** Salted Valkey/Bifrost/TRT-LLM cache key including (oakKernelHash, workspaceRevision, tasksId). */
export function buildSaltedOakCacheKeyV1(input: OakCacheSaltInputV1): string {
	const payload = [
		input.oakKernelHash,
		input.workspaceRevision,
		input.representationId,
		input.tasksId,
		input.featureLabel,
		input.errorSignature ?? '',
	].join('|');
	const digest = createHash('sha256').update(payload).digest('hex');
	return `oak:v1:${input.representationId}:${input.tasksId}:${digest.slice(0, 24)}`;
}

/** Keeps the immutable frozen OaK schema/function header first for KV-prefix reuse. */
export function buildFrozenOakPromptPrefixV1(args: {
	oakKernelHash: string;
	schemaTerms: readonly string[];
	typedFunctions: readonly string[];
	dynamicEvidenceJson: string;
}) {
	const frozenHeader = [
		`[OAK_FROZEN_KERNEL hash=${args.oakKernelHash}]`,
		`SCHEMA_TERMS: ${args.schemaTerms.join(', ')}`,
		`TYPED_FUNCTIONS: ${args.typedFunctions.join(', ')}`,
		'[/OAK_FROZEN_KERNEL]',
	].join('\n');
	const prefixSha256 = 'sha256:' + createHash('sha256').update(frozenHeader).digest('hex');
	return {
		prefixSha256,
		frozenHeader,
		fullPrompt: `${frozenHeader}\n[ACE_DYNAMIC_EVIDENCE]\n${args.dynamicEvidenceJson}\n[/ACE_DYNAMIC_EVIDENCE]`,
		canonicalAuthority: false as const,
	};
}

export interface RevisionScopedCandidateV1 {
	id: string;
	status: 'active' | 'superseded' | 'stale';
	workspaceRevision: string;
	tasksId?: string;
}

/** Retrieval-level `zero_grad`: excludes superseded/stale or wrong-revision candidates before reranking. */
export function filterSupersededCandidatesV1<T extends RevisionScopedCandidateV1>(
	candidates: readonly T[],
	activeWorkspaceRevision: string,
	retiredTasksIds: readonly string[] = [],
): T[] {
	const retired = new Set(retiredTasksIds);
	return candidates.filter(
		(c) =>
			c.status === 'active' &&
			c.workspaceRevision === activeWorkspaceRevision &&
			(!c.tasksId || !retired.has(c.tasksId)),
	);
}

export interface Mbvh4ChildV1 {
	clusterId: number;
	featureLabel: string;
	min4d: readonly [number, number, number, number];
	max4d: readonly [number, number, number, number];
}

export interface Mbvh4NodeV1 {
	nodeId: number;
	children: Mbvh4ChildV1[]; // up to 4 children per SIMD-aligned node
}

/** 4-wide MBVH4 coarse AABB pruning over 4D topology boxes before streaming chunks. */
export function pruneMbvh4Nodes4dV1(
	nodes: readonly Mbvh4NodeV1[],
	queryMin4d: readonly [number, number, number, number],
	queryMax4d: readonly [number, number, number, number],
): Mbvh4ChildV1[] {
	const hits: Mbvh4ChildV1[] = [];
	for (const node of nodes) {
		const count = Math.min(4, node.children.length);
		for (let i = 0; i < count; i++) {
			const child = node.children[i];
			const overlaps =
				child.max4d[0] >= queryMin4d[0] && child.min4d[0] <= queryMax4d[0] &&
				child.max4d[1] >= queryMin4d[1] && child.min4d[1] <= queryMax4d[1] &&
				child.max4d[2] >= queryMin4d[2] && child.min4d[2] <= queryMax4d[2] &&
				child.max4d[3] >= queryMin4d[3] && child.min4d[3] <= queryMax4d[3];
			if (overlaps) hits.push(child);
		}
	}
	return hits;
}
