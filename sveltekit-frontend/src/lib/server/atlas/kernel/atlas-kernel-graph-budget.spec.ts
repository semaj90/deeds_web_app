import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { AtlasKernelWorkerHost } from './atlas-kernel-worker-host.js';
import { AtlasKernelSessionV1Schema, defaultAtlasKernelAccessPolicy } from './atlas-kernel-session.js';
import { ContextToolDagV1Schema } from '../workflow/context-tool-dag-contracts.js';

const graph = vi.hoisted(() => ({ seeds: vi.fn(), traverse: vi.fn() }));
vi.mock('../integration/graph-v2-retrieval-fanout-v1.js', () => ({ readGraphV2TraversalSeedsV1: graph.seeds }));
vi.mock('../integration/graph-v2-bounded-traversal-v1.js', () => ({ executeGraphV2TraversalWithUsageV1: graph.traverse }));

describe('kernel host graph execution budgets', () => {
  it('interrupts a worker when its GPU lease is revoked during execution', async () => {
    const session = AtlasKernelSessionV1Schema.parse({ schema: 'atlas.kernel-session.v1', sessionId: 'lease-test',
      kernelRevision: 'k1', pythonVersion: '3.13', environmentRevision: 'e1', workspaceRevision: 'ws', graphRevision: null,
      persistent: true, modelFacingLanguage: 'PYTHON', authoritativeHostLanguage: 'TYPESCRIPT', securitySandbox: false,
      capabilities: ['RETRIEVE'], accessPolicy: defaultAtlasKernelAccessPolicy(), loadedSkills: [], artifactHandles: [],
      canonicalWritesAllowed: false, producerRevision: 'test' });
    const dag = ContextToolDagV1Schema.parse({ schema: 'atlas.context-tool-dag.v1', workflowId: 'wf', workflowRevision: 1,
      requestId: 'r', workspaceRevision: 'ws', graphRevision: null, canonicalWritesAllowed: false, producerRevision: 'test',
      nodes: [{ nodeId: 'search', kind: 'RETRIEVAL', dependsOn: [], canonicalIds: [], toolName: null, readOnly: true,
        requiresExactPromotion: false, requiresValidation: false, maxAttempts: 1 }] });
    let valid = true;
    const host = AtlasKernelWorkerHost.spawn({ session, dag, repoRoot: path.resolve(process.cwd(), '..'), skillAdmissions: [],
      verifyGpuLease: () => valid, onHostRequest: () => { throw Error('unexpected'); } });
    try {
      const execution = host.execute('import time; time.sleep(10)', { timeoutMs: 15000, gpuReservationRequired: true,
        requiredGpuBytes: 1, gpuLease: { schema: 'atlas.gpu-execution-lease.v1', leaseId: 'fixture', leaseEpoch: 1,
          budgetRevision: 'test', executor: 'pytorch_cuda', requestedBytes: 1, activeReservedBytes: 0, availableBytes: 2,
          admission: 'ALLOW', reason: 'fixture', canonicalAuthority: false, writesPerformed: false } });
      const rejected = expect(execution).rejects.toThrow('ATLAS_KERNEL_INTERRUPTED');
      valid = false;
      await rejected;
    } finally { await host.dispose(); }
  }, 20000);

  it('bounds captured output before a cell can accumulate it', async () => {
    const session = AtlasKernelSessionV1Schema.parse({ schema: 'atlas.kernel-session.v1', sessionId: 'output-test',
      kernelRevision: 'k1', pythonVersion: '3.13', environmentRevision: 'e1', workspaceRevision: 'ws', graphRevision: null,
      persistent: true, modelFacingLanguage: 'PYTHON', authoritativeHostLanguage: 'TYPESCRIPT', securitySandbox: false,
      capabilities: ['RETRIEVE'], accessPolicy: defaultAtlasKernelAccessPolicy(), loadedSkills: [], artifactHandles: [],
      canonicalWritesAllowed: false, producerRevision: 'test' });
    const dag = ContextToolDagV1Schema.parse({ schema: 'atlas.context-tool-dag.v1', workflowId: 'wf', workflowRevision: 1,
      requestId: 'r', workspaceRevision: 'ws', graphRevision: null, canonicalWritesAllowed: false, producerRevision: 'test',
      nodes: [{ nodeId: 'search', kind: 'RETRIEVAL', dependsOn: [], canonicalIds: [], toolName: null, readOnly: true,
        requiresExactPromotion: false, requiresValidation: false, maxAttempts: 1 }] });
    const host = AtlasKernelWorkerHost.spawn({ session, dag, repoRoot: path.resolve(process.cwd(), '..'), skillAdmissions: [],
      onHostRequest: () => { throw Error('unexpected'); } });
    try {
      await expect(host.execute('print("é" * 1000)', { maxOutputBytes: 32 })).rejects.toThrow('KERNEL_OUTPUT_BYTE_BUDGET_EXCEEDED');
      if (process.platform === 'win32') {
        const result = await host.execute('print("within-limit")', { maxHostMemoryBytes: 1024 ** 3 });
        expect(result.stdout).toContain('within-limit');
      }
    } finally { await host.dispose(); }
  }, 20_000);

  it('charges actual traversal usage across requests and refuses work after exhaustion', async () => {
    const session = AtlasKernelSessionV1Schema.parse({ schema: 'atlas.kernel-session.v1', sessionId: 'graph-test',
      kernelRevision: 'k1', pythonVersion: '3.13', environmentRevision: 'e1', workspaceRevision: `sha256:${'a'.repeat(64)}`,
      graphRevision: 'b'.repeat(64), persistent: true, modelFacingLanguage: 'PYTHON', authoritativeHostLanguage: 'TYPESCRIPT',
      securitySandbox: false, capabilities: ['GRAPH_EVIDENCE'], accessPolicy: defaultAtlasKernelAccessPolicy(),
      loadedSkills: [], artifactHandles: [], canonicalWritesAllowed: false, producerRevision: 'test' });
    const dag = ContextToolDagV1Schema.parse({ schema: 'atlas.context-tool-dag.v1', workflowId: 'wf', workflowRevision: 1,
      requestId: 'r', workspaceRevision: session.workspaceRevision, graphRevision: session.graphRevision,
      canonicalWritesAllowed: false, producerRevision: 'test', nodes: [{ nodeId: 'graph', kind: 'CONTEXT_FANOUT',
        dependsOn: [], canonicalIds: ['p1'], toolName: null, readOnly: true, requiresExactPromotion: false,
        requiresValidation: false, maxAttempts: 1 }] });
    graph.seeds.mockResolvedValue([{ packetKey: 'p1', sourceRef: 'a.ts', sourceRevision: `sha256:${'c'.repeat(64)}` }]);
    graph.traverse.mockResolvedValue({ candidates: [], usage: { graphHops: 1, visitedNodes: 2, expandedEdges: 3, readerCalls: 1, budgetExhausted: false } });
    const host = AtlasKernelWorkerHost.spawn({ session, dag, repoRoot: path.resolve(process.cwd(), '..'), skillAdmissions: [],
      graphEligibility: async () => ({ index: {} as never, gate: {} as never, repoId: 'test-repo' }),
      onHostRequest: () => { throw Error('graph must use host traversal'); } });
    try {
      const result = await host.execute([
        'a = host.request(kind="GRAPH_EVIDENCE", dag_node_id="graph", canonical_ids=["p1"])',
        'b = host.request(kind="GRAPH_EVIDENCE", dag_node_id="graph", canonical_ids=["p1"])',
        '(a["status"], b["status"], b["errorCode"])',
      ].join('\n'), { maxGraphHops: 1, maxVisitedNodes: 2, maxExpandedEdges: 3 });
      expect(result.resultRepr).toContain("('COMPLETED', 'REJECTED', 'KERNEL_GRAPH_BUDGET_EXHAUSTED')");
      expect(graph.traverse).toHaveBeenCalledTimes(1);
      expect(graph.seeds.mock.calls[0]?.[0]).toMatchObject({ repoId: 'test-repo' });
      expect(graph.traverse.mock.calls[0]?.[0]).toMatchObject({ repoId: 'test-repo' });
      expect(graph.traverse.mock.calls[0]?.[0]).toMatchObject({ maxDepth: 1, budget: { maxVisitedNodes: 2, maxExpandedEdges: 3 } });
    } finally { await host.dispose(); }
  }, 20_000);
});
