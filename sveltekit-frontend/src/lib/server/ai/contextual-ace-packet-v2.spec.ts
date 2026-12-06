import { describe, expect, it } from 'vitest';
import { buildContextualAcePacketV2, ContextualAcePacketV2Schema } from './contextual-ace-packet-v2.js';

const WORKSPACE = `sha256:${'b'.repeat(64)}`;
const SOURCE = `sha256:${'a'.repeat(64)}`;
const proposal = {
	proposalId: 'proposal:1', taskId: 'task-1', candidateId: 'candidate-1', actionId: 'AST_EXPAND',
	title: 'Inspect source', rationale: 'Grounded candidate', rank: 1, relativeScoreShare: 1, confidence: null,
	workspaceRevision: WORKSPACE, sourceRevision: SOURCE, evidenceRefs: ['src/example.ts'], requiredTools: ['ast-grep'],
	prerequisites: [], status: 'PROPOSAL_ONLY' as const, executionAllowed: false as const,
};

describe('ContextualAcePacketV2', () => {
	it('builds deterministic JSON-safe variables and keeps OAKLib terms advisory', () => {
		const input = {
			taskId: 'task-1', workspaceRevision: WORKSPACE, fsmState: 'RETRIEVAL_COMPLETE' as const,
			variables: [
				{ key: 'query.intent', value: 'implementation', valueType: 'string' as const, available: true, mask: 1 as const,
					origin: 'USER_QUERY' as const, sourceRef: null, sourceRevision: null },
				{ key: 'retrieval.eg2', value: null, valueType: 'null' as const, available: false, mask: 0 as const,
					origin: 'RETRIEVAL' as const, sourceRef: null, sourceRevision: null },
			],
			ontology: {
				status: 'AVAILABLE' as const, ontologyRevision: SOURCE, producerRevision: 'oaklib-0.7.4',
				candidates: [{ externalId: 'ATLAS:retrieval', label: 'Retrieval', namespace: 'ATLAS', evidenceRefs: ['docs/retrieval.md'], canonicalAuthority: false as const }],
			},
			proposals: [proposal],
		};
		const first = buildContextualAcePacketV2(input);
		const second = buildContextualAcePacketV2({ ...input, variables: [...input.variables].reverse() });
		expect(first).toEqual(second);
		expect(first.variables.map((row) => row.key)).toEqual(['query.intent', 'retrieval.eg2']);
		expect(first.ontology.candidates[0].canonicalAuthority).toBe(false);
		expect(first.proposals).toHaveLength(1);
		expect(first).toMatchObject({ status: 'PROPOSAL_ONLY', canonicalAuthority: false, synthesisAllowed: false, writesPerformed: false });
	});

	it('fails closed for unknown FSM state and mismatched task or workspace bindings', () => {
		const out = buildContextualAcePacketV2({
			taskId: 'task-1', workspaceRevision: WORKSPACE, fsmState: 'NOT_A_STATE' as never,
			proposals: [proposal],
		});
		expect(out.fsmState).toBeNull();
		expect(out.allowedActions).toEqual([]);
		expect(out.proposals).toEqual([]);
		const mismatched = buildContextualAcePacketV2({ taskId: 'other-task', workspaceRevision: WORKSPACE, fsmState: 'RETRIEVAL_COMPLETE', proposals: [proposal] });
		expect(mismatched.proposals).toEqual([]);
	});

	it('rejects inconsistent null masks, hidden-state keys, vectors, and incomplete EG2 qualification', () => {
		const base = buildContextualAcePacketV2({ fsmState: null });
		expect(() => ContextualAcePacketV2Schema.parse({
			...base,
			variables: [{ key: 'feature', value: 0, valueType: 'number', available: false, mask: 0, origin: 'RETRIEVAL', sourceRef: null, sourceRevision: null }],
		})).toThrow();
		expect(() => ContextualAcePacketV2Schema.parse({
			...base,
			variables: [{ key: 'hiddenThoughts', value: 'private', valueType: 'string', available: true, mask: 1, origin: 'USER_QUERY', sourceRef: null, sourceRevision: null }],
		})).toThrow();
		expect(() => ContextualAcePacketV2Schema.parse({ ...base, eg2Query: { ...base.eg2Query, vector: [0.1] } })).toThrow();
		expect(() => ContextualAcePacketV2Schema.parse({
			...base,
			eg2Query: { ...base.eg2Query, status: 'QUALIFIED', worker: 'tensorrt-rtx-18094', representationId: 'semantic_768_eg2_trt_rtx_v1' },
		})).toThrow();
	});
});
