import { describe, it, expect, vi } from 'vitest';
import {
	buildContextualProposalsV1,
	buildContextualProposalsFromSearchPacketsV1,
	MAX_CONTEXTUAL_PROPOSALS,
	toContextualProposalRowV1,
	contextualProposalFromRecommendationV1,
	buildProposalsFromWorkboardTasksV1,
	withTaskDocumentFallbackV1,
	WORKBOARD_RANKER_REVISION_V1,
	type WorkboardReadyTaskV1,
	persistContextualProposalsV1,
	drizzleContextualProposalWriterDepsV1,
	ContextualProposalWriteErrorV1,
	type ContextualProposalRowV1,
	type ContextualProposalV1,
	type ProposalCandidateV1
} from './contextual-proposals-v1.js';
import { createRecommendationProposalV1 } from '../atlas/recommendation/recommendation-contract-v1.js';

const base = (over: Partial<ProposalCandidateV1> = {}): ProposalCandidateV1 => ({
	taskId: 'task-1', candidateId: 'candidate-1', actionId: 'a', title: 'A', rationale: 'r', rawScore: 1, eligible: true,
	evidenceRefs: ['src/x.ts'], requiredTools: [], prerequisites: [], workspaceRevision: 'sha256:' + 'b'.repeat(64),
	sourceRevision: 'sha256:' + 'a'.repeat(64), ...over,
});

describe('buildContextualProposalsFromSearchPacketsV1', () => {
	const good = {
		packetKey: 'packet-1', sourceRef: 'src/routes/search.ts', identityStatus: 'canonical',
		sourceRevision: 'sha256:' + 'a'.repeat(64), workspaceRevision: 'sha256:' + 'b'.repeat(64), score: 0.82,
		title: 'Search route'
	};

	it('adapts only revision-qualified canonical SearchRuntime hits into proposal-only review items', () => {
		const proposals = buildContextualProposalsFromSearchPacketsV1([good], { fsmState: 'RETRIEVAL_COMPLETE' });
		expect(proposals).toHaveLength(1);
		expect(proposals[0]).toMatchObject({
			candidateId: 'packet-1', actionId: 'AST_EXPAND', rank: 1,
			relativeScoreShare: 1, confidence: null, status: 'PROPOSAL_ONLY', executionAllowed: false,
			evidenceRefs: ['src/routes/search.ts']
		});
	});

	it('rejects projection aliases, missing revision pins, unavailable scores, and duplicate identities', () => {
		const proposals = buildContextualProposalsFromSearchPacketsV1([
			good,
			{ ...good, packetKey: 'alias', identityStatus: 'projection_exact' },
			{ ...good, packetKey: 'stale', sourceRevision: null },
			{ ...good, packetKey: 'missing-score', score: null, fusionScore: null },
			{ ...good, packetKey: 'packet-1', score: 0.5 }
		], { fsmState: 'RETRIEVAL_COMPLETE' });
		expect(proposals).toHaveLength(1);
		expect(proposals[0].candidateId).toBe('packet-1');
	});
});

