import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	deriveBatchCompletionLifecycleStateV1,
	verifyCanonicalChunkByteRangesV1,
	verifyIndependentExecutionOutcomeV1,
	type IndependentExecutionVerificationInputV1
} from './agentic-workboard-runner-v1.js';
import {
	buildCheckReceiptV1,
	checkCommandIdentityV1,
	editsDigestV1,
	fileDigestV1,
	observedFromReplayV1,
	PATCH_CHECK_SCHEMA,
	verifyCheckReceiptV1,
	type ReplayResultV1
} from '../execution/patch-check-receipt-v1.js';
import { buildPatchOutcomesV1, type PatchOutcomeV1 } from '../execution/patch-tournament-outcome-receipt-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { LiveSourceFetchPortV1 } from '../execution/live-source-fetch-port-v1.js';

const WS = 'sha256:' + 'a'.repeat(64);
const SRC = 'sha256:' + 'b'.repeat(64);
const PATCH = 'sha256:' + 'c'.repeat(64);
const ACE = 'd'.repeat(64);

function outcome(overrides: Partial<PatchOutcomeV1> = {}): PatchOutcomeV1 {
	return {
		schema: 'atlas.patch-tournament.outcome.v1',
		executionId: 'patchtour:' + 'e'.repeat(64),
		tournamentId: 't1',
		candidateId: 'cand-1',
		runId: 'run-1',
		workspaceId: 'ws-1',
		workspaceRevision: WS,
		candidateSourceRevision: SRC,
		baseBranch: 'main',
		patchDigest: PATCH,
		compileErrorDigest: 'f'.repeat(64),
		acePacketChecksum: ACE,
		touchedFiles: ['src/a.ts'],
		checks: [
			{ kind: 'static', name: 'tsc', commandIdentity: '1'.repeat(64), passed: true, evidenceRef: 'receipt-tsc', evidenceVerified: true },
			{ kind: 'focused_test', name: 'vitest', commandIdentity: '2'.repeat(64), passed: true, evidenceRef: 'receipt-vitest', evidenceVerified: true }
		],
		riskSignals: [],
		rank: 1,
		score: 1,
		reviewStatus: 'review_first',
		outcome: 'ALL_CHECKS_PASSED_VERIFIED',
		independentlyReverified: false,
		canonicalAuthority: false,
		appliedToWorkspace: false,
		rewardAssigned: false,
		noTraining: true,
		...overrides
	} as PatchOutcomeV1;
}

function input(
	o: PatchOutcomeV1,
	verifiedRefs: string[],
	expectedOverrides: Partial<IndependentExecutionVerificationInputV1['expected']> = {}
): IndependentExecutionVerificationInputV1 {
	return {
		outcome: o,
		verifierReadback: async (refs) => new Set(refs.filter((r) => verifiedRefs.includes(r))),
		expected: {
			workspaceRevision: WS,
			candidateSourceRevision: SRC,
			patchDigest: PATCH,
			acePacketChecksum: ACE,
			...expectedOverrides
		}
	};
}

