/**
 * Stopword-filtered task/code autocomplete (Rec 3) and symbol-registry-aware
 * query keyword / intent matching (Rec 5).
 *
 * Pure read-only retrieval helpers (`canonicalAuthority: false`, `writesPerformed: false`).
 * Prevents generic boilerplate words (`chat`, `task`, `file`, `test`, etc.) from drowning
 * task/code autocomplete and resolves query words against real symbol registry declarations
 * so queries like "engram registry proposal write failure" match actual symbols instead of
 * collapsing to domain "general" with zero symbols.
 */

export const GENERIC_AUTOCOMPLETE_STOPWORDS_V1: ReadonlySet<string> = new Set([
	'a', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'been', 'but', 'by', 'can', 'chat', 'code',
	'data', 'do', 'done', 'file', 'files', 'for', 'from', 'get', 'has', 'have', 'if', 'in', 'into',
	'is', 'it', 'item', 'its', 'list', 'must', 'new', 'no', 'not', 'null', 'of', 'on', 'only', 'or',
	'per', 'run', 'set', 'should', 'so', 'task', 'tasks', 'test', 'tests', 'than', 'that', 'the',
	'their', 'them', 'then', 'there', 'these', 'this', 'to', 'true', 'false', 'type', 'under',
	'until', 'use', 'value', 'was', 'when', 'where', 'which', 'with', 'without', 'work',
]);

export interface SymbolRegistryEntryLiteV1 {
	stableSymbolId: string;
	canonicalName: string;
	symbolKind?: string | null;
	sourceRef?: string | null;
}

export interface TaskKeywordRowLiteV1 {
	taskId: string;
	title: string;
	keywords: readonly string[];
	domain?: string | null;
}

export interface AutocompleteSuggestionV1 {
	kind: 'task_keyword' | 'code_symbol' | 'task_id';
	value: string;
	label: string;
	score: number;
	sourceRef?: string | null;
}

/** Split camelCase / PascalCase / snake_case / kebab-case into normalized lowercase tokens. */
export function splitIdentifierTokensV1(text: string): string[] {
	const expanded = text
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/[_\-./:]+/g, ' ')
		.toLowerCase();
	const out: string[] = [];
	const seen = new Set<string>();
	for (const m of expanded.matchAll(/[a-z][a-z0-9]{2,}/g)) {
		const tok = m[0];
		if (!GENERIC_AUTOCOMPLETE_STOPWORDS_V1.has(tok) && !seen.has(tok)) {
			seen.add(tok);
			out.push(tok);
		}
	}
	return out;
}

/** Filter noisy generic words out of stored task keywords while preserving order. */
export function filterStoredTaskKeywordsV1(keywords: readonly string[], limit = 16): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const raw of keywords) {
		const norm = raw.trim().toLowerCase().replace(/[._-]+$/, '');
		if (norm.length < 3 || GENERIC_AUTOCOMPLETE_STOPWORDS_V1.has(norm) || seen.has(norm)) continue;
		seen.add(norm);
		out.push(norm);
		if (out.length >= limit) break;
	}
	return out;
}

/**
 * Rec 3: Prefix & substring autocomplete over filtered stored task keywords, task IDs,
 * and active symbol registry entries.
 */
export function suggestTaskAndCodeAutocompleteV1(
	prefix: string,
	corpus: {
		tasks: readonly TaskKeywordRowLiteV1[];
		symbols: readonly SymbolRegistryEntryLiteV1[];
	},
	limit = 10,
): {
	schema: 'atlas.task-code-autocomplete.v1';
	query: string;
	suggestions: AutocompleteSuggestionV1[];
	canonicalAuthority: false;
	writesPerformed: false;
} {
	const q = prefix.trim().toLowerCase();
	if (!q) {
		return {
			schema: 'atlas.task-code-autocomplete.v1',
			query: q,
			suggestions: [],
			canonicalAuthority: false,
			writesPerformed: false,
		};
	}

	const scored = new Map<string, AutocompleteSuggestionV1>();
	const upsert = (key: string, cand: AutocompleteSuggestionV1) => {
		const prev = scored.get(key);
		if (!prev || cand.score > prev.score) scored.set(key, cand);
	};

	for (const sym of corpus.symbols) {
		const low = sym.canonicalName.toLowerCase();
		const prefixMatch = low.startsWith(q);
		const containsMatch = !prefixMatch && low.includes(q);
		if (!prefixMatch && !containsMatch) continue;
		upsert(`sym:${sym.canonicalName}`, {
			kind: 'code_symbol',
			value: sym.canonicalName,
			label: `${sym.canonicalName}${sym.symbolKind ? ` (${sym.symbolKind})` : ''}`,
			score: prefixMatch ? 1.0 : 0.8,
			sourceRef: sym.sourceRef ?? null,
		});
	}

	const kwFreq = new Map<string, number>();
	for (const t of corpus.tasks) {
		if (t.taskId.toLowerCase().startsWith(q)) {
			upsert(`task:${t.taskId}`, {
				kind: 'task_id',
				value: t.taskId,
				label: `${t.taskId} — ${t.title.slice(0, 72)}`,
				score: 0.95,
			});
		}
		for (const kw of filterStoredTaskKeywordsV1(t.keywords, 32)) {
			if (kw.startsWith(q) || kw.includes(q)) {
				kwFreq.set(kw, (kwFreq.get(kw) ?? 0) + 1);
			}
		}
	}

	for (const [kw, count] of kwFreq) {
		const prefixMatch = kw.startsWith(q);
		const score = (prefixMatch ? 0.85 : 0.65) + Math.min(0.1, count * 0.01);
		upsert(`kw:${kw}`, {
			kind: 'task_keyword',
			value: kw,
			label: `${kw} (${count} tasks)`,
			score: Math.round(score * 1000) / 1000,
		});
	}

	const suggestions = [...scored.values()]
		.sort((a, b) => b.score - a.score || a.value.localeCompare(b.value))
		.slice(0, Math.min(Math.max(1, limit), 50));

	return {
		schema: 'atlas.task-code-autocomplete.v1',
		query: q,
		suggestions,
		canonicalAuthority: false,
		writesPerformed: false,
	};
}