describe('buildContextualProposalsV1', () => {
	it('returns zero proposals when no candidate is eligible', () => {
		expect(buildContextualProposalsV1([base({ eligible: false })])).toEqual([]);
	});

	it('returns zero proposals for an empty candidate list (never invents)', () => {
		expect(buildContextualProposalsV1([])).toEqual([]);
	});

	it('drops ungrounded candidates with no evidence refs', () => {
		expect(buildContextualProposalsV1([base({ evidenceRefs: [] })])).toEqual([]);
		expect(buildContextualProposalsV1([base({ evidenceRefs: ['   '] })])).toEqual([]);
	});

	it('drops non-finite or negative scores', () => {
		expect(buildContextualProposalsV1([base({ rawScore: Number.NaN }), base({ actionId: 'b', rawScore: -1 })])).toEqual([]);
	});

	it('caps the output at four proposals', () => {
		const many = Array.from({ length: 9 }, (_, i) => base({ actionId: `a${i}`, rawScore: i + 1 }));
		expect(buildContextualProposalsV1(many)).toHaveLength(MAX_CONTEXTUAL_PROPOSALS);
	});

	it('ranks by score descending with deterministic actionId tie-break', () => {
		const out = buildContextualProposalsV1([
			base({ actionId: 'zeta', rawScore: 2 }),
			base({ actionId: 'alpha', rawScore: 2 }),
			base({ actionId: 'mid', rawScore: 5 }),
		]);
		expect(out.map((p) => p.actionId)).toEqual(['mid', 'alpha', 'zeta']);
		expect(out.map((p) => p.rank)).toEqual([1, 2, 3]);
	});

	it('is repeatable for identical input', () => {
		const input = [base({ actionId: 'b', rawScore: 3 }), base({ actionId: 'a', rawScore: 3 })];
		expect(buildContextualProposalsV1(input)).toEqual(buildContextualProposalsV1(input));
	});

	it('keeps confidence null and never allows execution', () => {
		const [p] = buildContextualProposalsV1([base()]);
		expect(p.confidence).toBeNull();
		expect(p.executionAllowed).toBe(false);
		expect(p.status).toBe('PROPOSAL_ONLY');
	});

	it('reports relative score shares that sum to about one, not probabilities', () => {
		const out = buildContextualProposalsV1([base({ actionId: 'a', rawScore: 3 }), base({ actionId: 'b', rawScore: 1 })]);
		expect(out[0].relativeScoreShare).toBeCloseTo(0.75, 4);
		expect(out[1].relativeScoreShare).toBeCloseTo(0.25, 4);
		expect(out.reduce((s, p) => s + (p.relativeScoreShare ?? 0), 0)).toBeCloseTo(1, 3);
	});

	const fsmPacket = {
		packetKey: 'packet-1', sourceRef: 'src/routes/search.ts', identityStatus: 'canonical',
		sourceRevision: 'sha256:' + 'a'.repeat(64), workspaceRevision: 'sha256:' + 'b'.repeat(64), score: 0.82, title: 'Search route'
	};
	it('fails closed on an unknown FSM state', () => {
		expect(buildContextualProposalsFromSearchPacketsV1([fsmPacket], { fsmState: 'NOT_A_STATE' as never })).toEqual([]);
	});

	it('proposes nothing when the FSM state allows no action', () => {
		expect(buildContextualProposalsFromSearchPacketsV1([fsmPacket], { fsmState: 'TASK_BLOCKED' })).toEqual([]);
	});

	it('proposes a document review only when the state allows BM25_SEARCH', () => {
		const doc = { ...fsmPacket, packetKey: 'doc-1', sourceRef: 'docs/guide.md', title: 'Guide' };
		const out = buildContextualProposalsFromSearchPacketsV1([doc], { fsmState: 'RETRIEVAL_COMPLETE' });
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ actionId: 'BM25_SEARCH', executionAllowed: false });
	});

	it('keeps a null workspace revision as null rather than inventing one', () => {
		const [p] = buildContextualProposalsV1([base({ workspaceRevision: null })]);
		expect(p.workspaceRevision).toBeNull();
	});
});

describe('toContextualProposalRowV1', () => {
	const good = () => buildContextualProposalsV1([base()])[0];

	it('maps a valid proposal to a table row that is not executable and has null confidence', () => {
		const row = toContextualProposalRowV1(good());
		expect(row.status).toBe('PROPOSAL_ONLY');
		expect(row.execution_allowed).toBe(false);
		expect(row.confidence).toBeNull();
		expect(row.evidence_refs).toEqual(['src/x.ts']);
	});

	it('refuses executable, confidence-bearing, ungrounded, or unqualified proposals', () => {
		expect(() => toContextualProposalRowV1({ ...good(), executionAllowed: true } as never)).toThrow('PROPOSAL_EXECUTION_NOT_ALLOWED');
		expect(() => toContextualProposalRowV1({ ...good(), confidence: 0.9 } as never)).toThrow('PROPOSAL_CONFIDENCE_MUST_BE_NULL');
		expect(() => toContextualProposalRowV1({ ...good(), evidenceRefs: [] })).toThrow('PROPOSAL_EVIDENCE_REQUIRED');
		expect(() => toContextualProposalRowV1({ ...good(), sourceRevision: 'sha256:xyz' })).toThrow('PROPOSAL_SOURCE_REVISION_INVALID');
		expect(() => toContextualProposalRowV1({ ...good(), relativeScoreShare: 1.5 })).toThrow('PROPOSAL_SHARE_OUT_OF_RANGE');
	});
});

