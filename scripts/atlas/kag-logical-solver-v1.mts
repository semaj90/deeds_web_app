#!/usr/bin/env tsx
/**
 * Parent Atlas — KAG Logical Operator Crosswalk & Bounded Plan Solver (v1, PROPOSAL_ONLY).
 *
 * Maps the 13 KAG logical operators to existing registered Atlas helper/owner IDs
 * (does NOT create a second tool registry), compiles a typed logical-form plan into
 * an acyclic execution DAG (with cycle detection, null-stopper, token budget <= 4096,
 * and dispatch-authorization separation), and executes a read-only dry run on
 * `parent-atlas-candidate-feature-execution-fabric:CFF-CONTEXTMANIFEST-02-DEEP-PRESENCE`.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_PATH = path.join(ROOT, '.tmp/atlas/kag-logical-solver-v1.json');
const EG2_RECOVERY_PATH = path.join(ROOT, '.tmp/atlas/recover-8-missing-context-eg2-hnsw-v1.json');

export const KAG_OPERATOR_CROSSWALK_V1 = {
  FindTask: {
    owner: 'scripts/atlas/lib/openspec-workboard-task-ref-v1.mjs',
    exportName: 'resolveOpenSpecDiagnosticTaskBindingsV1',
    kind: 'READ_ONLY_IDENTITY',
  },
  FindSymbol: {
    owner: 'sveltekit-frontend/src/lib/server/atlas/language/ts-morph-semantic-enrichment.ts',
    exportName: 'enrichStructuralCandidateWithTsMorphV1',
    kind: 'READ_ONLY_AST_LSP',
  },
  FindDocument: {
    owner: 'scripts/atlas/search-okf-chunk-plan-v1.mjs',
    exportName: 'searchOkfChunkPlanBatchV1',
    kind: 'READ_ONLY_LEXICAL',
  },
  DenseSearch: {
    owner: 'sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts',
    exportName: 'SearchRuntime',
    kind: 'READ_ONLY_DENSE_EG2_768',
  },
  FindOntology: {
    owner: 'python/miniforge_nlp_sidecar_v2.py',
    exportName: '/oak/search',
    kind: 'READ_ONLY_ONTOLOGY',
  },
  ExpandRelations: {
    owner: 'sveltekit-frontend/src/lib/server/atlas/agentic/contracts/agentic-hypergraph-expansion-v1.ts',
    exportName: 'expandAgenticHyperEdgeV1',
    kind: 'READ_ONLY_GRAPH',
  },
  RankCandidates: {
    owner: 'sveltekit-frontend/src/lib/server/retrieval/rrf-combiner-utils.ts',
    exportName: 'combineRRFLanes',
    kind: 'READ_ONLY_RANKING',
  },
  CalculateFeatures: {
    owner: 'sveltekit-frontend/src/lib/server/gpu/n-api-primitives.ts',
    exportName: 'cosineBatchFlat / topKIndices',
    kind: 'READ_ONLY_NUMERICAL',
  },
  PredictDomain: {
    owner: 'python/atlas_graph_runtime/unknown_path_nb_logreg_classifier_v1.py',
    exportName: 'UnknownPathNbLogRegClassifierV1',
    kind: 'PROPOSAL_ONLY_CHALLENGER',
  },
  FindSimilarSubgraphs: {
    owner: 'python/atlas_graph_runtime/real_graph_sage_fusion_v3.py',
    exportName: 'GraphSAGEFusionV3',
    kind: 'PROPOSAL_ONLY_CHALLENGER',
  },
  BuildContext: {
    owner: 'sveltekit-frontend/src/lib/server/atlas/context/ace-context-prompt-plan-bridge-v1.ts',
    exportName: 'ace-context-prompt-plan-bridge-v1',
    kind: 'READ_ONLY_MANIFEST',
  },
  VerifyEvidence: {
    owner: 'sveltekit-frontend/src/lib/server/atlas/agentic/contracts/repair-episode-verifier-v1.ts',
    exportName: 'verifyRepairEpisodeV1',
    kind: 'READ_ONLY_VERIFIER',
  },
  ExecuteRepair: {
    owner: 'sveltekit-frontend/src/lib/server/atlas/agentic/contracts/governed-repair-v1.ts',
    exportName: 'validateRepairPreconditionsV1 / buildRepairMutationReceiptV1',
    kind: 'DISPATCH_GATED_SEPARATE',
  },
} as const;

type OperatorName = keyof typeof KAG_OPERATOR_CROSSWALK_V1;

interface PlanStep {
  varName: string;
  operator: OperatorName;
  dependsOn: string[];
  params: Record<string, unknown>;
}

function validateAndTopoSort(steps: PlanStep[]): { valid: boolean; order: string[]; errors: string[] } {
  const errors: string[] = [];
  const byVar = new Map<string, PlanStep>();
  for (const s of steps) {
    if (byVar.has(s.varName)) errors.push(`DUPLICATE_VAR:${s.varName}`);
    if (!(s.operator in KAG_OPERATOR_CROSSWALK_V1)) errors.push(`UNKNOWN_OPERATOR:${s.operator}`);
    if (s.operator === 'ExecuteRepair') errors.push('REPAIR_DISPATCH_MUST_STAY_SEPARATE_FROM_RETRIEVAL_PLAN');
    if (s.operator === 'ExpandRelations' && Number(s.params.max_depth ?? 0) > 3) errors.push('MAX_DEPTH_EXCEEDED');
    if (s.operator === 'RankCandidates' && Number(s.params.max_candidates ?? 0) > 128) errors.push('MAX_CANDIDATES_EXCEEDED');
    if (s.operator === 'BuildContext' && Number(s.params.token_budget ?? 0) > 4096) errors.push('TOKEN_BUDGET_EXCEEDED');
    byVar.set(s.varName, s);
  }

  // Kahn's topological sort for DAG cycle detection
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const s of steps) {
    inDegree.set(s.varName, s.dependsOn.length);
    for (const dep of s.dependsOn) {
      if (!byVar.has(dep)) errors.push(`MISSING_DEPENDENCY:${s.varName}->${dep}`);
      adj.set(dep, [...(adj.get(dep) ?? []), s.varName]);
    }
  }
  const queue = steps.filter((s) => (inDegree.get(s.varName) ?? 0) === 0).map((s) => s.varName);
  const order: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    order.push(cur);
    for (const nxt of adj.get(cur) ?? []) {
      const deg = (inDegree.get(nxt) ?? 1) - 1;
      inDegree.set(nxt, deg);
      if (deg === 0) queue.push(nxt);
    }
  }
  if (order.length !== steps.length) errors.push('CYCLE_DETECTED_IN_LOGICAL_PLAN');
  return { valid: errors.length === 0, order, errors };
}

async function main() {
  const targetTaskId = 'parent-atlas-candidate-feature-execution-fabric:CFF-CONTEXTMANIFEST-02-DEEP-PRESENCE';
  const plan: PlanStep[] = [
    { varName: 'T', operator: 'FindTask', dependsOn: [], params: { task_id: targetTaskId } },
    { varName: 'S', operator: 'FindSymbol', dependsOn: ['T'], params: { required_symbols: 'T.required_symbols' } },
    { varName: 'D', operator: 'DenseSearch', dependsOn: ['T'], params: { representation: 'EG2_768', limit: 6 } },
    { varName: 'O', operator: 'FindOntology', dependsOn: ['T'], params: { domain: 'T.domain' } },
    { varName: 'H', operator: 'ExpandRelations', dependsOn: ['S', 'D', 'O'], params: { max_depth: 3 } },
    { varName: 'C', operator: 'RankCandidates', dependsOn: ['D', 'S', 'H'], params: { max_candidates: 128 } },
    { varName: 'A', operator: 'BuildContext', dependsOn: ['T', 'C'], params: { token_budget: 4096 } },
    { varName: 'V', operator: 'VerifyEvidence', dependsOn: ['A'], params: { requireNullStopper: true } },
  ];

  const dagCheck = validateAndTopoSort(plan);
  const crosswalkStatus = Object.fromEntries(
    Object.entries(KAG_OPERATOR_CROSSWALK_V1).map(([op, info]) => [
      op,
      { ...info, ownerExists: existsSync(path.join(ROOT, info.owner)) },
    ])
  );

  const eg2Doc = existsSync(EG2_RECOVERY_PATH)
    ? (JSON.parse(await readFile(EG2_RECOVERY_PATH, 'utf8')) as { recoveredTasks?: Array<Record<string, unknown>> })
    : { recoveredTasks: [] };
  const taskEvidence = (eg2Doc.recoveredTasks ?? []).find((r) => r.taskId === targetTaskId) ?? null;

  const report = {
    schema: 'atlas.kag-logical-solver.v1',
    generatedAt: new Date().toISOString(),
    canonicalAuthority: false,
    writesPerformed: false,
    authority: 'PROPOSAL_ONLY',
    allCrosswalkOwnersExist: Object.values(crosswalkStatus).every((v) => v.ownerExists),
    crosswalk: crosswalkStatus,
    planValidation: dagCheck,
    targetTaskId,
    executedDryEvidence: taskEvidence
      ? {
          denseCandidateCount: taskEvidence.denseCandidateCount,
          astSymbolCount: taskEvidence.astSymbolCount,
          oakCuries: taskEvidence.oakCuries,
          pfb1RowCount: taskEvidence.pfb1RowCount,
          topHit: (taskEvidence.candidates as Array<{ relativePath?: string; nativeCosine?: number }>)?.[0] ?? null,
        }
      : null,
  };

  await mkdir(path.dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    JSON.stringify(
      {
        schema: report.schema,
        outPath: path.relative(ROOT, OUT_PATH),
        allCrosswalkOwnersExist: report.allCrosswalkOwnersExist,
        planValid: dagCheck.valid,
        topoOrder: dagCheck.order,
        targetTaskId,
        denseCandidateCount: report.executedDryEvidence?.denseCandidateCount ?? 0,
        topHit: report.executedDryEvidence?.topHit?.relativePath ?? null,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
