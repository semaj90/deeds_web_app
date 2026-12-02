import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	verifyCanonicalChunkByteRangesV1,
	verifyIndependentExecutionOutcomeV1,
	type IndependentExecutionVerificationInputV1
} from './agentic-workboard-runner-v1.js';
import type { PatchOutcomeV1 } from '../execution/patch-tournament-outcome-receipt-v1.js';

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