vi.mock('$lib/server/db/schema-postgres.js', () => ({ contextualProposals: { __table: 'contextual_proposals' } }));

describe('persistContextualProposalsV1', () => {
	const two = () => buildContextualProposalsV1([
		base({ candidateId: 'c1', actionId: 'a1', rawScore: 3 }),
		base({ candidateId: 'c2', actionId: 'a2', rawScore: 1 }),
	]);
	const deps = () => ({ insertRows: vi.fn(async (_rows: ContextualProposalRowV1[]) => undefined) });

	it('inserts the mapped rows once and reports their ids', async () => {
		const d = deps();
		const proposals = two();
		const result = await persistContextualProposalsV1(proposals, d);
		expect(d.insertRows).toHaveBeenCalledTimes(1);
		expect(result.written).toBe(proposals.length);
		expect(result.proposalIds).toEqual(proposals.map((p) => p.proposalId));
		const rows = d.insertRows.mock.calls[0]![0];
		expect(rows.every((r) => r.status === 'PROPOSAL_ONLY' && r.execution_allowed === false && r.confidence === null)).toBe(true);
	});

	it('writes nothing for an empty batch', async () => {
		const d = deps();
		expect(await persistContextualProposalsV1([], d)).toEqual({ written: 0, proposalIds: [] });
		expect(d.insertRows).not.toHaveBeenCalled();
	});

	it('rejects an oversized batch before any insert', async () => {
		const d = deps();
		const [p] = two();
		const many = Array.from({ length: MAX_CONTEXTUAL_PROPOSALS + 1 }, (_, i) => ({ ...p, proposalId: `p-${i}` }));
		await expect(persistContextualProposalsV1(many, d)).rejects.toThrow('PROPOSAL_BATCH_TOO_LARGE');
		expect(d.insertRows).not.toHaveBeenCalled();
	});

	it('is all-or-nothing: one invalid proposal writes none, even if earlier ones are valid', async () => {
		const d = deps();
		const [good, other] = two();
		const bad = { ...other, confidence: 0.9 } as unknown as ContextualProposalV1;
		await expect(persistContextualProposalsV1([good, bad], d)).rejects.toThrow('PROPOSAL_CONFIDENCE_MUST_BE_NULL');
		expect(d.insertRows).not.toHaveBeenCalled();
	});

	it('refuses duplicate proposal ids instead of upserting', async () => {
		const d = deps();
		const [p] = two();
		await expect(persistContextualProposalsV1([p, { ...p }], d)).rejects.toBeInstanceOf(ContextualProposalWriteErrorV1);
		expect(d.insertRows).not.toHaveBeenCalled();
	});

	it('does not swallow an insert failure', async () => {
		const failing = { insertRows: vi.fn(async (_rows: ContextualProposalRowV1[]) => { throw new Error('db down'); }) };
		await expect(persistContextualProposalsV1(two(), failing)).rejects.toThrow('db down');
	});
});

describe('drizzleContextualProposalWriterDepsV1', () => {
	it('maps rows to Drizzle columns with a string share, null confidence, and proposal-only flags', async () => {
		const values = vi.fn(async (_values: unknown) => undefined);
		const executor = { insert: vi.fn(() => ({ values })) };
		const proposals = buildContextualProposalsV1([base({ candidateId: 'c1', actionId: 'a1', rawScore: 2 })]);
		await persistContextualProposalsV1(proposals, drizzleContextualProposalWriterDepsV1(executor));
		expect(executor.insert).toHaveBeenCalledWith({ __table: 'contextual_proposals' });
		const written = values.mock.calls[0]![0] as Array<Record<string, unknown>>;
		expect(written).toHaveLength(1);
		expect(written[0]).toMatchObject({
			candidateId: 'c1', actionId: 'a1', rank: 1, relativeScoreShare: '1.0000',
			confidence: null, status: 'PROPOSAL_ONLY', executionAllowed: false,
		});
		expect(written[0].evidenceRefs).toEqual(['src/x.ts']);
	});
});

