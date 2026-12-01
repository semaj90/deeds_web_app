/**
 * Deterministic keywords from the user's own words. No model, no network, no logging.
 * Every keyword is an exact slice of the query (`query.slice(start, end) === text`), so nothing is invented.
 * The query is data: its content never changes permissions or the rules applied here.
 * The full query is still embedded unchanged; these only feed tag matching.
 */
export type KeywordRule = 'quoted' | 'statute' | 'case_citation' | 'date' | 'identifier' | 'negated' | 'term';

export interface QueryKeyword {
	text: string;
	rule: KeywordRule;
	start: number;
	end: number;
}

const CODE_NAMES =
	'(?:Civil|Civ\\.|Penal|Pen\\.|Evidence|Evid\\.|Government|Gov\\.|Labor|Lab\\.|Commercial|Com\\.|Family|Fam\\.|Vehicle|Veh\\.|Probate|Prob\\.|Corporations|Corp\\.|Business and Professions|Bus\\. & Prof\\.|Health and Safety|Code of Civil Procedure|Code Civ\\. Proc\\.)';
const SECTION = '\\d+(?:[.\\-]\\d+)*(?:\\([A-Za-z0-9]+\\))*';

/** Priority order: an earlier rule claims its characters, so later rules cannot split them. */
const PATTERNS: Array<[KeywordRule, RegExp]> = [
	['quoted', /(?<=["“])[^"“”]{2,200}(?=["”])/g],
	['statute', new RegExp(`(?:\\b\\d+\\s+(?:U\\.S\\.C\\.|C\\.F\\.R\\.)\\s*|\\b(?:Cal\\.\\s+)?${CODE_NAMES}(?:\\s+Code)?\\s*)?§{1,2}\\s*${SECTION}`, 'g')],
	['case_citation', /\b\d{1,4}\s+(?:U\.S\.|S\.\s?Ct\.|F\.\s?Supp\.(?:\s?[23]d)?|F\.(?:2d|3d|4th)?|Cal\.(?:\s?App\.)?(?:\s?(?:2d|3d|4th|5th))?|P\.(?:2d|3d)|N\.E\.(?:2d|3d)?)\s+\d{1,5}\b/g],
	['date', /\b(?:\d{4}-\d{2}-\d{2}|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4})\b/g],
	['identifier', /\b(?:[\w-]+\.(?:ts|js|py|pdf|docx?|txt)|[a-z]+(?:[A-Z][a-z0-9]*)+|[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+)\b/g],
	// A negation keeps the word it negates, so "not covered" never turns into "covered".
	['negated', /\b(?:not|no|never|without|except|excluding|unless)\s+(?:(?:a|an|the|any)\s+)?[A-Za-z][A-Za-z'-]+/gi],
	['term', /\b[A-Za-z][A-Za-z'-]{2,}\b/g],
];

const STOP_WORDS = new Set(
	'the and are was were been being have has had does did will would could should may might shall can for with from into about between through after before above below but then than what which who whom how when where why all each every both find show give tell please search list any some this that these those their there them they our your you its his her'.split(' '),
);

export const MAX_KEYWORDS = 20;

export function extractRecommendationKeywords(query: string): QueryKeyword[] {
	const claimed: Array<[number, number]> = [];
	const found: QueryKeyword[] = [];
	for (const [rule, pattern] of PATTERNS) {
		for (const match of query.matchAll(pattern)) {
			const start = match.index;
			const end = start + match[0].length;
			if (claimed.some(([from, to]) => start < to && end > from)) continue;
			claimed.push([start, end]);
			if (rule === 'term' && STOP_WORDS.has(match[0].toLowerCase())) continue;
			found.push({ text: match[0], rule, start, end });
		}
	}
	// Specific rules first, so the cap drops plain terms before citations and negations.
	const seen = new Set<string>();
	return found
		.filter((k) => k.text.length <= 200 && !seen.has(k.text.toLowerCase()) && !!seen.add(k.text.toLowerCase()))
		.slice(0, MAX_KEYWORDS);
}

/** Caller-supplied tags first, then keywords; lower-cased, without duplicates, capped like the request schema. */
export function mergeQueryTags(supplied: readonly string[], keywords: readonly QueryKeyword[]): string[] {
	return [...new Set([...supplied, ...keywords.map((k) => k.text)].map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 50);
}
