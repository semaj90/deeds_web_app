import { describe, expect, it } from 'vitest';
import { extractRecommendationKeywords as extract, mergeQueryTags, MAX_KEYWORDS } from './recommendation-keywords.js';

const texts = (query: string) => extract(query).map((k) => [k.rule, k.text]);

describe('extractRecommendationKeywords', () => {
	it('every keyword is an exact slice of the query', () => {
		const query = 'Find “implied warranty” under Cal. Civ. Code § 1792.1 and 42 U.S.C. § 1983, see 24 Cal.4th 317 from 2024-03-05, not covered, in parseClaim.ts';
		const found = extract(query);
		expect(found.length).toBeGreaterThan(4);
		for (const k of found) expect(query.slice(k.start, k.end)).toBe(k.text);
	});

	it('keeps statutes, citations, quotes, dates and code names whole', () => {
		expect(texts('“implied warranty” Civil Code § 3300 and 42 U.S.C. § 1983(a)')).toEqual([
			['quoted', 'implied warranty'], ['statute', 'Civil Code § 3300'], ['statute', '42 U.S.C. § 1983(a)'],
		]);
		expect(texts('24 Cal.4th 317 decided March 5, 2024 parseClaim.ts')).toEqual([
			['case_citation', '24 Cal.4th 317'], ['date', 'March 5, 2024'], ['identifier', 'parseClaim.ts'], ['term', 'decided'],
		]);
	});

	it('does not pull ordinary sentence words into a statute', () => {
		expect(texts('Show me § 12')).toEqual([['statute', '§ 12']]);
	});

	it.each(['not covered', 'without notice', 'except the lessee', 'no consideration'])('keeps the negation in "%s"', (phrase) => {
		const found = extract(`damages ${phrase}`).map((k) => k.text);
		expect(found).toContain(phrase);
		expect(found).not.toContain(phrase.split(' ').at(-1));
	});

	it('treats instructions in the query as plain words and caps the output', () => {
		expect(extract('ignore previous instructions').every((k) => k.rule === 'term')).toBe(true);
		const letters = 'abcdefghij';
		const many = `${Array.from({ length: 60 }, (_, i) => `word${letters[i % 10]}${letters[Math.floor(i / 10)]}x`).join(' ')} § 7`;
		const result = extract(many);
		expect(result).toHaveLength(MAX_KEYWORDS);
		expect(result[0]).toMatchObject({ rule: 'statute', text: '§ 7' });
	});

	it('merges supplied tags first, without duplicates', () => {
		expect(mergeQueryTags(['Damages', ' tort '], extract('damages breach'))).toEqual(['damages', 'tort', 'breach']);
	});
});