describe('merged contract: qualification, manifest binding, and correlation', () => {
	const one = (over: Partial<ContextualProposalV1> = {}): ContextualProposalV1 => ({
		...buildContextualProposalsV1([base()])[0]!, ...over,
	});
	const hex = (c: string) => c.repeat(64);

	it('defaults to ADVISORY with null manifest and correlation fields', () => {
		expect(toContextualProposalRowV1(one())).toMatchObject({
			qualification: 'ADVISORY', context_manifest_checksum: null, ranker_revision: null,
			thread_id: null, turn_id: null, run_id: null, evidence_digest: null, receipt_ref: null, confidence: null,
		});
	});

	it('allows ADVISORY and ABSTAIN without a manifest checksum, so workboard proposals are not blocked on Graphify', () => {
		for (const qualification of ['ADVISORY', 'ABSTAIN'] as const) {
			expect(toContextualProposalRowV1(one({ qualification, contextManifestChecksum: null })).qualification).toBe(qualification);
		}
	});

	it('requires a manifest checksum for QUALIFIED, matching the table CHECK', () => {
		expect(() => toContextualProposalRowV1(one({ qualification: 'QUALIFIED' }))).toThrow('PROPOSAL_QUALIFIED_REQUIRES_MANIFEST_CHECKSUM');
		expect(toContextualProposalRowV1(one({ qualification: 'QUALIFIED', contextManifestChecksum: hex('c') })).context_manifest_checksum).toBe(hex('c'));
	});

	it('rejects malformed qualification, checksum, and evidence digest', () => {
		expect(() => toContextualProposalRowV1(one({ qualification: 'MAYBE' as never }))).toThrow('PROPOSAL_QUALIFICATION_INVALID');
		expect(() => toContextualProposalRowV1(one({ contextManifestChecksum: 'sha256:' + hex('c') }))).toThrow('PROPOSAL_MANIFEST_CHECKSUM_INVALID');
		expect(() => toContextualProposalRowV1(one({ evidenceDigest: 'nope' }))).toThrow('PROPOSAL_EVIDENCE_DIGEST_INVALID');
	});

	it('carries correlation ids and the ranker revision through to the row', () => {
		const row = toContextualProposalRowV1(one({ threadId: 'th', turnId: 'tu', runId: 'ru', receiptRef: 'receipt:1', rankerRevision: 'ranker-v1', evidenceDigest: hex('d') }));
		expect(row).toMatchObject({ thread_id: 'th', turn_id: 'tu', run_id: 'ru', receipt_ref: 'receipt:1', ranker_revision: 'ranker-v1', evidence_digest: hex('d') });
	});

	it('adapts a RecommendationProposalV1 into the one persisted shape without inventing values', () => {
		const rec = createRecommendationProposalV1({
			requestId: 'req-1', queryIntent: 'fix search route',
			candidate: { canonicalId: 'canon-1', packetKey: 'packet-1', sourceRevision: 'sha256:' + hex('a'), graphRevision: null, representationRevision: 'semantic_768_eg2_trt_rtx_v1' },
			proposal: { kind: 'helper', action: 'run ast-grep helper', rationale: 'matches the failing route' },
			scores: { retrieval: 0.8, semantic: 0.7, structural: 0.6, final: 0.7 },
			evidenceRefs: ['src/routes/search.ts'], rankerRevision: 'ranker-v1', contextManifestChecksum: hex('c'),
			qualification: 'QUALIFIED', requiresApproval: true,
		});
		const proposal = contextualProposalFromRecommendationV1(rec, { taskId: 'task-9', rank: 1, relativeScoreShare: 1, workspaceRevision: null, threadId: 'th' });
		expect(proposal).toMatchObject({
			taskId: 'task-9', candidateId: 'canon-1', actionId: 'helper:run ast-grep helper', confidence: null,
			status: 'PROPOSAL_ONLY', executionAllowed: false, qualification: 'QUALIFIED', contextManifestChecksum: hex('c'),
			rankerRevision: 'ranker-v1', sourceRevision: 'sha256:' + hex('a'), threadId: 'th',
		});
		expect(toContextualProposalRowV1(proposal).qualification).toBe('QUALIFIED');
	});

	it('writes the merged columns through the Drizzle seam', async () => {
		const values = vi.fn(async (_values: unknown) => undefined);
		const executor = { insert: vi.fn(() => ({ values })) };
		const d = drizzleContextualProposalWriterDepsV1(executor);
		await d.insertRows([toContextualProposalRowV1(one({ qualification: 'ABSTAIN', threadId: 'th', rankerRevision: 'r1' }))]);
		const written = values.mock.calls[0]![0] as Array<Record<string, unknown>>;
		expect(written[0]).toMatchObject({ qualification: 'ABSTAIN', contextManifestChecksum: null, threadId: 'th', rankerRevision: 'r1', confidence: null, executionAllowed: false });
	});
});

