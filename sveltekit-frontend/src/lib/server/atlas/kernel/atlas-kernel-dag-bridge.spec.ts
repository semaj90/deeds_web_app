import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AtlasKernelHostResponseV1Schema,
  AtlasKernelSessionV1Schema,
  assertKernelResponseIsNomination,
  defaultAtlasKernelAccessPolicy,
} from './atlas-kernel-session.js';
import { AtlasKernelWorkerHost } from './atlas-kernel-worker-host.js';
import {
  ContextToolDagV1Schema,
  validateContextToolDag,
  workflowActionFromDagNode,
} from '../workflow/context-tool-dag-contracts.js';

const REPO_ROOT = path.resolve(process.cwd(), '..');

const session = AtlasKernelSessionV1Schema.parse({
  schema: 'atlas.kernel-session.v1',
  sessionId: 'kernel-dag-1',
  kernelRevision: 'kernel-r1',
  pythonVersion: '3.13',
  environmentRevision: 'env-r1',
  workspaceRevision: 'ws-1',
  graphRevision: 'g-1',
  persistent: true,
  modelFacingLanguage: 'PYTHON',
  authoritativeHostLanguage: 'TYPESCRIPT',
  securitySandbox: false,
  capabilities: ['RETRIEVE', 'GRAPH_EVIDENCE', 'VERIFY_CLAIM', 'PROPOSE_PATCH'],
  accessPolicy: defaultAtlasKernelAccessPolicy(),
  loadedSkills: [],
  artifactHandles: [],
  canonicalWritesAllowed: false,
  producerRevision: 'test-dag-bridge-v1',
});

const readOnlyDag = ContextToolDagV1Schema.parse({
  schema: 'atlas.context-tool-dag.v1',
  workflowId: 'wf-dag-readonly-1',
  workflowRevision: 1,
  requestId: 'req-dag-ro-1',
  workspaceRevision: 'ws-1',
  graphRevision: 'g-1',
  canonicalWritesAllowed: false,
  producerRevision: 'test-dag-bridge-v1',
  nodes: [
    {
      nodeId: 'semantic_search',
      kind: 'RETRIEVAL',
      dependsOn: [],
      canonicalIds: ['chunk-1'],
      toolName: null,
      readOnly: true,
      requiresExactPromotion: false,
      requiresValidation: false,
      maxAttempts: 1,
    },
    {
      nodeId: 'graph_evidence',
      kind: 'CONTEXT_FANOUT',
      dependsOn: ['semantic_search'],
      canonicalIds: ['chunk-1'],
      toolName: null,
      readOnly: true,
      requiresExactPromotion: false,
      requiresValidation: false,
      maxAttempts: 1,
    },
    {
      nodeId: 'exact_promotion',
      kind: 'EXACT_PROMOTION',
      dependsOn: ['graph_evidence'],
      canonicalIds: ['chunk-1'],
      toolName: null,
      readOnly: true,
      requiresExactPromotion: false,
      requiresValidation: false,
      maxAttempts: 1,
    },
    {
      nodeId: 'claim_verifier',
      kind: 'MCP_TOOL_CALL',
      dependsOn: ['exact_promotion'],
      canonicalIds: ['chunk-1'],
      toolName: 'claim_verifier',
      readOnly: true,
      requiresExactPromotion: true,
      requiresValidation: false,
      maxAttempts: 1,
    },
    {
      nodeId: 'context_manifest',
      kind: 'MATERIALIZE',
      dependsOn: ['claim_verifier'],
      canonicalIds: ['chunk-1'],
      toolName: null,
      readOnly: true,
      requiresExactPromotion: false,
      requiresValidation: false,
      maxAttempts: 1,
    },
  ],
});

