/**
 * Evidence-based feature_label classification over the shared 12-key registry (pure, no I/O).
 *
 * `normalizeFeatureLabel` (the registry owner) reads only the label string, and most stored
 * labels are file names, so most packets fall to `general`. This adds the stronger signal,
 * the source path, and abstains instead of using `general` as a class.
 *
 * Output is a PROPOSAL for `shared_label`. It does not set canonical feature identity.
 *
 * The registry mixes two axes: file ROLE (api-route, ui-component) and TOPIC (cache,
 * graph, ...). Precedence for the single primary key is: specific role, then topic, then
 * generic role. Every other matching key is returned in `alternates`, so that choice is
 * visible and can be changed without losing information.
 */
import { createHash } from 'node:crypto';
import { FEATURE_LABEL_KEYS, normalizeFeatureLabel, featureLabelRegistrySignature, type FeatureLabelKey } from './feature-label-registry.js';

export const FEATURE_LABEL_CLASSIFIER_REVISION_V1 = 'feature-label-path-rules-v1';
export type FeatureClassKeyV1 = Exclude<FeatureLabelKey, 'general'>;
export const FEATURE_CLASS_KEYS_V1 = FEATURE_LABEL_KEYS.filter((key): key is FeatureClassKeyV1 => key !== 'general');

export type ExclusionReasonV1 = 'GENERATED_MIRROR' | 'BUILD_OR_VENDOR' | 'THIRD_PARTY_TREE' | 'BACKUP_LOG_OR_SCRATCH' | 'NOT_SOURCE_OR_DOC' | 'MISSING_SOURCE_REF';