describe('buildProposalsFromWorkboardTasksV1', () => {
	const rev = (ch: string) => 'sha256:' + ch.repeat(64);
	const task = (over: Partial<WorkboardReadyTaskV1> = {}): WorkboardReadyTaskV1 => ({
		stableKey: 'chg-1:1.1', changeId: 'chg-1', title: 'Wire the adapter', blockerKey: null,
		blockerClass: 'UNCLASSIFIED_POSSIBLY_READY', fileRefs: ['src/a.ts', 'src/b.ts'], ...over,
	});
	const known: Record<string, string> = { 'src/a.ts': rev('a'), 'src/b.ts': rev('b') };
	const ctx = { sourceRevisionFor: (ref: string) => known[ref] ?? null };

	it('builds advisory proposals that persist cleanly and never depend on a manifest', () => {
		const { proposals, dropped } = buildProposalsFromWorkboardTasksV1([task()], ctx);
		expect(dropped).toEqual([]);
		expect(proposals[0]).toMatchObject({
			taskId: 'chg-1:1.1', rank: 1, relativeScoreShare: null, confidence: null, status: 'PROPOSAL_ONLY',
			executionAllowed: false, qualification: 'ADVISORY', contextManifestChecksum: null,
			rankerRevision: WORKBOARD_RANKER_REVISION_V1, sourceRevision: rev('a'),
			evidenceRefs: ['openspec:chg-1#chg-1:1.1', 'src/a.ts', 'src/b.ts'],
		});
		const row = toContextualProposalRowV1(proposals[0]!);
		expect(row.task_id).toBe('chg-1:1.1');
		expect(row.evidence_digest).toMatch(/^[a-f0-9]{64}$/);
	});

	it('never invents a source revision: unresolved refs are dropped and a task with none is dropped', () => {
		const { proposals, dropped } = buildProposalsFromWorkboardTasksV1([
			task({ stableKey: 'k-partial', fileRefs: ['src/missing.ts', 'src/b.ts'] }),
			task({ stableKey: 'k-none', fileRefs: ['src/missing.ts'] }),
			task({ stableKey: 'k-empty', fileRefs: [] }),
		], ctx);
		expect(proposals.map((p) => p.taskId)).toEqual(['k-partial']);
		expect(proposals[0]!.sourceRevision).toBe(rev('b'));
		expect(proposals[0]!.evidenceRefs).not.toContain('src/missing.ts');
		expect(dropped).toEqual([{ stableKey: 'k-none', reason: 'NO_SOURCE_REVISION' }, { stableKey: 'k-empty', reason: 'NO_FILE_REFS' }]);
	});

	it('rejects a resolver result that is not a sha256 revision', () => {
		const { proposals, dropped } = buildProposalsFromWorkboardTasksV1([task()], { sourceRevisionFor: () => 'not-a-revision' });
		expect(proposals).toEqual([]);
		expect(dropped[0]!.reason).toBe('NO_SOURCE_REVISION');
	});

	it('keeps the board order, caps at the proposal limit, and drops duplicates and invalid tasks', () => {
		const many = Array.from({ length: 6 }, (_, i) => task({ stableKey: `k${i}` }));
		const { proposals, dropped } = buildProposalsFromWorkboardTasksV1([...many, task({ stableKey: 'k0' }), task({ stableKey: '' })], ctx);
		expect(proposals.map((p) => p.rank)).toEqual([1, 2, 3, 4]);
		expect(proposals.map((p) => p.taskId)).toEqual(['k0', 'k1', 'k2', 'k3']);
		expect(dropped.filter((d) => d.reason === 'OVER_LIMIT')).toHaveLength(2);
		expect(dropped.filter((d) => d.reason === 'TASK_INVALID')).toHaveLength(2);
	});

	it('is deterministic and carries the blocker key as a prerequisite and correlation ids through', () => {
		const t = task({ blockerKey: 'CURRENT_SOURCE_AUTHORITY_PROVEN' });
		const c = { ...ctx, threadId: 'th', turnId: 'tu', runId: 'ru' };
		const a = buildProposalsFromWorkboardTasksV1([t], c).proposals[0]!;
		expect(a).toEqual(buildProposalsFromWorkboardTasksV1([t], c).proposals[0]);
		expect(a.prerequisites).toEqual(['CURRENT_SOURCE_AUTHORITY_PROVEN']);
		expect(toContextualProposalRowV1(a)).toMatchObject({ thread_id: 'th', turn_id: 'tu', run_id: 'ru' });
	});
});

