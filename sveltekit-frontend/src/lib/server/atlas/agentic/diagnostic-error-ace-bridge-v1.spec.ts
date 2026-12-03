import { describe, expect, it } from 'vitest';
import { buildDiagnosticAcePacketV1 } from './diagnostic-error-ace-bridge-v1.js';

describe('AGENT-09 diagnostic-error-ace-bridge-v1', () => {
	const workspaceRevision = 'sha256:4c0a2ce6d7eb4b234618e0a05f1a8c80d5ce6071406e5c068b65ed5aa12ebce0';
	const projectionRevision = 'sha256:732fda532e0a612b92490c1b72b7d36672a01ed3a3a68daac2e2c8bd3b0ec35a';

	it('builds a sealed PROPOSAL_ONLY ACE diagnostic packet linking canonicalErrorJoinKeyV1 to EG2 evidence', () => {
		const res = buildDiagnosticAcePacketV1({
			errorCode: 'EG2_QUERY_ENCODER_UNAVAILABLE',
			message: 'EG2 encoder on :18094 is offline',
			file: 'sveltekit-frontend/src/mcp/new_tools.ts',
			occurrences: 4,
			workspaceRevision,
			representationId: 'eg2_768',
			projectionRevision,
			taskId: 'AGENT-09',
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
		if (res.ok) {
			expect(res.packet.canonicalErrorKey).toMatch(/^errkey:[a-f0-9]{32}$/);
			expect(res.packet.authority).toBe('PROPOSAL_ONLY');
			expect(res.packet.canonicalAuthority).toBe(false);
			expect(res.packet.writesPerformed).toBe(false);
			expect(res.packet.proposedActions).toHaveLength(1);
			expect(res.packet.packetSha256).toMatch(/^sha256:[a-f0-9]{64}$/);
		}
	});

	it('fails closed when workspaceRevision is invalid or evidence is empty', () => {
		expect(
			buildDiagnosticAcePacketV1({
				errorCode: 'ERR',
				message: 'fail',
				occurrences: 1,
				workspaceRevision: 'bad',
				representationId: 'eg2_768',
				projectionRevision,
				evidenceHits: [{ chunkId: '1', sourceRef: 'a.ts', score: 0.5, snippet: 'x' }],
			})
		).toEqual({ ok: false, error: 'DIAGNOSTIC_ACE_WORKSPACE_REVISION_INVALID' });

		expect(
			buildDiagnosticAcePacketV1({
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
});
