#!/usr/bin/env node
/**
 * Emit Proposal-to-Completion Kanban Board & Streaming Tasks (v1, PROPOSAL_ONLY).
 *
 * Consumes:
 *  - `.tmp/atlas/unsupervised-policy-gym-eval-v1.json`
 *  - `.tmp/atlas/integrated-e2e-rank-scorecard-v1.json`
 *  - `.tmp/atlas/e12-candidate-table-summary-v1.json`
 *  - `.tmp/atlas/pg18-july-summaries-audit-v1.json`
 *
 * Outputs (matching `docs/graph/kanban-board.json` task fields):
 *  - `.tmp/atlas/proposal-to-completion-kanban-board-v1.json`
 *  - `.tmp/atlas/proposal-to-completion-kanban-tasks-v1.jsonl`
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const TMP_ATLAS = path.join(ROOT, '.tmp/atlas');
const BOARD_OUT = path.join(TMP_ATLAS, 'proposal-to-completion-kanban-board-v1.json');
const JSONL_OUT = path.join(TMP_ATLAS, 'proposal-to-completion-kanban-tasks-v1.jsonl');

function readJson(rel) {
  const p = path.join(TMP_ATLAS, rel);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}

function stableTaskId(key) {
  return `p2c-${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
}

const gym = readJson('unsupervised-policy-gym-eval-v1.json');
const scorecard = readJson('integrated-e2e-rank-scorecard-v1.json');
const e12 = readJson('e12-candidate-table-summary-v1.json');
const summaries = readJson('pg18-july-summaries-audit-v1.json');

const tasks = [];

// 1. Production Gate-Closure Tasks (from integrated scorecard + E12 + PG18 summary audit)
const gateDefs = [
  {
    featureKey: 'eg2-e0-e3-e6-e7-canary',
    title: 'Close E0/E3 quiet window and apply E6 100-row EG2 canary',
    description: 'Freeze selected sources (E0), verify TRUSTED authority (E3), and run build-eg2-index-batch-v1.mts --apply with PG18 readback.',
    status: 'IN_PROGRESS',
    priority: 'P0',
    linkedReports: ['integrated-e2e-rank-scorecard-v1.json'],
  },
  {
    featureKey: 'qdrant-turbo8-nested-ast-rebuild',
    title: 'Rebuild Qdrant mirror with named eg2_768 + turbo8 + nested ast_nodes',
    description: 'Retire unnamed 1,271-point codebase_chunks_eg2_768_q8 (0 indexed); provision named eg2_768 with turbo8, nested ast_nodes payload indexes, and indexing_threshold 0->10000.',
    status: 'BACKLOG',
    priority: 'P1',
    linkedReports: ['retrieval-diskann-turbovec-mrl-lookup-v1.json'],
  },
  {
    featureKey: 'stage1-annotate-batch-neo4j-hyperedge',
    title: 'Wire :8095 /v1/annotate/batch + PG18 OLD/NEW delta -> Neo4j :HyperEdge',
    description: 'Expose oaklib batch annotator on :8095, add RETURNING WITH (OLD AS previous, NEW AS current) to ontology-linked-tuple-postgres.ts, and materialize :HyperEdge / :SOM_GRID_ADJACENT in Neo4j.',
    status: 'BACKLOG',
    priority: 'P1',
    linkedReports: ['stages-1-4-live-probe-v1.json', 'neo4j-8098-pagerank-cheirank-v1.json'],
  },
  {
    featureKey: 'e12-human-relevance-grading',
    title: `Grade E12 golden candidate table (${e12?.candidateRowCount ?? 2433} rows, ${e12?.gradedCandidateCount ?? 0} graded)`,
    description: `Quarantine ${e12?.quarantinedSummaryPromptQueries ?? 1} summary-prompt query and complete human grading over e12-candidate-table-v1.ndjson; also close ${summaries?.atlasPackets?.total - summaries?.atlasPackets?.non_empty_summary || 45911} missing atlas_packets summaries.`,
    status: 'REVIEW',
    priority: 'P1',
    linkedReports: ['e12-candidate-table-summary-v1.json', 'pg18-july-summaries-audit-v1.json'],
  },
];

for (const g of gateDefs) {
  tasks.push({
    taskId: stableTaskId(g.featureKey),
    ...g,
    canonicalAuthority: false,
    authority: 'PROPOSAL_ONLY',
  });
}

// 2. Policy-Gym Episode Tasks (from PyTorch unsupervised policy gym eval)
const episodes = [...(gym?.episodes ?? [])].sort((a, b) => Number(b.observableReward) - Number(a.observableReward));
for (const ep of episodes) {
  const status = ep.chosenAction === 'APPLY_DIRECT_FIX_PROPOSAL' && ep.observableReward >= 0.75 ? 'REVIEW' : 'BACKLOG';
  tasks.push({
    taskId: stableTaskId(`gym:${ep.sourceId}`),
    featureKey: `policy-gym-${ep.domain}`,
    title: `[${ep.chosenAction}] ${path.basename(ep.relativePath)}`,
    description: `Target: ${ep.relativePath} (sourceId=${ep.sourceId}, nativeCosine=${ep.nativeCosine}, observableReward=${ep.observableReward}).`,
    status,
    priority: ep.observableReward >= 0.8 ? 'P1' : 'P2',
    policyEval: {
      chosenAction: ep.chosenAction,
      observableReward: ep.observableReward,
      actionProbUncalibrated: ep.actionProbUncalibrated,
      nativeCosine: ep.nativeCosine,
    },
    linkedReports: ['unsupervised-policy-gym-eval-v1.json', 'stage4-pagerank-cheirank-svd-e2e-v1.json'],
    canonicalAuthority: false,
    authority: 'PROPOSAL_ONLY',
  });
}

const byStatus = {
  IN_PROGRESS: tasks.filter((t) => t.status === 'IN_PROGRESS').length,
  REVIEW: tasks.filter((t) => t.status === 'REVIEW').length,
  BACKLOG: tasks.filter((t) => t.status === 'BACKLOG').length,
  DONE: 0,
};

const board = {
  schema: 'atlas.proposal-to-completion-kanban-board.v1',
  generatedAt: new Date().toISOString(),
  canonicalAuthority: false,
  writesPerformed: false,
  authority: 'PROPOSAL_ONLY',
  shadowPipelineCompletionPct: scorecard?.shadowPipelineCompletionPct ?? 100,
  totalTasks: tasks.length,
  byStatus,
  tasks,
};

fs.mkdirSync(TMP_ATLAS, { recursive: true });
fs.writeFileSync(BOARD_OUT, `${JSON.stringify(board, null, 2)}\n`, 'utf8');
fs.writeFileSync(JSONL_OUT, tasks.map((t) => JSON.stringify(t)).join('\n') + '\n', 'utf8');

console.log(
  JSON.stringify(
    {
      schema: board.schema,
      boardOut: path.relative(ROOT, BOARD_OUT),
      jsonlOut: path.relative(ROOT, JSONL_OUT),
      totalTasks: board.totalTasks,
      byStatus,
    },
    null,
    2
  )
);
