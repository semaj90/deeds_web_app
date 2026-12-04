#!/usr/bin/env tsx
/**
 * End-to-End Read-Only Example:
 *   Parallel `rg` across `.okf/`, `openspec/changes/`, & `sveltekit-frontend/src/lib/server/atlas/`
 *   → awk-style keyword/symbol/OBO extraction (`extractAwkStyleKeywordsFromRgLinesV1`)
 *   → `runAgenticPatchRecommendationPipelineV1` (EG2 + AST symbol + bounded Neo4j BFS + packed context)
 *   → `planKmeansConflictFreeCohortsV1` (cluster-grouped conflict-free `task_id` cohorts)
 *
 * Status: PROPOSAL_ONLY, `canonicalAuthority: false`, `writesPerformed: false`.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runParallelRgKeywordSearchV1 } from './lib/rg-awk-keyword-extractor-v1.mjs';
import { runAgenticPatchRecommendationPipelineV1 } from '../../sveltekit-frontend/src/lib/server/atlas/retrieval/agentic-patch-recommendation-pipeline-v1.ts';
import { planKmeansConflictFreeCohortsV1 } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/kmeans-batch-cohort-planner-v1.ts';
import type { NumericalOrdinalAssignmentJoinV1 } from '../../sveltekit-frontend/src/lib/server/atlas/analysis/numerical-ordinal-assignment-adapter-v1.ts';
import type { CandidateOrdinalMapV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.ts';
import type { PrefillRowV1 } from '../../sveltekit-frontend/src/lib/server/atlas/kanban/kanban-dag-prefill-v1.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha = (label: string) =>
  `sha256:${createHash('sha256').update(label, 'utf8').digest('hex')}`;
const syntheticSpanText = (sourceRef: string) => `// Verified readback sample for ${sourceRef}`;

async function main() {
  const rgResult = await runParallelRgKeywordSearchV1({
    pattern: 'kmeans|workspaceRevision|agenticPatch|ATLAS:',
    roots: [
      '.okf',
      'openspec/changes/parent-atlas-retrieval-fusion-reachability',
      'sveltekit-frontend/src/lib/server/atlas/retrieval',
      'sveltekit-frontend/src/lib/server/atlas/agentic',
    ],
    cwd: ROOT,
    maxCountPerFile: 3,
  });

  const admittedRefs = rgResult.filesMatched.slice(0, 6).map((f) => f.sourceRef);
  if (admittedRefs.length === 0) {
    throw new Error('NO_RG_FILES_MATCHED');
  }
  const primaryRef = admittedRefs[0];
  const secondaryRef = admittedRefs[1] ?? admittedRefs[0];

  const workspaceRevision = sha('example-admitted-workspace-rev');
  const sourceRevision = sha('example-source-rev');

  const recommendation = await runAgenticPatchRecommendationPipelineV1({
    budget: {
      taskId: 'task-e2e-rg-awk-example-1',
      deadlineMs: 5000,
      candidateLimit: 12,
      authorized: true,
    },
    countTokens: (text) => text.trim().split(/\s+/).filter(Boolean).length,
    request: {
      workspaceRevision,
      query: 'Batch agentic error fixing with KMeans cohort planning and EG2 retrieval',
      representationId: 'eg2_768',
      symbolQueries: rgResult.symbols.slice(0, 2),
      traversalStrategy: 'bfs',
      maxHops: 2,
      openspecSummary: {
        changeId: 'parent-atlas-retrieval-fusion-reachability',
        taskId: 'task-e2e-rg-awk-example-1',
        summary: 'Connect parallel rg/awk keyword extraction to EG2 + KMeans batch completions.',
        keywords: rgResult.keywords.slice(0, 8),
      },
      oboTaxonomy: {
        ontologyRevision: 'atlas-domain-and-language-terms-v1',
        conceptIds: rgResult.oboConceptIds.slice(0, 4),
        domainLabels: ['retrieval', 'agentic'],
      },
      okfCorpusKeywords: rgResult.keywords.slice(8, 16),
      admittedSourceBindings: admittedRefs.map((sourceRef) => ({ sourceRef, sourceRevision })),
      tokenBudget: 1024,
      maxVerifiedSpans: 2,
      spanByteLength: 512,
    },
    deps: {
      lookupSymbol: async (symbol) => [
        {
          symbol_id: `sym:${symbol}`,
          symbol,
          language: 'typescript',
          kind: 'function',
          source_ref: primaryRef,
          source_revision: sourceRevision,
          feature_label: 'retrieval',
          concept_ids: rgResult.oboConceptIds.slice(0, 2),
          representation_id: 'eg2_768',
          vector_ref: 'vec:example:0',
          relationships: ['CALLS'],
        },
      ],
      searchLexicalAst: async () =>
        admittedRefs.slice(0, 3).map((ref, i) => ({
          id: `ast-${i}`,
          sourceRef: ref,
          sourceRevision,
          startByte: 0,
          endByte: Buffer.byteLength(syntheticSpanText(ref), 'utf8'),
          score: 0.95 - i * 0.05,
        })),
      searchDenseBackend: async () =>
        admittedRefs.slice(0, 3).map((ref, i) => ({
          id: `dense-${i}`,
          sourceRef: ref,
          sourceRevision,
          startByte: 0,
          endByte: Buffer.byteLength(syntheticSpanText(ref), 'utf8'),
          score: 0.92 - i * 0.04,
        })),
      searchRuntimeFusedCandidates: async () => ({
        hits: admittedRefs.slice(0, 3).map((ref, i) => ({
          id: `search-runtime-${i}`,
          sourceRef: ref,
          sourceRevision,
          startByte: 0,
          endByte: Buffer.byteLength(syntheticSpanText(ref), 'utf8'),
          score: 0.92 - i * 0.04,
          rank: i + 1,
          lanes: ['eg2'],
        })),
        qualifiedLanes: ['eg2'],
        degradedLanes: ['bm25', 'bm42', 'ast_vec'],
      }),
      scoreHamming: async () => [],
      expandGraphBounded: async () => [
        { fromId: primaryRef, toId: secondaryRef, relation: 'CALLS' },
      ],
      rescoreExactTopK: async () => [],
      readVerifiedSpan: async (sourceRef, startByte, _endByte, expectedWorkspaceRevision, expectedSourceRevision) => {
        const text = syntheticSpanText(sourceRef);
        return {
          sourceRef,
          text,
          workspaceRevision: expectedWorkspaceRevision,
          sourceRevision: expectedSourceRevision,
          startByte,
          endByte: Buffer.byteLength(text, 'utf8'),
          spanSha256: sha(text),
        };
      },
      synthesizeRecommendation: async () => ({
        recommendation: `Apply bounded patch on ${primaryRef} using verified cluster cohort.`,
        citedRefs: [primaryRef],
      }),
    },
  });

  const mapChecksum = sha('example-ordinal-map');
  const ordinalMap = {
    schema: 'atlas.candidate-ordinal-map.v1',
    workspaceRevision,
    candidateSnapshotRevision: sha('example-snap'),
    ordinalMapChecksum: mapChecksum,
    candidates: admittedRefs.slice(0, 2).map((ref, idx) => ({
      candidateOrdinal: idx,
      packetKey: `pkt-${idx}`,
      sourceRef: ref,
      sourceRevision,
    })),
    canonicalAuthority: false,
    writesPerformed: false,
  } as unknown as CandidateOrdinalMapV1;

  const assignmentJoin: NumericalOrdinalAssignmentJoinV1 = {
    schema: 'atlas.numerical-ordinal-assignment-join.v1',
    status: 'QUALIFIED_PROPOSAL',
    assignmentRevision: sha('example-kmeans-assign'),
    artifactSha256: sha('example-kmeans-bytes'),
    candidateSnapshotRevision: sha('example-snap'),
    ordinalMapChecksum: mapChecksum,
    workspaceRevision,
    representationRevision: sha('eg2_768'),
    inputMatrixChecksum: sha('example-matrix'),
    assignments: admittedRefs.slice(0, 2).map((_, idx) => ({
      candidateOrdinal: idx,
      kmeansClusterId: idx === 0 ? 3 : 7,
      somRow: null,
      somColumn: null,
      somBmuId: null,
    })),
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    promotionEligible: false,
  };

  const cohortPlan = planKmeansConflictFreeCohortsV1({
    assignmentJoin,
    ordinalMap,
    rows: [
      { canonicalTaskKey: 'chg:task-1', changeId: 'chg', taskId: 'task-1' } as unknown as PrefillRowV1,
      { canonicalTaskKey: 'chg:task-2', changeId: 'chg', taskId: 'task-2' } as unknown as PrefillRowV1,
    ],
    ownedFilesByKey: {
      'chg:task-1': [primaryRef],
      'chg:task-2': [secondaryRef],
    },
  });

  console.log(
    JSON.stringify(
      {
        schema: 'atlas.rg-awk-e2e-example.v1',
        status: 'FIXTURE_PROVEN',
        executionMode: 'SYNTHETIC_FIXTURE',
        sourceReadback: 'SYNTHETIC_BYTES',
        modelInvocation: 'NONE',
        dispatchAuthorized: false,
        canonicalAuthority: false,
        writesPerformed: false,
        rgRootsQueried: rgResult.rootsQueried,
        extractedKeywords: rgResult.keywords.slice(0, 12),
        extractedSymbols: rgResult.symbols,
        extractedOboConceptIds: rgResult.oboConceptIds,
        topRankedCandidate: recommendation.rankedCandidates[0],
        fixtureCitationContractPassed: recommendation.recommendation.verified,
        kmeansCohorts: cohortPlan.cohorts.map((c) => ({
          clusterKey: c.clusterKey,
          taskKeys: c.taskKeys,
          workerACount: c.partition.workerA.length,
          workerBCount: c.partition.workerB.length,
        })),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
