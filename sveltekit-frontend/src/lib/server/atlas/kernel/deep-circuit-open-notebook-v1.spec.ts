import { describe, expect, it } from 'vitest';
import {
  buildDeepCircuitResearchPlanV1,
  DEEP_CIRCUIT_STAGES_V1,
  formatDeepCircuitLearningProposalV1,
} from './deep-circuit-research-v1.js';
import { exportOkfRecordToOpenNotebookSourceV1 } from './open-notebook-source-adapter-v1.js';

describe('PASS 5 & PASS 7: Deep Circuit Research Workflow & Open Notebook Read-Only Adapter', () => {
  it('builds a bounded 9-stage Deep Circuit plan without silent EG2 representation substitution', () => {
    const plan = buildDeepCircuitResearchPlanV1({
      schema: 'atlas.deep-circuit-request.v1',
      objective: 'Evaluate EG2 retrieval parity and LibTorch top-k',
      threadId: 'thread-dc-1',
      requestedRepresentationId: 'semantic_768_eg2_cpu_q8',
      knowledgeMountPaths: ['/knowledge/okf/retrieval/eg2.md', '/knowledge/receipts/pass-a.json'],
      vramPressure: 0.35,
      gpuAvailable: true,
      admittedExecutors: ['eg2_cpu_onnx', 'qdrant', 'networkx', 'libtorch_cuda', 'pytorch_cpu'],
      parityVerifiedChallengers: ['libtorch_cuda'],
      maxBudgetMs: 30_000,
    });

    expect(plan.stages).toEqual(DEEP_CIRCUIT_STAGES_V1);
    expect(plan.executors.embedding.executor).toBe('eg2_cpu_onnx');
    expect(plan.executors.rerankMath.executor).toBe('libtorch_cuda');
    expect(plan.proposedLearningOutputPath).toBe('/learning/proposals/thread-dc-1.json');
    expect(plan.canonicalAuthority).toBe(false);
  });

  it('exports read-only .okf records to Open Notebook source descriptors while keeping PostgreSQL authoritative', () => {
    const record = {
      schema: 'atlas.schema-aware-knowledge-record.v1' as const,
      type: 'implementation' as const,
      title: 'EG2 semantic candidate retrieval',
      xAtlas: {
        sourceRevision: 'git:7bb104e58f1',
        workspaceRevision: 'ws:2026-12-13',
        symbolVersionId: 'sym:1234',
        representationId: 'semantic_768_eg2_cpu_q8',
        featureLabel: 'semantic_retrieval',
        domainClass: 'retrieval',
        ontologyStatus: 'ADMITTED' as const,
        canonicalAuthority: false as const,
      },
    };

    const exported = exportOkfRecordToOpenNotebookSourceV1({
      notebookId: 'nb-parent-atlas',
      virtualPath: '/knowledge/okf/retrieval/eg2.md',
      record,
    });
    expect(exported.readOnly).toBe(true);
    expect(exported.canonicalRegistry).toBe('postgresql');
    expect(exported.canonicalAuthority).toBe(false);

    const proposal = formatDeepCircuitLearningProposalV1(record);
    expect(proposal.mountPath).toBe('/learning/proposals/eg2-semantic-candidate-retrieval.json');
    expect(proposal.record.xAtlas.ontologyStatus).toBe('PROPOSED');
    expect(proposal.canonicalAuthority).toBe(false);
  });
});
