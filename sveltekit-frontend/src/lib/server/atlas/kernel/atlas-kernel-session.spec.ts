import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  AgenticFileMutationPlanV1Schema,
  AtlasKernelArtifactHandleV1Schema,
  AtlasKernelHostBridgeResponseV1Schema,
  AtlasKernelHostRequestKindSchema,
  AtlasKernelHostRequestV1Schema,
  AtlasKernelSessionV1Schema,
  ATLAS_KERNEL_REQUEST_MAX_DEADLINE_MS,
  ATLAS_KERNEL_REQUEST_MAX_OUTPUT_BYTES,
  assertKernelResponseIsNomination,
  defaultAtlasKernelAccessPolicy,
  validateKernelRequestAgainstDag,
} from './atlas-kernel-session.js';
import { ContextToolDagV1Schema } from '../workflow/context-tool-dag-contracts.js';

const session = AtlasKernelSessionV1Schema.parse({
  schema: 'atlas.kernel-session.v1',
  sessionId: 'kernel-1',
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
  loadedSkills: ['semantic-search', 'graph-evidence', 'claim-verifier', 'file-repair'],
  artifactHandles: [],
  canonicalWritesAllowed: false,
  producerRevision: 'test',
});

const dag = ContextToolDagV1Schema.parse({
  schema: 'atlas.context-tool-dag.v1',
  workflowId: 'wf-1',
  workflowRevision: 1,
  requestId: 'req-1',
  workspaceRevision: 'ws-1',
  graphRevision: 'g-1',
  canonicalWritesAllowed: false,
  producerRevision: 'test',
  nodes: [
    {
      nodeId: 'retrieve', kind: 'RETRIEVAL', dependsOn: [], canonicalIds: [], toolName: null,
      readOnly: true, requiresExactPromotion: false, requiresValidation: false, maxAttempts: 1,
    },
    {
      nodeId: 'repair', kind: 'MCP_TOOL_CALL', dependsOn: ['retrieve'], canonicalIds: [], toolName: 'propose_patch',
      readOnly: true, requiresExactPromotion: false, requiresValidation: true, maxAttempts: 1,
    },
  ],
});

function hostRequest(overrides: Partial<ReturnType<typeof AtlasKernelHostRequestV1Schema.parse>> = {}) {
  return AtlasKernelHostRequestV1Schema.parse({
    schema: 'atlas.kernel-host-request.v1',
    requestId: 'kernel-request-boundary',
    sessionId: 'kernel-1',
    workflowId: 'wf-1',
    workflowRevision: 1,
    dagNodeId: 'retrieve',
    kind: 'RETRIEVE',
    workspaceRevision: 'ws-1',
    graphRevision: 'g-1',
    canonicalIds: [],
    evidenceRefs: [],
    payload: {},
    resourceBudget: {
      maxCandidates: 100,
      maxGraphHops: 2,
      maxToolCalls: 8,
      maxOutputBytes: 1_000_000,
      deadlineMs: 5_000,
    },
    canonicalWritesRequested: false,
    producerRevision: 'test',
    ...overrides,
  });
}