describe('verifyIndependentExecutionOutcomeV1 (verifier-table readback, not caller flags)', () => {
	it('verifies when every check is present in the verifier readback and all bindings match', async () => {
		const result = await verifyIndependentExecutionOutcomeV1(input(outcome(), ['receipt-tsc', 'receipt-vitest']));
		expect(result).toEqual({ status: 'EXECUTION_VERIFIED', reasons: [] });
	});

	it('refuses a forged outcome whose own evidenceVerified flags say true but the verifier table has no result', async () => {
		const result = await verifyIndependentExecutionOutcomeV1(input(outcome(), []));
		expect(result.status).toBe('EXECUTION_UNVERIFIED');
		expect(result.reasons).toContain('VERIFIER_RESULT_NOT_FOUND:tsc');
		expect(result.reasons).toContain('VERIFIER_RESULT_NOT_FOUND:vitest');
	});

	it('refuses when only some checks have a verifier result', async () => {
		const result = await verifyIndependentExecutionOutcomeV1(input(outcome(), ['receipt-tsc']));
		expect(result.status).toBe('EXECUTION_UNVERIFIED');
		expect(result.reasons).toEqual(['VERIFIER_RESULT_NOT_FOUND:vitest']);
	});

	it('refuses stale workspace, source revision, patch digest and ACE packet bindings', async () => {
		const result = await verifyIndependentExecutionOutcomeV1(
			input(outcome(), ['receipt-tsc', 'receipt-vitest'], {
				workspaceRevision: 'sha256:' + '0'.repeat(64),
				candidateSourceRevision: 'sha256:' + '1'.repeat(64),
				patchDigest: 'sha256:' + '2'.repeat(64),
				acePacketChecksum: '3'.repeat(64)
			})
		);
		expect(result.status).toBe('EXECUTION_UNVERIFIED');
		expect(result.reasons).toEqual(
			expect.arrayContaining([
				'WORKSPACE_REVISION_MISMATCH',
				'SOURCE_REVISION_MISMATCH',
				'PATCH_DIGEST_MISMATCH',
				'ACE_PACKET_CHECKSUM_MISMATCH'
			])
		);
	});

	it('refuses failed checks and checks without command identity or evidence ref', async () => {
		const o = outcome({
			checks: [
				{ kind: 'static', name: 'tsc', commandIdentity: null, passed: true, evidenceRef: null, evidenceVerified: false },
				{ kind: 'focused_test', name: 'vitest', commandIdentity: '2'.repeat(64), passed: false, evidenceRef: 'receipt-vitest', evidenceVerified: true }
			]
		});
		const result = await verifyIndependentExecutionOutcomeV1(input(o, ['receipt-vitest']));
		expect(result.status).toBe('EXECUTION_UNVERIFIED');
		expect(result.reasons).toEqual(
			expect.arrayContaining(['COMMAND_IDENTITY_MISSING:tsc', 'EVIDENCE_REF_MISSING:tsc', 'CHECK_FAILED:vitest'])
		);
	});

	it('reports unverified when no verification input is supplied', async () => {
		expect(await verifyIndependentExecutionOutcomeV1(undefined)).toEqual({
			status: 'EXECUTION_UNVERIFIED',
			reasons: ['NO_INDEPENDENT_VERIFICATION_SUPPLIED']
		});
	});
});

describe('verifyCanonicalChunkByteRangesV1 (registered byte-range & digest binding)', () => {
	it('accepts exact registered byte ranges and digest, including legitimate all-zero bytes', () => {
		const bytes = new Uint8Array(16);
		const digest = createHash('sha256').update(bytes).digest('hex');
		const result = verifyCanonicalChunkByteRangesV1(
			{
				'pkt:0': {
					spanStartByte: 100,
					spanEndByte: 116,
					expectedSpanSha256: digest,
					resolvedBytes: bytes
				}
			},
			{
				'pkt:0': {
					canonicalChunkId: 'chunk:0',
					spanStartByte: 100,
					spanEndByte: 116,
					expectedSpanSha256: `sha256:${digest}`
				}
			}
		);
		expect(result).toEqual({ valid: true, mismatches: [] });
	});

	it('refuses shifted byte range, wrong length, tampered digest, or missing span', () => {
		const bytes = new TextEncoder().encode('export const x = 1;');
		const digest = createHash('sha256').update(bytes).digest('hex');
		const tampered = new TextEncoder().encode('export const x = 2;');

		const shifted = verifyCanonicalChunkByteRangesV1(
			{
				'pkt:0': {
					spanStartByte: 10,
					spanEndByte: 10 + bytes.byteLength,
					expectedSpanSha256: digest,
					resolvedBytes: bytes
				}
			},
			{
				'pkt:0': {
					canonicalChunkId: 'chunk:0',
					spanStartByte: 0,
					spanEndByte: bytes.byteLength,
					expectedSpanSha256: digest
				}
			}
		);
		expect(shifted.valid).toBe(false);
		expect(shifted.mismatches).toContain('BYTE_RANGE_MISMATCH:pkt:0');

		const badDigest = verifyCanonicalChunkByteRangesV1(
			{
				'pkt:0': {
					spanStartByte: 0,
					spanEndByte: bytes.byteLength,
					expectedSpanSha256: digest,
					resolvedBytes: tampered
				}
			},
			{
				'pkt:0': {
					canonicalChunkId: 'chunk:0',
					spanStartByte: 0,
					spanEndByte: bytes.byteLength,
					expectedSpanSha256: digest
				}
			}
		);
		expect(badDigest.valid).toBe(false);
		expect(badDigest.mismatches).toContain('SPAN_DIGEST_MISMATCH:pkt:0');

		const missing = verifyCanonicalChunkByteRangesV1(
			{},
			{
				'pkt:missing': {
					canonicalChunkId: 'chunk:missing',
					spanStartByte: 0,
					spanEndByte: 4,
					expectedSpanSha256: digest
				}
			}
		);
		expect(missing.valid).toBe(false);
		expect(missing.mismatches).toEqual(['MISSING_SPAN:pkt:missing']);
	});
});

