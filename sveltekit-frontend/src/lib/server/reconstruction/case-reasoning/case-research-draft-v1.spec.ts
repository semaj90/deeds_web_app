// @vitest-environment node
// All authorities below are invented. None is a real case, statute or citation.
import { describe, expect, it, vi } from 'vitest';
import { labelAuthorityV1, rankAuthoritiesV1, type AuthorityCandidateV1 } from './authority-ranking-v1.js';
import { filterSourcesToScopeV1, isCaseResearchAuthorizedV1 } from './case-research-access-v1.js';
import { generateCaseResearchDraftV1 } from './case-research-draft-v1.js';

const CASE = '33333333-3333-4333-8333-333333333333';
const OTHER_CASE = '44444444-4444-4444-8444-444444444444';
const scope = { actorId: 5, tenantId: 'tenant-a', caseId: CASE };
const matter = { applicableJurisdictions: ['XX-STATE', 'XX-FED'], bindingBodyIds: ['fictional-high-court'], asOfDate: '2026-01-01' };
const QUOTE = 'Fictional Code of Examplia section 0.0: a lantern keeper shall keep the lantern lit.';

function candidate(
	chunkId: string,
	overrides: Partial<AuthorityCandidateV1> = {},
	authority: { jurisdiction: string; kind: 'statute' | 'case'; citation: string } = { jurisdiction: 'XX-STATE', kind: 'statute', citation: 'Fict. Code § 0.0' },
): AuthorityCandidateV1 {
	return {
		tenantId: null,
		caseId: null,
		sourceRef: `fixture:${chunkId}`,
		jurisdictionLevel: 'state',
		issuingBodyId: null,
		effectiveDate: '2020-01-01',
		currentness: 'CURRENT_VERIFIED',
		directCitationVerified: true,
		similarity: 0.5,
		citation: {
			ordinal: 1, chunkId, documentId: `doc-${chunkId}`, documentTitle: `Fictional ${chunkId}`,
			sourceHash: 'c'.repeat(64), documentRevision: 'rev-1', parserRevision: 'p1', pageStart: 1, pageEnd: 1,
			charStart: 10, charEnd: 10 + QUOTE.length, charOffsetUnit: 'utf16_code_units', chunkHash: 'd'.repeat(64),
			quote: QUOTE, authority,
		},
		...overrides,
	};
}

const cite = (chunkId: string, overrides: Record<string, unknown> = {}) => ({
	ordinal: 1, chunkId, sourceHash: 'c'.repeat(64), documentRevision: 'rev-1', charStart: 10, charEnd: 40, ...overrides,
});
const reply = (text = 'Both concern a duty to keep a lantern lit; who held the lantern is not established.', citation = cite('a')) =>
	JSON.stringify({ status: 'DRAFT', statements: [{ kind: 'SIMILARITY', text, citations: [citation] }] });

function run(options: {
	candidates?: AuthorityCandidateV1[];
	authorize?: () => Promise<boolean>;
	answer?: string;
} = {}) {
	const propose = vi.fn(async (_prompt: { system: string; user: string }) => options.answer ?? reply());
	const retrieve = vi.fn(async () => ({ facts: [], candidates: options.candidates ?? [candidate('a')] }));
	return {
		propose,
		retrieve,
		result: generateCaseResearchDraftV1({
			scope, authorize: options.authorize ?? (async () => true), retrieve, matter,
			retrievalRevision: 'retrieval-1', modelRevision: 'fixture-model', propose,
		}),
	};
}

describe('authority labels and order (CASE-03)', () => {
	it.each([
		['enacted law in jurisdiction', candidate('a'), 'POTENTIALLY_CONTROLLING'],
		['non-binding court', candidate('a', { issuingBodyId: 'fictional-trial-court' }, { jurisdiction: 'XX-STATE', kind: 'case', citation: 'Doe v. Placeholder (fictional)' }), 'PERSUASIVE'],
		['other jurisdiction', candidate('a', {}, { jurisdiction: 'YY-STATE', kind: 'statute', citation: 'Fict. § 1' }), 'OUT_OF_JURISDICTION'],
		['superseded', candidate('a', { currentness: 'SUPERSEDED' }), 'SUPERSEDED_OR_UNCERTAIN'],
		['future effective', candidate('a', { effectiveDate: '2027-01-01' }), 'SUPERSEDED_OR_UNCERTAIN'],
		['unverified citation', candidate('a', { directCitationVerified: false, similarity: 1 }), 'NOT_VERIFIED'],
		['no date', candidate('a', { effectiveDate: null }), 'NOT_VERIFIED'],
	])('%s', (_name, input, label) => {
		expect(labelAuthorityV1(input, matter).label).toBe(label);
	});

	it('orders by label then level, never by similarity alone, and discloses conflicts', () => {
		const { ranked, conflicts } = rankAuthoritiesV1([
			candidate('z', { similarity: 0.99, currentness: 'UNKNOWN' }),
			candidate('b', { similarity: 0.9, conflictsWithChunkIds: ['a'] }),
			candidate('a', { similarity: 0.1, jurisdictionLevel: 'federal', conflictsWithChunkIds: ['b', 'missing'] }, { jurisdiction: 'XX-FED', kind: 'statute', citation: 'Fict. U.C. § 0' }),
		], matter);
		expect(ranked.map((entry) => entry.citation.chunkId)).toEqual(['a', 'b', 'z']);
		expect(conflicts).toEqual([{ chunkIds: ['a', 'b'] }]);
	});
});

