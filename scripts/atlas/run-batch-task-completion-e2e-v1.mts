#!/usr/bin/env tsx
/**
 * Live Read-Only End-to-End Batch Task Completion Dry Run (v1).
 *
 * Reads real `docs/reports/openspec-workboard-v1.json` + runs parallel `rg`/`awk`
 * keyword/symbol/OBO extraction + executes `runBatchTaskCompletionPlanE2EV1`
 * over up to `--limit N` open tasks (`PROPOSAL_ONLY`, `0` DB writes).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runParallelRgKeywordSearchV1 } from './lib/rg-awk-keyword-extractor-v1.mjs';
import { runBatchTaskCompletionPlanE2EV1 } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/batch-task-e2e-orchestrator-v1.ts';
import type { NumericalOrdinalAssignmentJoinV1 } from '../../sveltekit-frontend/src/lib/server/atlas/analysis/numerical-ordinal-assignment-adapter-v1.ts';
import type { CandidateOrdinalMapV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha = (label: string) =>
  `sha256:${createHash('sha256').update(label, 'utf8').digest('hex')}`;

const limitIdx = process.argv.indexOf('--limit');
const limit = limitIdx >= 0 ? Math.min(10, Math.max(1, Number(process.argv[limitIdx + 1] ?? 4))) : 4;

async function main() {
  const workboard = JSON.parse(
    readFileSync(path.join(ROOT, 'docs/reports/openspec-workboard-v1.json'), 'utf8'),
  );
  const rawTasks = (workboard.actionableTasks ?? workboard.recommendedTasks ?? []).slice(0, limit);

  const rgResult = await runParallelRgKeywordSearchV1({
    pattern: 'kmeans|workspaceRevision|verifyIndependentExecutionOutcomeV1|ATLAS:',
    roots: [
      '.okf',
      'sveltekit-frontend/src/lib/server/atlas/retrieval',
      'sveltekit-frontend/src/lib/server/atlas/agentic',
    ],
    cwd: ROOT,
    maxCountPerFile: 3,
  });

  const admittedRefs = rgResult.filesMatched.slice(0, 6).map((f) => f.sourceRef);
  const primaryRef = admittedRefs[0];
  const workspaceRevision = sha('dryrun-admitted-workspace-rev');
  const sourceRevision = sha('dryrun-source-rev');
  const mapChecksum = sha('dryrun-ordinal-map');

  const ordinalMap = {
    schema: 'atlas.candidate-ordinal-map.v1',
    workspaceRevision,
    candidateSnapshotRevision: sha('dryrun-snap'),
    ordinalMapChecksum: mapChecksum,
    candidates: admittedRefs.slice(0, 3).map((ref, idx) => ({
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
    assignmentRevision: sha('dryrun-kmeans-assign'),
    artifactSha256: sha('dryrun-kmeans-bytes'),
    candidateSnapshotRevision: sha('dryrun-snap'),
    ordinalMapChecksum: mapChecksum,
    workspaceRevision,
    representationRevision: sha('eg2_768'),
    inputMatrixChecksum: sha('dryrun-matrix'),
    assignments: admittedRefs.slice(0, 3).map((_, idx) => ({
      candidateOrdinal: idx,
      kmeansClusterId: idx + 1,
      somRow: null,
      somColumn: null,
      somBmuId: null,
    })),
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    promotionEligible: false,
  };

  const plan = await runBatchTaskCompletionPlanE2EV1({
    workspaceRevision,
    representationId: 'eg2_768',
    assignmentJoin,
    ordinalMap,
    admittedSourceRefs: admittedRefs,
    okfCorpusKeywords: rgResult.keywords.slice(0, 12),
    symbolQueries: rgResult.symbols.slice(0, 2),
    oboTaxonomy: {
      ontologyRevision: 'atlas-domain-and-language-terms-v1',
      conceptIds: rgResult.oboConceptIds.slice(0, 4),
      domainLabels: ['retrieval', 'agentic'],
    },
    workboardTasks: rawTasks.map((t: any, idx: number) => ({
      taskKey: t.taskKey,
      change: t.change,
      text: t.text,
      lane: t.lane ?? 'RETRIEVAL_ACE',
      priority: t.priority ?? 10,
      declaredSourceRef: t.declaredSourceRef ?? admittedRefs[idx % admittedRefs.length],
    })),
    countTokens: (text) => text.trim().split(/\s+/).filter(Boolean).length,
    budgetBase: { deadlineMs: 5000, candidateLimit: 12, authorized: true },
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
          vector_ref: 'vec:0',
          relationships: ['CALLS'],
        },
      ],
      searchLexicalAst: async () =>
        admittedRefs.slice(0, 3).map((ref, i) => ({
          id: `ast-${i}`,
          sourceRef: ref,
          score: 0.9 - i * 0.05,
        })),
      searchDenseBackend: async () =>
        admittedRefs.slice(0, 3).map((ref, i) => ({
          id: `dense-${i}`,
          sourceRef: ref,
          score: 0.92 - i * 0.04,
        })),
      scoreHamming: async () => [],
      expandGraphBounded: async () => [],
      rescoreExactTopK: async () => [],
      readVerifiedSpan: async (sourceRef) => {
        const text = `// Verified dry-run span for ${sourceRef}`;
        return { sourceRef, text, sha256: sha(text) };
      },
      synthesizeRecommendation: async () => ({
        recommendation: `Proposed bounded repair grounded in ${primaryRef}.`,
        citedRefs: [primaryRef],
      }),
    },
  });

  console.log(
    JSON.stringify(
      {
        schema: plan.schema,
        workboardTotalTasks: workboard.summary?.totalTasks,
        sampledOpenTasks: plan.summary.totalTasks,
        verifiedRecommendations: plan.summary.verifiedRecommendations,
        completionAllowedCount: plan.summary.completionAllowedCount,
        blockedCount: plan.summary.blockedCount,
        cohorts: plan.cohortPlan.cohorts.map((c) => ({
          clusterKey: c.clusterKey,
          taskKeys: c.taskKeys,
        })),
        canonicalAuthority: plan.canonicalAuthority,
        writesPerformed: plan.writesPerformed,
        planChecksum: plan.planChecksum,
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