describe('deriveBatchCompletionLifecycleStateV1 (granular completion states)', () => {
	it('maps blocked, dispatch-ready, and execution-verified states without emitting COMPLETION_ACCEPTED', () => {
		expect(
			deriveBatchCompletionLifecycleStateV1({
				status: 'BLOCKED_COMPLETION_RULES',
				authenticated: false,
				recommendations: ['BLOCKED_TASK_NOT_CURRENT: ...'],
				executionVerified: false,
				dispatchReady: false
			})
		).toBe('BLOCKED_AUTHORIZATION');

		expect(
			deriveBatchCompletionLifecycleStateV1({
				status: 'BLOCKED_COMPLETION_RULES',
				authenticated: true,
				recommendations: ['SOURCE_READBACK_UNAVAILABLE: ...'],
				executionVerified: false,
				dispatchReady: false
			})
		).toBe('BLOCKED_SOURCE_READBACK');

		expect(
			deriveBatchCompletionLifecycleStateV1({
				status: 'BLOCKED_COMPLETION_RULES',
				authenticated: true,
				recommendations: ['SOM_ASSIGNMENT_PROVENANCE_MISMATCH: ...'],
				executionVerified: false,
				dispatchReady: false
			})
		).toBe('BLOCKED_LINEAGE');

		expect(
			deriveBatchCompletionLifecycleStateV1({
				status: 'BLOCKED_COMPLETION_RULES',
				authenticated: true,
				recommendations: ['MISSING_PAYLOAD_BUFFER: ...'],
				executionVerified: false,
				dispatchReady: false
			})
		).toBe('BLOCKED_NUMERICAL_ARTIFACT');

		expect(
			deriveBatchCompletionLifecycleStateV1({
				status: 'PROPOSAL_READY',
				authenticated: true,
				recommendations: [],
				executionVerified: false,
				dispatchReady: true
			})
		).toBe('DISPATCH_READY');

		expect(
			deriveBatchCompletionLifecycleStateV1({
				status: 'PROPOSAL_READY',
				authenticated: true,
				recommendations: [],
				executionVerified: true,
				dispatchReady: true
			})
		).toBe('EXECUTION_VERIFIED');
	});
});

