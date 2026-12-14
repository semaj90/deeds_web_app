import { z } from 'zod';
import {
  selectKernelExecutor,
  type ExecutorSelectionDecision,
} from './atlas-kernel-executor-registry.js';
import {
  resolveVirtualKnowledgeRouteV1,
  type SchemaAwareKnowledgeRecordV1,
} from './virtual-knowledge-fs-v1.js';

export const DEEP_CIRCUIT_STAGES_V1 = [
  'plan',
  'doc_okf_discovery',
  'semantic_retrieval',
  'structural_resolution',
  'graph_expansion',
  'numerical_analysis',
  'independent_validation',
  'ace_assembly',
  'llm_synthesis',
] as const;

export type DeepCircuitStageId = (typeof DEEP_CIRCUIT_STAGES_V1)[number];

export const DeepCircuitRequestV1Schema = z.object({
  schema: z.literal('atlas.deep-circuit-request.v1'),
  objective: z.string().min(1).max(2000),
  threadId: z.string().min(1).max(255),
  requestedRepresentationId: z.string().min(1).default('semantic_768_eg2_cpu_q8'),
  knowledgeMountPaths: z.array(z.string().min(1)).min(1).max(32),
  vramPressure: z.number().min(0).max(1),
  gpuAvailable: z.boolean(),
  admittedExecutors: z.array(z.string().min(1)),
  parityVerifiedChallengers: z.array(z.string().min(1)),
  maxBudgetMs: z.number().int().positive().max(300_000).default(60_000),
}).strict();
export type DeepCircuitRequestV1 = z.infer<typeof DeepCircuitRequestV1Schema>;

export interface DeepCircuitPlanV1 {
  schema: 'atlas.deep-circuit-plan.v1';
  threadId: string;
  objective: string;
  stages: readonly DeepCircuitStageId[];
  validatedMounts: Array<{ virtualPath: string; owner: string; access: string }>;
  executors: {
    embedding: ExecutorSelectionDecision;
    semantic: ExecutorSelectionDecision;
    graph: ExecutorSelectionDecision;
    rerankMath: ExecutorSelectionDecision;
  };
  proposedLearningOutputPath: string;
  canonicalAuthority: false;
}

export function buildDeepCircuitResearchPlanV1(input: DeepCircuitRequestV1): DeepCircuitPlanV1 {
  const req = DeepCircuitRequestV1Schema.parse(input);

  const validatedMounts = req.knowledgeMountPaths.map((p) => {
    const resolved = resolveVirtualKnowledgeRouteV1(p, 'read');
    return {
      virtualPath: p,
      owner: resolved.mount.owner,
      access: resolved.mount.access,
    };
  });

  const proposalTarget = `/learning/proposals/${req.threadId.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`;
  resolveVirtualKnowledgeRouteV1(proposalTarget, 'write');

  return {
    schema: 'atlas.deep-circuit-plan.v1',
    threadId: req.threadId,
    objective: req.objective,
    stages: DEEP_CIRCUIT_STAGES_V1,
    validatedMounts,
    executors: {
      embedding: selectKernelExecutor({
        family: 'embedding',
        vramPressure: req.vramPressure,
        residencyTier: 'HOT',
        gpuAvailable: req.gpuAvailable,
        admittedExecutors: req.admittedExecutors,
        parityVerifiedChallengers: req.parityVerifiedChallengers,
        requestedRepresentationId: req.requestedRepresentationId,
      }),
      semantic: selectKernelExecutor({
        family: 'semantic',
        vramPressure: req.vramPressure,
        residencyTier: 'HOT',
        gpuAvailable: req.gpuAvailable,
        admittedExecutors: req.admittedExecutors,
        parityVerifiedChallengers: req.parityVerifiedChallengers,
      }),
      graph: selectKernelExecutor({
        family: 'graph',
        vramPressure: req.vramPressure,
        residencyTier: 'HOT',
        gpuAvailable: req.gpuAvailable,
        admittedExecutors: req.admittedExecutors,
        parityVerifiedChallengers: req.parityVerifiedChallengers,
      }),
      rerankMath: selectKernelExecutor({
        family: 'rerank_math',
        vramPressure: req.vramPressure,
        residencyTier: 'HOT',
        gpuAvailable: req.gpuAvailable,
        admittedExecutors: req.admittedExecutors,
        parityVerifiedChallengers: req.parityVerifiedChallengers,
      }),
    },
    proposedLearningOutputPath: proposalTarget,
    canonicalAuthority: false,
  };
}

export function formatDeepCircuitLearningProposalV1(record: SchemaAwareKnowledgeRecordV1): {
  mountPath: string;
  record: SchemaAwareKnowledgeRecordV1;
  canonicalAuthority: false;
} {
  const slug = record.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'proposal';
  const mountPath = `/learning/proposals/${slug}.json`;
  resolveVirtualKnowledgeRouteV1(mountPath, 'write');
  return {
    mountPath,
    record: {
      ...record,
      xAtlas: {
        ...record.xAtlas,
        ontologyStatus: 'PROPOSED',
        canonicalAuthority: false,
      },
    },
    canonicalAuthority: false,
  };
}
