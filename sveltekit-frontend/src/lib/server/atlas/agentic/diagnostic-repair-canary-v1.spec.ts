import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	compileDiagnosticRepairPromptBundleV1,
	sanitizeDiagnosticSynthesisTextV1,
} from './diagnostic-repair-canary-v1.js';

describe('ARD-01/ARD-02 diagnostic-repair-canary-v1', () => {
	const workspaceRevision =
		'sha256:4c0a2ce6d7eb4b234618e0a05f1a8c80d5ce6071406e5c068b65ed5aa12ebce0';
	const projectionRevision =
		'sha256:732fda532e0a612b92490c1b72b7d36672a01ed3a3a68daac2e2c8bd3b0ec35a';

	it('compiles a sealed PROPOSAL_ONLY DiagnosticAcePacketV1 into a checksum-bound PromptPlanV1', () => {
		const res = compileDiagnosticRepairPromptBundleV1({
			requestId: 'ard01-unit-001',
			errorCode: 'EG2_QUERY_ENCODER_UNAVAILABLE',
			message: 'EG2 encoder on :18094 is offline',
			file: 'sveltekit-frontend/src/mcp/new_tools.ts',
			occurrences: 4,
			workspaceRevision,
			representationId: 'eg2_768',
			projectionRevision,
			taskId: 'ARD-01',
			evidenceHits: [
				{
					chunkId: '00029a41-ab20-4445-a438-732208d21439',
					sourceRef: 'sveltekit-frontend/src/mcp/new_tools.ts',
					score: 0.715429,
					snippet: 'encodeEg2QueryVectorV1',
				},
			],
		});

		expect(res.ok).toBe(true);
		if (!res.ok) return;

		const { bundle } = res;
		expect(bundle.authority).toBe('PROPOSAL_ONLY');
		expect(bundle.canonicalAuthority).toBe(false);
		expect(bundle.writesPerformed).toBe(false);
		expect(bundle.promptPlan.contextManifestChecksum).toBe(
			bundle.packet.packetSha256.slice(7)
		);
		expect(bundle.promptPlan.segments).toHaveLength(3);
		expect(bundle.promptSegmentContent).toHaveLength(3);
		for (let i = 0; i < 3; i += 1) {
			const digest = createHash('sha256')
				.update(bundle.promptSegmentContent[i].content, 'utf8')
				.digest('hex');
			expect(bundle.promptPlan.segments[i].contentChecksum).toBe(digest);
		}
		expect(bundle.promptPlan.segments[1].packetKey).toBe(
			`ace:packet:${bundle.packet.canonicalErrorKey}`
		);
	});

	it('fails closed when evidence is missing or workspace revision is invalid', () => {
		expect(
			compileDiagnosticRepairPromptBundleV1({
				requestId: 'ard01-fail-1',
				errorCode: 'ERR',
				message: 'fail',
				occurrences: 1,
				workspaceRevision: 'not-a-sha256',
				representationId: 'eg2_768',
				projectionRevision,
				evidenceHits: [{ chunkId: '1', sourceRef: 'a.ts', score: 0.5, snippet: 'x' }],
			})
		).toEqual({ ok: false, error: 'DIAGNOSTIC_ACE_WORKSPACE_REVISION_INVALID' });

		expect(
			compileDiagnosticRepairPromptBundleV1({
				requestId: 'ard01-fail-2',
				errorCode: 'ERR',
				message: 'fail',
				occurrences: 1,
				workspaceRevision,
				representationId: 'eg2_768',
				projectionRevision,
				evidenceHits: [],
			})
		).toEqual({ ok: false, error: 'DIAGNOSTIC_ACE_EVIDENCE_REQUIRED' });
	});

	it('strips forbidden reasoning/tensor fields and enforces requiresHumanApproval=true', () => {
		const res = sanitizeDiagnosticSynthesisTextV1(
			JSON.stringify({
				summary: 'Check :18094 health',
				targetPath: 'sveltekit-frontend/src/mcp/new_tools.ts',
				safeNextCommand: 'curl.exe -fsS http://127.0.0.1:18094/health',
				requiresHumanApproval: false,
				hiddenThoughts: 'secret',
				chainOfThought: 'steps',
				kv_cache: 'blob',
				tensor: [1, 2, 3],
			})
		);
		expect(res.ok).toBe(true);
		expect(res.strippedFields).toEqual([
			'hiddenThoughts',
			'chainOfThought',
			'kv_cache',
			'tensor',
		]);
		expect(res.parsed?.requiresHumanApproval).toBe(true);
		expect(res.sanitized).not.toContain('hiddenThoughts');
		expect(res.sanitized).not.toContain('kv_cache');
	});
});
