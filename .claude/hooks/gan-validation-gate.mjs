#!/usr/bin/env node
// gan-validation-gate.mjs — Claude Code PostToolUse hook (Edit | Write).
//
// When a status artifact changes (an OpenSpec tasks.md or a docs/reports file), inject a reminder to run the
// existing `gan-validation` skill (.agents/skills/gan-validation/SKILL.md) before any item is marked done.
// Advisory only: it never blocks the tool call and never edits files.
//
// Rule it enforces: CREATED != WIRED != PROVEN != DONE and DESCRIPTOR_VALIDATED != FIXTURE_PROVEN != LIVE_PROVEN.

import { readFileSync } from 'node:fs';

let payload;
try { payload = JSON.parse(readFileSync(0, 'utf8')); }
catch { process.exit(0); }

const filePath = String(payload?.tool_input?.file_path ?? '').replace(/\\/g, '/');
const editedText = [
  payload?.tool_input?.content,
  payload?.tool_input?.new_string,
].filter((value) => typeof value === 'string').join('\n');
const checkedCompletionClaim = /^\s*[-*+]\s*\[x\]\s+.+$/im.test(editedText);
const isStatusArtifact =
  /\/openspec\/changes\/[^/]+\/tasks\.md$/.test(filePath) ||
  /\/docs\/reports\/[^/]+\.(md|json)$/.test(filePath);

if (!isStatusArtifact) process.exit(0);

const reminder = [
  `GAN validation gate: ${filePath} changed.`,
  checkedCompletionClaim
    ? 'UNSUPPORTED_COMPLETION_CLAIM: A newly edited [x] line is not completion evidence. Keep it open unless independent, revision-bound source readback and trusted execution receipts support DONE.'
    : 'Completion status remains advisory; references and passing fixtures do not establish independent proof.',
  'Before marking any item DONE or checking it [x], run the gan-validation skill:',
  '  CREATED != WIRED != PROVEN != DONE',
  '  DESCRIPTOR_VALIDATED != FIXTURE_PROVEN != LIVE_PROVEN',
  'Requirements:',
  '  1. Resolve canonical task identity, current task revision, workspace revision, and authenticated actor.',
  '  2. Require actual representation buffers and revision-bound KMeans/SOM assignments (0 is valid; invented fallbacks are forbidden).',
  '  3. Verify independent TaskAttemptReceiptV1 (receipt-store.ts) and source-byte readback — caller-supplied Vitest events are not independent proof.',
  '  4. Cite exact command, exact output, report path, and task ID (change#Lnn). Leave open if no live evidence exists.',
].join('\n');

process.stdout.write(JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: reminder },
}));