describe('case scope (CASE-06)', () => {
	it('fails closed', async () => {
		expect(await isCaseResearchAuthorizedV1(scope, undefined)).toBe(false);
		expect(await isCaseResearchAuthorizedV1(scope, async () => { throw new Error('db down'); })).toBe(false);
		expect(await isCaseResearchAuthorizedV1(scope, (async () => ({ id: CASE })) as never)).toBe(false);
		expect(await isCaseResearchAuthorizedV1({ ...scope, tenantId: '' }, async () => true)).toBe(false);
	});

	it('excludes cross-tenant, cross-case and unowned sources', () => {
		const kept = filterSourcesToScopeV1(scope, [
			{ id: 'public', tenantId: null, caseId: null },
			{ id: 'mine', tenantId: 'tenant-a', caseId: CASE },
			{ id: 'tenant', tenantId: 'tenant-a', caseId: null },
			{ id: 'other-case', tenantId: 'tenant-a', caseId: OTHER_CASE },
			{ id: 'other-tenant', tenantId: 'tenant-b', caseId: CASE },
			{ id: 'unowned', caseId: null } as never,
		]);
		expect(kept.map((entry) => (entry as { id: string }).id)).toEqual(['public', 'mine', 'tenant']);
	});

	it('returns a bare denial without retrieving', async () => {
		const attempt = run({ authorize: async () => false });
		expect(await attempt.result).toEqual({ status: 'DENIED' });
		expect(attempt.retrieve).not.toHaveBeenCalled();
	});

	it('re-checks access before returning a draft', async () => {
		const authorize = vi.fn(async () => authorize.mock.calls.length === 1);
		expect(await run({ authorize }).result).toEqual({ status: 'DENIED' });
	});

	it('never shows a cross-tenant source to the model', async () => {
		const attempt = run({ candidates: [candidate('a'), candidate('secret', { tenantId: 'tenant-b', caseId: CASE })] });
		await attempt.result;
		expect(attempt.propose.mock.calls[0]![0].user).not.toContain('secret');
	});
});

describe('research draft (CASE-04 / CASE-05)', () => {
	it('produces a deterministic non-canonical draft with exact source revisions', async () => {
		const [first, second] = await Promise.all([run().result, run().result]);
		expect(first).toEqual(second);
		expect(first.status).toBe('DRAFT');
		if (first.status !== 'DRAFT') return;
		expect(first.draft).toMatchObject({
			canonicalAuthority: false,
			reviewStatus: 'PENDING_ATTORNEY_REVIEW',
			reviewerDecision: null,
			revisions: { retrieval: 'retrieval-1', model: 'fixture-model' },
			sources: [{ chunkId: 'a', documentRevision: 'rev-1', label: 'POTENTIALLY_CONTROLLING' }],
		});
		expect(JSON.stringify(first.draft)).not.toMatch(/personOfInterest|poiId/i);
	});

	it('abstains without calling the model when no source qualifies', async () => {
		const attempt = run({ candidates: [candidate('a', { currentness: 'OVERRULED' })] });
		expect(await attempt.result).toEqual({ status: 'NO_RECOMMENDATION', reason: 'NO_QUALIFIED_SOURCE' });
		expect(attempt.propose).not.toHaveBeenCalled();
	});

	it.each([
		['guilt', reply('The keeper is guilty.'), 'UNSUPPORTED_CONCLUSION'],
		['proof by analogy', reply('This proves that the duty was breached.'), 'UNSUPPORTED_CONCLUSION'],
		['invented source', reply(undefined, cite('nope')), 'UNKNOWN_SOURCE'],
		['stale revision', reply(undefined, cite('a', { documentRevision: 'rev-0' })), 'SOURCE_REVISION_MISMATCH'],
		['span overrun', reply(undefined, cite('a', { charEnd: 9999 })), 'SPAN_OUTSIDE_SOURCE'],
		['uncited', JSON.stringify({ status: 'DRAFT', statements: [{ kind: 'MISSING_FACT', text: 'x', citations: [] }] }), 'RESPONSE_SCHEMA_INVALID'],
	])('rejects %s', async (_name, answer, code) => {
		const result = await run({ answer }).result;
		expect(result).toMatchObject({ status: 'REJECTED' });
		if (result.status === 'REJECTED') expect(result.errors).toContain(code);
	});
});
