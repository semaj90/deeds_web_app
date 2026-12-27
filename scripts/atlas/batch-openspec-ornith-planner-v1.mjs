#!/usr/bin/env node
/**
 * Bounded, read-only batch OpenSpec task planner:
 *   build-openspec-workboard-v1 (--include-legal-root, excludes sveltekit-frontend/)
 *     -> buildTicketKvIndexV1 (Int32Array intrusive KV linked-list, LPT disjoint shards)
 *     -> buildPromptPlanV1 (sveltekit-frontend canonical checksum owner)
 *     -> buildBoundedOrnithSynthesisGraphV1 (packages/atlas-core LangGraph loop)
 *     -> live :8090 (ornith-1.5-9b) with /slots idle precheck
 *
 * Strictly PROPOSAL_ONLY / read-only: canonicalAuthority=false, datastoreWrites=false.
 *
 * Usage:
 *   ./node_modules/.bin/tsx.cmd scripts/atlas/batch-openspec-ornith-planner-v1.mjs --worker=2 --workers=4 --limit=2
 *   ./node_modules/.bin/tsx.cmd scripts/atlas/batch-openspec-ornith-planner-v1.mjs --dry-run
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { buildTicketKvIndexV1 } from './lib/ticket-kv-linked-list-v1.mjs';
import { buildPromptPlanV1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/prompt-plan-v1.ts';
import { buildBoundedOrnithSynthesisGraphV1 } from '../../packages/atlas-core/src/langgraph/ornith-synthesis-graph.ts';

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const dryRun = args.includes('--dry-run');
const workerCount = Math.min(64, Math.max(1, Number(getArg('workers', '4'))));
const workerId = Math.min(workerCount - 1, Math.max(0, Number(getArg('worker', '0'))));
const limit = Math.min(10, Math.max(1, Number(getArg('limit', '2'))));
const baseUrl = getArg('base-url', 'http://127.0.0.1:8090');
const expectedModel = getArg('model', 'ornith-1.5-9b');

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

async function assertSlotsIdle(url) {
  const res = await fetch(`${url}/slots`, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`SLOTS_CHECK_FAILED:${res.status}`);
  const slots = await res.json();
  if (!Array.isArray(slots) || slots.some((s) => s.is_processing)) {
    throw new Error('LLAMA_8090_SLOTS_BUSY');
  }
  return slots.length;
}

const raw = execFileSync(
  'node',
  ['scripts/atlas/build-openspec-workboard-v1.mjs', '--include-legal-root', '--task-snapshot-stdout'],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
);
const wb = JSON.parse(raw);
const idx = buildTicketKvIndexV1(wb.tasks);
const plan = idx.partitionForWorkers(workerCount, { onlyState: 'ACTIONABLE' });
const shard = plan.shards[workerId];

const selected = [];
for (const bk of shard.bucketKeys) {
  if (!bk.endsWith('|ACTIONABLE')) continue;
  for (const hit of idx.quickHits(bk, 1)) {
    selected.push(hit.value);
    if (selected.length >= limit) break;
  }
  if (selected.length >= limit) break;
}

const sysText =
  'You are a concise engineering triage assistant. For each OpenSpec task, return 1 short line: STATUS_HINT | NEXT_SAFE_READONLY_COMMAND. Do not claim completion or invent files.';

const turns = selected.map((task, i) => {
  const title = String(task.title ?? task.text ?? task.taskText ?? '').replace(/\s+/g, ' ').slice(0, 400);
  const userText = `Change: ${task.change}\nSource: ${task.source}\nTask: ${title}`;
  const segments = [
    {
      ordinal: 0,
      kind: 'SYSTEM',
      packetKey: null,
      evidenceRefs: [],
      contentChecksum: sha256(sysText),
      tokenCount: Math.ceil(sysText.length / 4),
    },
    {
      ordinal: 1,
      kind: 'USER_QUERY',
      packetKey: null,
      evidenceRefs: [],
      contentChecksum: sha256(userText),
      tokenCount: Math.ceil(userText.length / 4),
    },
  ];
  const promptPlan = buildPromptPlanV1({
    requestId: `batch-w${workerId}-t${i}-${sha256(String(task.stableKey ?? task.source ?? i)).slice(0, 10)}`,
    contextManifestChecksum: sha256(`${wb.generatedAt}:${task.change}:${i}`),
    tokenizerRevision: `${expectedModel}-tiktoken`,
    promptTemplateRevision: 'batch-triage-v1',
    instructionRevision: 'proposal-only-v1',
    segments,
    contextLimitTokens: 65536,
    reservedOutputTokens: 160,
    maxInputTokens: 65376,
  });
  return {
    task: { change: task.change, source: task.source, title: title.slice(0, 120) },
    promptPlanChecksum: promptPlan.checksumSha256,
    prompt_plan: promptPlan,
    prompt_segment_content: [
      { ordinal: 0, content: sysText },
      { ordinal: 1, content: userText },
    ],
  };
});

if (dryRun) {
  console.log(
    JSON.stringify(
      {
        schema: 'atlas.batch-openspec-ornith-plan.v1',
        mode: 'DRY_RUN',
        workerId,
        workerCount,
        shardTotalTasks: shard.totalTasks,
        shardChanges: shard.changes.length,
        selected: turns.map((t) => ({ ...t.task, promptPlanChecksum: t.promptPlanChecksum })),
        canonicalAuthority: false,
        datastoreWrites: false,
        writesPerformed: false,
      },
      null,
      2
    )
  );
  process.exit(0);
}

const slotCount = await assertSlotsIdle(baseUrl);
const graph = buildBoundedOrnithSynthesisGraphV1({
  turns: turns.map((t) => ({
    prompt_plan: t.prompt_plan,
    prompt_segment_content: t.prompt_segment_content,
  })),
  baseUrl,
  expectedModel,
});

const result = await graph.invoke({ turn: 0, syntheses: [] });
console.log(
  JSON.stringify(
    {
      schema: 'atlas.batch-openspec-ornith-plan.v1',
      mode: 'LIVE_PROPOSAL_ONLY',
      baseUrl,
      expectedModel,
      slotCount,
      workerId,
      workerCount,
      shardTotalTasks: shard.totalTasks,
      turnsCompleted: result.turn,
      error: result.error ?? null,
      items: turns.map((t, i) => ({
        ...t.task,
        promptPlanChecksum: t.promptPlanChecksum,
        proposal: result.syntheses?.[i] ?? null,
      })),
      canonicalAuthority: false,
      datastoreWrites: false,
      writesPerformed: false,
    },
    null,
    2
  )
);