describe('AtlasKernelSessionV1', () => {
  it('makes the Python kernel explicitly non-authoritative', () => {
    expect(session.modelFacingLanguage).toBe('PYTHON');
    expect(session.authoritativeHostLanguage).toBe('TYPESCRIPT');
    expect(session.securitySandbox).toBe(false);
    expect(session.canonicalWritesAllowed).toBe(false);
    expect(session.accessPolicy.directRepositoryWrite).toBe(false);
    expect(session.accessPolicy.canonicalDbWrite).toBe(false);
    expect(session.accessPolicy.directMutationAuthorization).toBe(false);
  });

  it('accepts a bounded revision-qualified retrieve request tied to a DAG node', () => {
    const request = validateKernelRequestAgainstDag({
      session,
      dag,
      request: {
        schema: 'atlas.kernel-host-request.v1',
        requestId: 'kernel-request-1',
        sessionId: 'kernel-1',
        workflowId: 'wf-1',
        workflowRevision: 1,
        dagNodeId: 'retrieve',
        kind: 'RETRIEVE',
        workspaceRevision: 'ws-1',
        graphRevision: 'g-1',
        canonicalIds: [],
        evidenceRefs: [],
        payload: { query: 'find candidate owner', k: 256 },
        resourceBudget: {
          maxCandidates: 256, maxGraphHops: 2, maxToolCalls: 0, maxOutputBytes: 1_000_000, deadlineMs: 5_000,
        },
        canonicalWritesRequested: false,
        producerRevision: 'test',
      },
    });
    expect(request.kind).toBe('RETRIEVE');
  });

  it('rejects a request tied to the wrong workspace revision', () => {
    expect(() => validateKernelRequestAgainstDag({
      session,
      dag,
      request: {
        schema: 'atlas.kernel-host-request.v1',
        requestId: 'kernel-request-2', sessionId: 'kernel-1', workflowId: 'wf-1', workflowRevision: 1,
        dagNodeId: 'retrieve', kind: 'RETRIEVE', workspaceRevision: 'ws-2', graphRevision: 'g-1',
        canonicalIds: [], evidenceRefs: [], payload: {},
        resourceBudget: { maxCandidates: 1, maxGraphHops: 0, maxToolCalls: 0, maxOutputBytes: 100, deadlineMs: 100 },
        canonicalWritesRequested: false, producerRevision: 'test',
      },
    })).toThrow(/workspace revision mismatch/);
  });

  it('binds requests to the admitted session, workflow revision, DAG node, graph, and capability', () => {
    const reject = (request: ReturnType<typeof hostRequest>) => validateKernelRequestAgainstDag({ session, dag, request });
    expect(() => reject(hostRequest({ sessionId: 'other-kernel' }))).toThrow(/session mismatch/);
    expect(() => reject(hostRequest({ workflowRevision: 2 }))).toThrow(/workflow identity mismatch/);
    expect(() => reject(hostRequest({ dagNodeId: 'not-in-dag' }))).toThrow(/unknown DAG node/);
    expect(() => reject(hostRequest({ graphRevision: 'stale-graph' }))).toThrow(/graph revision mismatch/);
    expect(() => reject(hostRequest({ kind: 'SPAWN_SUBTASK' }))).toThrow(/lacks capability/);
  });

  it('rejects resource budgets above the bounded request policy', () => {
    const budgets = [
      { maxCandidates: 1_000_001, maxGraphHops: 2, maxToolCalls: 8, maxOutputBytes: 1_000_000, deadlineMs: 5_000 },
      { maxCandidates: 100, maxGraphHops: 65, maxToolCalls: 8, maxOutputBytes: 1_000_000, deadlineMs: 5_000 },
      { maxCandidates: 100, maxGraphHops: 2, maxToolCalls: 257, maxOutputBytes: 1_000_000, deadlineMs: 5_000 },
      { maxCandidates: 100, maxGraphHops: 2, maxToolCalls: 8, maxOutputBytes: ATLAS_KERNEL_REQUEST_MAX_OUTPUT_BYTES + 1, deadlineMs: 5_000 },
      { maxCandidates: 100, maxGraphHops: 2, maxToolCalls: 8, maxOutputBytes: 1_000_000, deadlineMs: ATLAS_KERNEL_REQUEST_MAX_DEADLINE_MS + 1 },
    ];
    for (const resourceBudget of budgets) {
      expect(() => hostRequest({ resourceBudget })).toThrow();
    }
  });

  it('accepts the Python bridge response envelope and rejects authority or snake-case drift', () => {
    const valid = {
      schema: 'atlas.kernel-host-response.v1',
      requestId: 'request-1', sessionId: 'kernel-1', status: 'COMPLETED',
      outputArtifactIds: [], evidenceRefs: ['src/current.ts'], receiptRefs: [],
      childHandleId: null, errorCode: null, canonicalAuthority: false, payload: { resultSchema: 'atlas.candidate-set.v1' },
    };
    expect(AtlasKernelHostBridgeResponseV1Schema.parse(valid)).toEqual(valid);
    expect(() => AtlasKernelHostBridgeResponseV1Schema.parse({ ...valid, canonicalAuthority: true })).toThrow();
    const snakeCase = { ...valid, request_id: valid.requestId };
    delete (snakeCase as Record<string, unknown>).requestId;
    expect(() => AtlasKernelHostBridgeResponseV1Schema.parse(snakeCase)).toThrow();
  });

  it('accepts a mutation nomination while proving no direct write happened', () => {
    const response = AgenticFileMutationPlanV1Schema.parse({
      schema: 'atlas.agentic-file-mutation-plan.v1',
      requestId: 'repair-1',
      workspaceRevision: 'ws-1',
      targetPath: 'src/example.ts',
      baseChecksumSha256: 'a'.repeat(64),
      operations: [{ kind: 'INSERT', startLine: 1, endLine: null, content: 'const x = 1;\n' }],
      evidenceRefs: ['source:1'],
      requiresRevisionCas: true,
      requiresExactSourceEvidence: true,
      requiresValidation: true,
      directWritePerformed: false,
    });
    expect(assertKernelResponseIsNomination(response).schema).toBe('atlas.agentic-file-mutation-plan.v1');
  });

  it('rejects a kernel response that claims a direct file write occurred', () => {
    expect(() => assertKernelResponseIsNomination({
      schema: 'atlas.agentic-file-mutation-plan.v1',
      requestId: 'repair-2', workspaceRevision: 'ws-1', targetPath: 'src/example.ts',
      baseChecksumSha256: 'b'.repeat(64),
      operations: [{ kind: 'DELETE_RANGE', startLine: 1, endLine: 2, content: '' }],
      evidenceRefs: ['source:2'], requiresRevisionCas: true, requiresExactSourceEvidence: true,
      requiresValidation: true, directWritePerformed: true,
    } as never)).toThrow();
  });

  it('rejects canonical-write authority, nested extra fields, and response-type confusion', () => {
    const candidateSet = {
      schema: 'atlas.candidate-set.v1',
      requestId: 'retrieve-1',
      candidates: [{ canonicalId: 'chunk-1', score: 0.8, logicalLane: 'semantic', evidenceRefs: ['source-1'] }],
      approximate: true,
      exactPromotionRequired: true,
      canonicalWrites: false,
    };

    expect(() => assertKernelResponseIsNomination({
      ...candidateSet,
      canonicalWrites: true,
    } as never)).toThrow();

    expect(() => assertKernelResponseIsNomination({
      ...candidateSet,
      candidates: [{ ...candidateSet.candidates[0], directWritePerformed: true }],
    } as never)).toThrow();

    expect(() => assertKernelResponseIsNomination({
      ...candidateSet,
      schema: 'atlas.claim-nomination.v1',
    } as never)).toThrow();
  });

  it('aligns all 8 capability request kinds and parses Python-emitted AtlasKernelHostRequestV1 wire JSON', () => {
    expect(AtlasKernelHostRequestKindSchema.options).toEqual([
      'READ_ARTIFACT',
      'RETRIEVE',
      'GRAPH_EVIDENCE',
      'RUN_ANALYZER',
      'VERIFY_CLAIM',
      'COMPILE_PREFILL',
      'PROPOSE_PATCH',
      'SPAWN_SUBTASK',
    ]);

    const pyOut = execFileSync(
      'py',
      [
        '-3.13',
        '-c',
        [
          'import json, sys; sys.path.insert(0, "../python")',
          'from atlas_kernel_session import KernelRequest',
          'kinds = ["READ_ARTIFACT", "RETRIEVE", "GRAPH_EVIDENCE", "RUN_ANALYZER", "VERIFY_CLAIM", "COMPILE_PREFILL", "PROPOSE_PATCH", "SPAWN_SUBTASK"]',
          'requests = [KernelRequest(request_id=f"req-py-{i}", kind=kind, session_id="ks-1", session_revision="krev-1", workspace_revision="ws-1", source_snapshot_revision="snap-1", ace_graph_revision="graph-1", workflow_id="wf-1", workflow_revision=3, dag_node_id="node-ast", producer_revision="atlas-kernel-test-v1", canonical_ids=["c1"], evidence_refs=["e1"]).to_host_request_v1() for i, kind in enumerate(kinds)]',
          'print(json.dumps(requests))',
        ].join('; '),
      ],
      { encoding: 'utf8' },
    );

    const parsedRequests = (JSON.parse(pyOut) as unknown[]).map((request) =>
      AtlasKernelHostRequestV1Schema.parse(request),
    );
    expect(parsedRequests.map((request) => request.kind)).toEqual(AtlasKernelHostRequestKindSchema.options);
    const parsedReq = parsedRequests.find((request) => request.kind === 'RUN_ANALYZER')!;
    expect(parsedReq.kind).toBe('RUN_ANALYZER');
    expect(parsedReq.workflowId).toBe('wf-1');
    expect(parsedReq.workflowRevision).toBe(3);
    expect(parsedReq.canonicalWritesRequested).toBe(false);

    const bridgeResp = AtlasKernelHostBridgeResponseV1Schema.parse({
      schema: 'atlas.kernel-host-response.v1',
      requestId: parsedReq.requestId,
      sessionId: parsedReq.sessionId,
      status: 'COMPLETED',
      outputArtifactIds: [],
      evidenceRefs: ['e1'],
      receiptRefs: [],
      childHandleId: null,
      errorCode: null,
      canonicalAuthority: false,
      payload: { verified: true },
    });
    expect(bridgeResp.canonicalAuthority).toBe(false);
  });

  it('validates all 6 read-only artifact handle formats and all 5 typed nomination responses', () => {
    const formats = ['ARROW_IPC', 'MMAP_F32', 'JSON', 'MSGPACK', 'PROTOBUF', 'RAW_BYTES'] as const;
    for (const format of formats) {
      const handle = AtlasKernelArtifactHandleV1Schema.parse({
        schema: 'atlas.kernel-artifact-handle.v1',
        artifactId: `art-${format.toLowerCase()}`,
        representationId: 'eg2-mrl-768',
        representationRevision: 'rep-r1',
        workspaceRevision: 'ws-1',
        graphRevision: 'g-1',
        checksumSha256: 'c'.repeat(64),
        format,
        rows: format === 'ARROW_IPC' || format === 'MMAP_F32' ? 100 : null,
        cols: format === 'ARROW_IPC' || format === 'MMAP_F32' ? 768 : null,
        byteLength: 4096,
        readOnly: true,
      });
      expect(handle.readOnly).toBe(true);
    }
    expect(() => AtlasKernelArtifactHandleV1Schema.parse({
      schema: 'atlas.kernel-artifact-handle.v1',
      artifactId: 'bad',
      representationId: 'eg2-mrl-768',
      representationRevision: 'rep-r1',
      workspaceRevision: 'ws-1',
      graphRevision: null,
      checksumSha256: 'c'.repeat(64),
      format: 'JSON',
      rows: null,
      cols: null,
      byteLength: 10,
      readOnly: false,
    })).toThrow();

    const prefill = assertKernelResponseIsNomination({
      schema: 'atlas.prefill-compilation-nomination.v1',
      requestId: 'prefill-1',
      contextManifestChecksum: 'd'.repeat(64),
      modelRevision: 'ornith-1.5-9b',
      adapterRevision: null,
      promptTemplateRevision: 'tpl-v1',
      evidenceRevisions: ['ev-1'],
      cacheIdentity: 'cache-1',
      canonicalWrites: false,
    });
    expect(prefill.schema).toBe('atlas.prefill-compilation-nomination.v1');

    const subtask = assertKernelResponseIsNomination({
      schema: 'atlas.subtask-nomination.v1',
      requestId: 'sub-1',
      objective: 'Verify span checksums',
      parentDagNodeId: 'retrieve',
      proposedLane: 'ast',
      evidenceRefs: ['src/a.ts'],
      requiresHostAdmission: true,
      canonicalWrites: false,
    });
    expect(subtask.schema).toBe('atlas.subtask-nomination.v1');

    const claim = assertKernelResponseIsNomination({
      schema: 'atlas.claim-nomination.v1',
      requestId: 'claim-1',
      claim: 'No canonical writes occur in kernel',
      status: 'SUPPORTED',
      confidence: 0.99,
      evidenceRefs: ['src/a.ts'],
      canonicalWrites: false,
    });
    expect(claim.schema).toBe('atlas.claim-nomination.v1');
  });
});