describe('End-to-end CPU-only repair verification chain (LiveSourceFetchPort -> verifyCheckReceiptV1 -> buildPatchOutcomesV1 -> verifyIndependentExecutionOutcomeV1)', () => {
	it('verifies a real replay chain from bounded disk readback to EXECUTION_VERIFIED and rejects fabricated replays', async () => {
		const tempRoot = mkdtempSync(join(tmpdir(), 'atlas-e2e-replay-'));
		try {
			const relPath = 'sample-fix.ts';
			const baseText = 'export const answer: number = "42";\n';
			const fixedText = 'export const answer: number = 42;\n';
			writeFileSync(join(tempRoot, relPath), baseText, 'utf8');

			// 1. Bounded, single-root source readback + canonical byte-range verification
			const fetchPort = new LiveSourceFetchPortV1({
				baseDirectories: [tempRoot],
				spanResolver: () => ({ sourceRef: relPath, unit: 'bytes', start: 0, end: Buffer.byteLength(baseText, 'utf8') })
			});
			const baseBytes = fetchPort.readBytes(relPath);
			expect(baseBytes).not.toBeNull();
			const baseSha = fileDigestV1(baseText);
			const rangeCheck = verifyCanonicalChunkByteRangesV1(
				{
					'pkt:sample': {
						spanStartByte: 0,
						spanEndByte: baseBytes!.byteLength,
						expectedSpanSha256: baseSha,
						resolvedBytes: baseBytes!
					}
				},
				{
					'pkt:sample': {
						canonicalChunkId: 'chunk:sample',
						spanStartByte: 0,
						spanEndByte: baseBytes!.byteLength,
						expectedSpanSha256: `sha256:${baseSha}`
					}
				}
			);
			expect(rangeCheck.valid).toBe(true);

			// 2. Real check receipt + independent replay verification (verifyCheckReceiptV1)
			const edits = [{ find: '"42"', replace: '42' }];
			const finalDigest = fileDigestV1(fixedText);
			const replayOk: ReplayResultV1 = {
				applyOk: true,
				applyReason: null,
				finalFileDigest: finalDigest,
				tscErrors: [],
				changedFiles: [relPath],
				changedLines: 1
			};
			const preimage = {
				schema: PATCH_CHECK_SCHEMA,
				kind: 'tsc' as const,
				candidateId: 'cand-1',
				runId: 'run-replay-1',
				targetPath: relPath,
				baseFileDigest: baseSha,
				editsDigest: editsDigestV1(edits),
				finalFileDigest: finalDigest,
				commandIdentity: checkCommandIdentityV1('npx tsc --noEmit'),
				observed: observedFromReplayV1('tsc', replayOk, relPath)
			};
			const built = buildCheckReceiptV1({ preimage });
			const verified = await verifyCheckReceiptV1({
				row: built.row,
				preimage: built.preimage,
				baseText,
				edits,
				replay: () => replayOk,
				workspaceRevision: WS
			});
			expect(verified.result.verification_status).toBe('VERIFIED_PASS');
			expect(verified.result.evidence_resolved).toBe(true);
			expect(verified.result.computed_digest).toBe(`sha256:${built.row.report_checksum}`);

			// 3. Build PatchOutcomeV1 and verify through verifyIndependentExecutionOutcomeV1
			const acePacket = { schema: 'atlas.ace-packet.v1', taskKey: 'task:sample', sourceRef: relPath };
			const outcomes = buildPatchOutcomesV1({
				plan: {
					tournamentId: 'tour-1',
					workspaceId: 'ws-1',
					workspaceRevision: WS,
					baseBranch: 'main',
					compileError: 'TS2322: Type string is not assignable to type number',
					acePacket,
					rankedCandidates: [
						{
							candidateId: 'cand-1',
							runId: 'run-replay-1',
							sourceRevision: `sha256:${baseSha}`,
							patchDigest: `sha256:${editsDigestV1(edits)}`,
							touchedFiles: [relPath],
							staticChecks: [
								{
									name: 'tsc',
									command: 'npx tsc --noEmit',
									passed: true,
									evidenceRef: built.row.execution_receipt_id
								}
							],
							focusedTests: [],
							riskSignals: [],
							rank: 1,
							score: 1,
							reviewStatus: 'review_first'
						}
					]
				} as never,
				verifiedEvidenceRefs: new Set([built.row.execution_receipt_id])
			});

			const verifierTableRefs = new Set(
				verified.result.verification_status === 'VERIFIED_PASS' && verified.result.evidence_resolved
					? [verified.result.execution_receipt_id]
					: []
			);
			const execResult = await verifyIndependentExecutionOutcomeV1({
				outcome: outcomes[0]!,
				verifierReadback: async (refs) => new Set(refs.filter((r) => verifierTableRefs.has(r))),
				expected: {
					workspaceRevision: WS,
					candidateSourceRevision: `sha256:${baseSha}`,
					patchDigest: `sha256:${editsDigestV1(edits)}`,
					acePacketChecksum: canonicalSha256V1(acePacket)
				}
			});
			expect(execResult).toEqual({ status: 'EXECUTION_VERIFIED', reasons: [] });
			expect(
				deriveBatchCompletionLifecycleStateV1({
					status: 'PROPOSAL_READY',
					authenticated: true,
					recommendations: [],
					executionVerified: execResult.status === 'EXECUTION_VERIFIED',
					dispatchReady: true
				})
			).toBe('EXECUTION_VERIFIED');

			// 4. Negative check: a replay that contradicts the receipt is classified FABRICATED and fails verification
			const fabricated = await verifyCheckReceiptV1({
				row: built.row,
				preimage: built.preimage,
				baseText,
				edits,
				replay: () => ({ ...replayOk, tscErrors: ['error TS2322: still broken'] }),
				workspaceRevision: WS
			});
			expect(fabricated.result.verification_status).toBe('FABRICATED');
			const rejected = await verifyIndependentExecutionOutcomeV1({
				outcome: outcomes[0]!,
				verifierReadback: async () => new Set(),
				expected: {
					workspaceRevision: WS,
					candidateSourceRevision: `sha256:${baseSha}`,
					patchDigest: `sha256:${editsDigestV1(edits)}`,
					acePacketChecksum: canonicalSha256V1(acePacket)
				}
			});
			expect(rejected.status).toBe('EXECUTION_UNVERIFIED');
			expect(rejected.reasons).toContain('VERIFIER_RESULT_NOT_FOUND:tsc');
		} finally {
			rmSync(tempRoot, { recursive: true, force: true });
		}
	});
});
