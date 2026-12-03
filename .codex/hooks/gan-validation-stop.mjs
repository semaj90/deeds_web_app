#!/usr/bin/env node
/**
 * Codex Stop hook: advisory GAN completion check.
 * It never blocks the turn, changes OpenSpec state, or authorizes a write.
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const completionClaim = /\b(?:done|complete(?:d)?|proven|production[- ]ready)\b|\b100\s*%/i;

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function readEvent() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function main() {
  let event;
  try {
    event = await readEvent();
  } catch {
    emit({});
    return;
  }

  const message = typeof event?.last_assistant_message === 'string'
    ? event.last_assistant_message
    : '';
  if (!completionClaim.test(message)) {
    emit({});
    return;
  }

  const census = spawnSync(process.execPath, ['scripts/atlas/gan-validation-hook.mjs'], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 7000,
    windowsHide: true,
    maxBuffer: 1024 * 1024
  });

  let censusStatus = 'CENSUS_UNAVAILABLE';
  let censusCounts = null;
  if (census.status === 0) {
    try {
      const report = JSON.parse(census.stdout);
      censusStatus = report.status ?? censusStatus;
      censusCounts = report.census ?? null;
    } catch {
      // A malformed or changed reporter is diagnostic failure, not proof.
    }
  }

  emit({
    systemMessage: [
      `GAN completion audit is advisory: ${censusStatus}.`,
      censusCounts ? `OpenSpec checkbox census: ${JSON.stringify(censusCounts)}.` : null,
      'Before claiming DONE or production readiness, verify the specific task’s scope, revision-bound source evidence, independent readback, and acceptance. The census is not task-specific proof; this hook never changes task state or authorizes writes.'
    ].filter(Boolean).join(' ')
  });
}

await main();