const EXCLUSIONS: [ExclusionReasonV1, RegExp][] = [
	['BUILD_OR_VENDOR', /(^|\/)(node_modules|target|\.venv[^/]*|\.python311|site-packages|dist|build|build-x64[^/]*|\.svelte-kit|__pycache__|vendor)\//i],
	// Auto-generated copies, stubs and directory cards describe other files; classifying them double counts.
	['GENERATED_MIRROR', /(^|\/)(obsidian-vault|tests\/routes\/auto)\//i],
	['GENERATED_MIRROR', /(^|\/)(LLMS|AGENTS)\.md$/],
	['BACKUP_LOG_OR_SCRATCH', /(^|\/)backups?[-_.]\d[^/]*\//i],
	['THIRD_PARTY_TREE', /(^|\/)llama[^/]*\//i],
	['BACKUP_LOG_OR_SCRATCH', /(^|\/)(backups?|[^/]*[-_]backups?|archive[d]?|routes_parked|\.tmp|tmp|logs|memory\/runs|deeds_labs)\//i],
	['BACKUP_LOG_OR_SCRATCH', /(\.any-backup|\.disabled|\.bak|[.-]backup)$/i],
];
const SOURCE_OR_DOC = /\.(ts|tsx|js|mjs|cjs|mts|svelte|py|go|rs|c|cc|cpp|h|hpp|sql|proto|ps1|sh|md|mdx)$/i;

export function scopeSourceRefV1(sourceRef: string | null | undefined): ExclusionReasonV1 | null {
	const ref = (sourceRef ?? '').replace(/\\/g, '/').trim();
	if (!ref) return 'MISSING_SOURCE_REF';
	for (const [reason, pattern] of EXCLUSIONS) if (pattern.test(ref)) return reason;
	return SOURCE_OR_DOC.test(ref) ? null : 'NOT_SOURCE_OR_DOC';
}

type Tier = 'SPECIFIC_ROLE' | 'TOPIC' | 'GENERIC_ROLE';
type Rule = { ruleId: string; tier: Tier; key: FeatureClassKeyV1; test: (path: string, tokens: ReadonlySet<string>) => boolean };

/** Whole-token matching: "som" must not match "some", "rag" must not match "storage". */
const has = (tokens: ReadonlySet<string>, ...words: string[]) => words.some((word) => tokens.has(word));

const RULES: Rule[] = [
	{ ruleId: 'role.inspector', tier: 'SPECIFIC_ROLE', key: 'svelte-inspector', test: (p, t) => p.endsWith('.svelte') && has(t, 'inspector') },
	{ ruleId: 'role.realtime', tier: 'SPECIFIC_ROLE', key: 'svelte-realtime', test: (_p, t) => has(t, 'sse', 'realtime') },
	{ ruleId: 'topic.cache', tier: 'TOPIC', key: 'cache', test: (_p, t) => has(t, 'cache', 'caching', 'redis', 'valkey', 'bitfrost') },
	{ ruleId: 'topic.retrieval', tier: 'TOPIC', key: 'retrieval', test: (_p, t) => has(t, 'retrieval', 'search', 'rag', 'rerank', 'reranker', 'qdrant', 'turbovec') },
	{ ruleId: 'topic.graph', tier: 'TOPIC', key: 'graph', test: (_p, t) => has(t, 'graph', 'graphify', 'neo4j', 'topology', 'som', 'pagerank', 'graphrag', 'hypergraph') },
	{ ruleId: 'topic.database', tier: 'TOPIC', key: 'database', test: (p, t) => p.endsWith('.sql') || has(t, 'db', 'database', 'drizzle', 'migrations', 'postgres', 'pgvector') },
	{ ruleId: 'topic.agent', tier: 'TOPIC', key: 'agent', test: (_p, t) => has(t, 'agent', 'agents', 'mcp', 'acp', 'a2a', 'langgraph') },
	{ ruleId: 'topic.evidence', tier: 'TOPIC', key: 'evidence', test: (_p, t) => has(t, 'evidence', 'citation', 'citations') },
	{ ruleId: 'role.sveltekit-endpoint', tier: 'GENERIC_ROLE', key: 'api-route', test: (p) => /(^|\/)\+server\.(ts|js)$/.test(p) },
	{ ruleId: 'role.svelte-file', tier: 'GENERIC_ROLE', key: 'ui-component', test: (p) => p.endsWith('.svelte') },
];

/** Path tokens with camelCase split. Leading container folders carry no topic. */
function pathTokens(path: string): Set<string> {
	const trimmed = path.replace(/^(sveltekit-frontend\/)?(src\/)?(lib\/)?(server\/)?/i, '');
	return new Set(
		trimmed
			.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter(Boolean),
	);
}

export type FeatureLabelProposalV1 =
	| { status: 'EXCLUDED'; exclusion: ExclusionReasonV1 }
	| { status: 'PROPOSED'; key: FeatureClassKeyV1; tier: Tier | 'LABEL_TEXT_ONLY'; ruleIds: string[]; alternates: FeatureClassKeyV1[] }
	| { status: 'AMBIGUOUS'; candidates: FeatureClassKeyV1[]; ruleIds: string[] }
	| { status: 'UNRESOLVED' };

export function classifyFeatureLabelV1(input: { sourceRef: string | null | undefined; featureLabel?: string | null }): FeatureLabelProposalV1 {
	const exclusion = scopeSourceRefV1(input.sourceRef);
	if (exclusion) return { status: 'EXCLUDED', exclusion };
	const original = input.sourceRef!.replace(/\\/g, '/').trim();
	const lower = original.toLowerCase();
	const tokens = pathTokens(original);
	const matched = RULES.filter((rule) => rule.test(lower, tokens));

	for (const tier of ['SPECIFIC_ROLE', 'TOPIC', 'GENERIC_ROLE'] as const) {
		const inTier = matched.filter((rule) => rule.tier === tier);
		if (inTier.length === 0) continue;
		const keys = [...new Set(inTier.map((rule) => rule.key))];
		if (keys.length > 1) return { status: 'AMBIGUOUS', candidates: keys.sort(), ruleIds: matched.map((r) => r.ruleId).sort() };
		const key = keys[0]!;
		return {
			status: 'PROPOSED', key, tier, ruleIds: matched.map((r) => r.ruleId).sort(),
			alternates: [...new Set(matched.map((r) => r.key).filter((k) => k !== key))].sort(),
		};
	}

	const fromText = normalizeFeatureLabel(input.featureLabel);
	if (fromText !== 'general') {
		return { status: 'PROPOSED', key: fromText, tier: 'LABEL_TEXT_ONLY', ruleIds: ['registry.normalizeFeatureLabel'], alternates: [] };
	}
	return { status: 'UNRESOLVED' };
}

/** Review stratum: what the reviewer is NOT shown, kept for population weighting. */
export function featureLabelStratumV1(proposal: FeatureLabelProposalV1): string {
	if (proposal.status === 'PROPOSED') return `PROPOSED:${proposal.key}`;
	return proposal.status;
}

export function featureLabelClassifierRevisionV1() {
	return { classifierRevision: FEATURE_LABEL_CLASSIFIER_REVISION_V1, registrySignature: featureLabelRegistrySignature() };
}

/** Deterministic stratified sample of unique source refs. Same seed and corpus give the same sample. */
export function sampleForFeatureLabelReviewV1<T extends { sourceRef: string; stratum: string }>(rows: readonly T[], perStratum: number, seed: string): T[] {
	const order = (ref: string) => createHash('sha256').update(`${seed}\u0000${ref}`).digest('hex');
	const strata = new Map<string, Map<string, T>>();
	for (const row of rows) {
		const bucket = strata.get(row.stratum) ?? new Map<string, T>();
		if (!bucket.has(row.sourceRef)) bucket.set(row.sourceRef, row);
		strata.set(row.stratum, bucket);
	}
	const picked = [...strata.values()].flatMap((bucket) =>
		[...bucket.values()].map((row) => ({ row, rank: order(row.sourceRef) })).sort((a, b) => a.rank.localeCompare(b.rank)).slice(0, perStratum),
	);
	// Final order is by hash, so neighbouring rows do not reveal their stratum.
	return picked.sort((a, b) => a.rank.localeCompare(b.rank)).map((entry) => entry.row);
}