/**
 * Rec 5: Match query tokens against the active symbol registry inside the intent step
 * so domain/keyword extraction picks out real symbols instead of returning empty/general.
 */
export function extractSymbolAwareQueryKeywordsV1(
	query: string,
	symbols: readonly SymbolRegistryEntryLiteV1[],
	limit = 8,
): {
	schema: 'atlas.symbol-aware-intent-keywords.v1';
	filteredKeywords: string[];
	matchedSymbols: Array<{
		stableSymbolId: string;
		canonicalName: string;
		sourceRef: string | null;
		overlapScore: number;
		matchedTokens: string[];
	}>;
	inferredDomainHint: string;
	canonicalAuthority: false;
	writesPerformed: false;
} {
	const queryTokens = splitIdentifierTokensV1(query);
	const querySet = new Set(queryTokens);
	const rawLower = query.toLowerCase();

	const matches: Array<{
		stableSymbolId: string;
		canonicalName: string;
		sourceRef: string | null;
		overlapScore: number;
		matchedTokens: string[];
	}> = [];

	for (const sym of symbols) {
		const exactMention = rawLower.includes(sym.canonicalName.toLowerCase());
		const symTokens = splitIdentifierTokensV1(
			`${sym.canonicalName} ${sym.sourceRef ?? ''}`,
		);
		const hitTokens = symTokens.filter((t) => querySet.has(t));
		if (!exactMention && hitTokens.length < 2) continue;
		const overlapScore = exactMention
			? 1.0
			: Math.round((hitTokens.length / Math.max(querySet.size, 1)) * 1000) / 1000;
		matches.push({
			stableSymbolId: sym.stableSymbolId,
			canonicalName: sym.canonicalName,
			sourceRef: sym.sourceRef ?? null,
			overlapScore,
			matchedTokens: exactMention ? [sym.canonicalName.toLowerCase(), ...hitTokens] : hitTokens,
		});
	}

	matches.sort((a, b) => b.overlapScore - a.overlapScore || a.canonicalName.localeCompare(b.canonicalName));
	const topMatches = matches.slice(0, limit);

	// Derive a non-generic domain hint from matched symbols / technical tokens
	const joined = `${queryTokens.join(' ')} ${topMatches.map((m) => m.sourceRef ?? '').join(' ')}`.toLowerCase();
	const inferredDomainHint =
		/\b(engram|memory|valkey|redis|bitfrost)\b/.test(joined) ? 'memory_and_cache'
		: /\b(postgres|pgvector|gin|paradedb|drizzle|sql)\b/.test(joined) ? 'database_postgresql'
		: /\b(qdrant|embedding|eg2|cuvs|cagra|turbovec)\b/.test(joined) ? 'vector_retrieval'
		: /\b(ontology|obo|oak|curie|hyperedge|kag|dag)\b/.test(joined) ? 'ontology_and_graph'
		: /\b(dspy|gepa|hmm|ace|manifest|prompt)\b/.test(joined) ? 'agentic_policy_and_ace'
		: topMatches.length > 0 ? 'code_symbol_targeted' : 'general';

	return {
		schema: 'atlas.symbol-aware-intent-keywords.v1',
		filteredKeywords: queryTokens,
		matchedSymbols: topMatches,
		inferredDomainHint,
		canonicalAuthority: false,
		writesPerformed: false,
	};
}