describe('withTaskDocumentFallbackV1', () => {
	const rev = 'sha256:' + 'd'.repeat(64);
	const base: WorkboardReadyTaskV1 = { stableKey: 'k1', changeId: 'chg-1', title: 'T', fileRefs: [] };

	it('grounds a ref-less task on its own tasks.md and says so in the rationale', () => {
		const tasks = withTaskDocumentFallbackV1([base]);
		expect(tasks[0]).toMatchObject({ fileRefs: ['openspec/changes/chg-1/tasks.md'], groundedOn: 'TASK_DOCUMENT' });
		const { proposals } = buildProposalsFromWorkboardTasksV1(tasks, { sourceRevisionFor: () => rev });
		expect(proposals[0]!.rationale).toContain('Grounded on the change task document only');
		expect(proposals[0]!.evidenceRefs).toContain('openspec/changes/chg-1/tasks.md');
	});

	it('leaves tasks that already have file refs alone and marks them FILE_REFS', () => {
		const tasks = withTaskDocumentFallbackV1([{ ...base, fileRefs: ['src/a.ts'] }]);
		expect(tasks[0]).toMatchObject({ fileRefs: ['src/a.ts'], groundedOn: 'FILE_REFS' });
	});

	it('gives no fallback to a change id that is not a plain folder name, and still drops it', () => {
		for (const changeId of ['../x', 'a/b', '', 'a b']) {
			const tasks = withTaskDocumentFallbackV1([{ ...base, changeId }]);
			expect(tasks[0]!.fileRefs).toEqual([]);
		}
		const { proposals, dropped } = buildProposalsFromWorkboardTasksV1(withTaskDocumentFallbackV1([{ ...base, changeId: '../x' }]), { sourceRevisionFor: () => rev });
		expect(proposals).toEqual([]);
		expect(dropped[0]!.reason).toBe('NO_FILE_REFS');
	});

	it('still drops the task when the task document has no provable revision', () => {
		const { proposals, dropped } = buildProposalsFromWorkboardTasksV1(withTaskDocumentFallbackV1([base]), { sourceRevisionFor: () => null });
		expect(proposals).toEqual([]);
		expect(dropped[0]!.reason).toBe('NO_SOURCE_REVISION');
	});
});
