#!/usr/bin/env node
/**
 * Build Proposal-to-Completion Updated To-Do List with
 * Next-Step Routing & Multi-Turn Agentic Error-Fixing Helper Functions (v1, PROPOSAL_ONLY).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const TMP_ATLAS = path.join(ROOT, '.tmp/atlas');
const BOARD_IN = path.join(TMP_ATLAS, 'proposal-to-completion-kanban-board-v1.json');
const TODO_JSON_OUT = path.join(TMP_ATLAS, 'proposal-to-completion-todo-v1.json');
const TODO_MD_OUT = path.join(TMP_ATLAS, 'proposal-to-completion-todo-v1.md');

const HELPER_CATALOG = {
  nextStepRouting: [
    {
      fn: 'buildRouteMaskV1 / hasRouteFlagV1 / routeHammingDistanceV1',
      file: 'sveltekit-frontend/src/lib/server/atlas/routing/route-mask-v1.ts',
      role: 'Bitmask route eligibility & Hamming distance across route flags',
    },
    {
      fn: 'classifyCodebaseLandingAreaV1 / resolvePinnedOkfDocByDomainV1 / buildBoundedAceContextManifestFromRoutingV1',
      file: 'sveltekit-frontend/src/lib/server/atlas/routing/task-routing-okf-kag-prefill-v1.ts',
      role: 'Domain landing-area classification, pinned .okf doc resolution & bounded ACE manifest',
    },
  ],
  multiTurnAgenticRepair: [
    {
      fn: 'evidenceReportToSnapshotV1 / targetFingerprintsForFileV1',
      file: 'sveltekit-frontend/src/lib/server/atlas/agentic/contracts/repair-evidence-adapter-v1.ts',
      role: 'Turn-0 / Turn-N TypeScript error snapshot & target fingerprint extraction',
    },
    {
      fn: 'synthesizeAgenticDagV1 / expandAgenticHyperEdgeV1',
      file: 'sveltekit-frontend/src/lib/server/atlas/agentic/contracts/agentic-dag-synthesis-v1.ts',
      role: 'Multi-turn repair DAG synthesis & hyperedge expansion',
    },
    {
      fn: 'validateRepairPreconditionsV1 / buildRepairMutationReceiptV1',
      file: 'sveltekit-frontend/src/lib/server/atlas/agentic/contracts/governed-repair-v1.ts',
      role: 'Fail-closed precondition gate & mutation receipt emission',
    },
    {
      fn: 'verifyRepairEpisodeV1 / buildRepairEpisodeOutcomesV1',
      file: 'sveltekit-frontend/src/lib/server/atlas/agentic/contracts/repair-episode-verifier-v1.ts',
      role: 'Post-edit before/after verification across multi-turn repair episodes',
    },
    {
      fn: 'deriveOutcomeClass / deriveReward / buildLearningOutcomeV1 / isTrainingEligible',
      file: 'sveltekit-frontend/src/lib/server/atlas/agentic/contracts/learning-outcome-v1.ts',
      role: 'Observable reward & training eligibility classification',
    },
  ],
};

function routeHelpersForTask(task) {
  const action = task.policyEval?.chosenAction ?? '';
  if (action === 'APPLY_DIRECT_FIX_PROPOSAL') {
    return {
      nextStepHelpers: [
        'classifyCodebaseLandingAreaV1',
        'evidenceReportToSnapshotV1',
        'validateRepairPreconditionsV1',
        'verifyRepairEpisodeV1',
      ],
      command: 'npx tsx scripts/atlas/run-patch-tournament-worktree-fixture-v1.mts',
    };
  }
  if (action === 'EXPAND_GRAPH_HOPS' || action === 'REQUEST_OBO_TAXONOMY') {
    return {
      nextStepHelpers: [
        'resolvePinnedOkfDocByDomainV1',
        'buildBoundedAceContextManifestFromRoutingV1',
        'expandAgenticHyperEdgeV1',
      ],
      command: 'npx tsx scripts/atlas/recommend-adaptive-mlp-rnn-v1.mts --deep-research',
    };
  }
  return {
    nextStepHelpers: [
      'buildRouteMaskV1',
      'synthesizeAgenticDagV1',
      'buildLearningOutcomeV1',
    ],
    command: 'node scripts/atlas/run-agentic-error-fixing-v1.mjs',
  };
}

const board = JSON.parse(fs.readFileSync(BOARD_IN, 'utf8'));
const todoItems = (board.tasks ?? []).map((t, idx) => {
  const routing = routeHelpersForTask(t);
  return {
    order: idx + 1,
    taskId: t.taskId,
    status: t.status,
    priority: t.priority,
    title: t.title,
    nextStepHelpers: routing.nextStepHelpers,
    command: routing.command,
  };
});

const verifiedCatalog = {
  nextStepRouting: HELPER_CATALOG.nextStepRouting.map((h) => ({ ...h, exists: fs.existsSync(path.join(ROOT, h.file)) })),
  multiTurnAgenticRepair: HELPER_CATALOG.multiTurnAgenticRepair.map((h) => ({ ...h, exists: fs.existsSync(path.join(ROOT, h.file)) })),
};

const todoJson = {
  schema: 'atlas.proposal-to-completion-todo.v1',
  generatedAt: new Date().toISOString(),
  canonicalAuthority: false,
  writesPerformed: false,
  authority: 'PROPOSAL_ONLY',
  totalItems: todoItems.length,
  helperCatalog: verifiedCatalog,
  items: todoItems,
};

const mdLines = [
  '# Proposal-to-Completion Updated To-Do List (`PROPOSAL_ONLY`)',
  '',
  `Generated: ${todoJson.generatedAt} | Tasks: ${todoItems.length} | \`canonicalAuthority: false\``,
  '',
  '## Next-Step Routing & Multi-Turn Agentic Error-Fixing Helpers',
  ...[...verifiedCatalog.nextStepRouting, ...verifiedCatalog.multiTurnAgenticRepair].map(
    (h) => `- \`${h.fn}\` — \`${h.file}\` (${h.exists ? 'verified' : 'missing'}): ${h.role}`
  ),
  '',
  '## Ordered Actionable To-Do Items',
  ...todoItems.map(
    (i) => `- [ ] **${i.order}. [${i.priority} · ${i.status}] ${i.title}**\n  - Helpers: \`${i.nextStepHelpers.join('`, `')}\`\n  - Command: \`${i.command}\``
  ),
  '',
];

fs.writeFileSync(TODO_JSON_OUT, `${JSON.stringify(todoJson, null, 2)}\n`, 'utf8');
fs.writeFileSync(TODO_MD_OUT, mdLines.join('\n'), 'utf8');

console.log(
  JSON.stringify(
    {
      schema: todoJson.schema,
      todoJsonOut: path.relative(ROOT, TODO_JSON_OUT),
      todoMdOut: path.relative(ROOT, TODO_MD_OUT),
      totalItems: todoJson.totalItems,
      allHelpersExist: [...verifiedCatalog.nextStepRouting, ...verifiedCatalog.multiTurnAgenticRepair].every((h) => h.exists),
    },
    null,
    2
  )
);