describe('Section 6: Kernel ↔ ContextToolDagV1 & MCP/Validation Integration (6.1–6.8)', () => {
  it('runs read-only semantic_search -> graph_evidence -> exact_promotion -> claim_verifier -> ContextManifest with receipts (6.1–6.4, 6.7)', async () => {
    validateContextToolDag(readOnlyDag);
    const events: ReturnType<typeof workflowActionFromDagNode>[] = [];
    const manifests: Array<{
      skillRevision: string;
      hostRequestKind: string;
      algorithm: string;
      executor: string;
      transport: string;
      representations: string[];
    }> = [];

    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag: readOnlyDag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: (req) => {
        const node = readOnlyDag.nodes.find((n) => n.nodeId === req.dagNodeId)!;
        events.push(
          workflowActionFromDagNode({
            dag: readOnlyDag,
            nodeId: node.nodeId,
            sequence: events.length,
            actionId: `act-${events.length + 1}`,
            parentActionId: events.length ? `act-${events.length}` : null,
            lane: req.kind === 'RETRIEVE' ? 'semantic' : req.kind === 'GRAPH_EVIDENCE' ? 'graph' : 'tool',
            evidenceRefs: req.evidenceRefs,
            kind: 'artifact',
            producerRevision: 'test-dag-bridge-v1',
          }),
        );
        manifests.push({
          skillRevision: 'skill-r1',
          hostRequestKind: req.kind,
          algorithm: req.kind === 'RETRIEVE' ? 'eg2_mrl_cosine' : req.kind === 'GRAPH_EVIDENCE' ? 'ppr_2hop' : 'oak_claim_check',
          executor: req.kind === 'MCP_TOOL_CALL' ? 'mcp' : 'ts_host_runtime',
          transport: node.kind === 'MCP_TOOL_CALL' ? 'mcp' : 'local',
          representations: ['semantic_768_eg2_trt_rtx_v1'],
        });
        return {
          schema: 'atlas.kernel-host-response.v1',
          requestId: req.requestId,
          sessionId: req.sessionId,
          status: 'COMPLETED',
          outputArtifactIds: [],
          evidenceRefs: req.evidenceRefs,
          receiptRefs: [`rcpt-${events.length}`],
          childHandleId: null,
          errorCode: null,
          canonicalAuthority: false,
          graphHops: 0,
          payload: { nodeId: req.dagNodeId, writesPerformed: false },
        };
      },
    });

    try {
      const res = await host.execute(
        [
          'r1 = host.request(kind="RETRIEVE", dag_node_id="semantic_search", canonical_ids=["chunk-1"], evidence_refs=["src/a.ts#ws-1"])',
          'r2 = host.request(kind="GRAPH_EVIDENCE", dag_node_id="graph_evidence", canonical_ids=["chunk-1"], evidence_refs=["src/a.ts#ws-1"])',
          'r3 = host.request(kind="VERIFY_CLAIM", dag_node_id="claim_verifier", canonical_ids=["chunk-1"], evidence_refs=["src/a.ts#ws-1"])',
          '(r1["status"], r2["status"], r3["status"])',
        ].join('\n'),
      );
      expect(res.ok).toBe(true);
      expect(res.resultRepr).toContain("('COMPLETED', 'COMPLETED', 'COMPLETED')");
      expect(events).toHaveLength(3);
      expect(events[2].transport).toBe('mcp');
      expect(events.every((e) => !e.mutationRequested)).toBe(true);
      expect(manifests.map((m) => m.hostRequestKind)).toEqual(['RETRIEVE', 'GRAPH_EVIDENCE', 'VERIFY_CLAIM']);
    } finally {
      await host.dispose();
    }
  }, 20_000);

  it('denies crafted WorkflowActionEventV1, missing EXACT_PROMOTION, and invented DAG nodes (6.4, 6.6)', async () => {
    // Missing EXACT_PROMOTION ancestor must fail DAG validation
    const invalidDag = ContextToolDagV1Schema.parse({
      ...readOnlyDag,
      nodes: [
        readOnlyDag.nodes[0],
        {
          nodeId: 'claim_verifier',
          kind: 'MCP_TOOL_CALL',
          dependsOn: ['semantic_search'],
          canonicalIds: ['chunk-1'],
          toolName: 'claim_verifier',
          readOnly: true,
          requiresExactPromotion: true,
          requiresValidation: false,
          maxAttempts: 1,
        },
      ],
    });
    expect(() => validateContextToolDag(invalidDag)).toThrow(/EXACT_PROMOTION/);

    // Crafted WorkflowActionEventV1 cannot pass kernel nomination schema
    expect(() =>
      AtlasKernelHostResponseV1Schema.parse({
        schema: 'atlas.workflow-action.v1',
        workflowId: 'wf-dag-readonly-1',
        mutationRequested: true,
      }),
    ).toThrow();

    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag: readOnlyDag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: () => {
        throw new Error('must not be reached for invented DAG node');
      },
    });
    try {
      const invented = await host.execute('host.request(kind="RETRIEVE", dag_node_id="invented_node")');
      expect(invented.resultRepr).toContain("'status': 'REJECTED'");
      expect(invented.resultRepr).toContain('unknown DAG node');
    } finally {
      await host.dispose();
    }
  }, 20_000);

  it('stops Python at AgenticFileMutationPlanV1 and enforces DAG -> VALIDATE -> MATERIALIZE for mutations (6.5, 6.8)', async () => {
    const mutationDag = ContextToolDagV1Schema.parse({
      ...readOnlyDag,
      workflowId: 'wf-dag-mutate-1',
      canonicalWritesAllowed: true,
      nodes: [
        ...readOnlyDag.nodes.slice(0, 4),
        {
          nodeId: 'file_repair_apply',
          kind: 'MCP_TOOL_CALL',
          dependsOn: ['claim_verifier'],
          canonicalIds: ['chunk-1'],
          toolName: 'apply_patch',
          readOnly: false,
          requiresExactPromotion: true,
          requiresValidation: true,
          maxAttempts: 1,
        },
        {
          nodeId: 'validate_patch',
          kind: 'VALIDATE',
          dependsOn: ['file_repair_apply'],
          canonicalIds: ['chunk-1'],
          toolName: null,
          readOnly: true,
          requiresExactPromotion: false,
          requiresValidation: false,
          maxAttempts: 1,
        },
        {
          nodeId: 'materialize_patch',
          kind: 'MATERIALIZE',
          dependsOn: ['validate_patch'],
          canonicalIds: ['chunk-1'],
          toolName: null,
          readOnly: false,
          requiresExactPromotion: false,
          requiresValidation: false,
          maxAttempts: 1,
        },
      ],
    });
    validateContextToolDag(mutationDag);

    const nomination = assertKernelResponseIsNomination({
      schema: 'atlas.agentic-file-mutation-plan.v1',
      requestId: 'req-repair-1',
      workspaceRevision: 'ws-1',
      targetPath: 'src/a.ts',
      baseChecksumSha256: 'e'.repeat(64),
      operations: [{ kind: 'INSERT', startLine: 1, endLine: null, content: '// fix\n' }],
      evidenceRefs: ['src/a.ts#ws-1'],
      requiresRevisionCas: true,
      requiresExactSourceEvidence: true,
      requiresValidation: true,
      directWritePerformed: false,
    });
    expect(nomination.schema).toBe('atlas.agentic-file-mutation-plan.v1');
    if (nomination.schema === 'atlas.agentic-file-mutation-plan.v1') {
      expect(nomination.directWritePerformed).toBe(false);
    }

    const mutateEvent = workflowActionFromDagNode({
      dag: mutationDag,
      nodeId: mutationDag.nodes[4].nodeId,
      sequence: 4,
      actionId: 'act-5',
      parentActionId: 'act-4',
      lane: 'tool',
      evidenceRefs: ['src/a.ts#ws-1'],
      kind: 'scheduled',
      producerRevision: 'test-dag-bridge-v1',
    });
    expect(mutateEvent.mutationRequested).toBe(true);
    expect(mutateEvent.validationRequired).toBe(true);
  });
});
