#!/usr/bin/env tsx
/**
 * Read-only Graphify new-capture preflight checker (v1).
 *
 * Status: PROPOSAL_ONLY, NOT an admitted workspace revision, no database/cache/graph/GPU writes.
 * Independently verifies full source-byte readback via `validateSnapshot` (no `digestCachePath`).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { assessFreshSnapshotDeltaGateV1 } from './lib/fresh-snapshot-delta-gate-v1.mjs';
import { validateSnapshot } from './lib/workspace-snapshot-capture-v1.mts';

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function intArg(flag: string): number | undefined {
  const raw = argValue(flag);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`INVALID_INTEGER_ARG:${flag}=${raw}`);
  }
  return n;
}

const beforePath = argValue('--before');
const afterPath = argValue('--after');
const priorAdmissionPath = argValue('--prior-admission');
const expectedAfterRevision = argValue('--expected-after');
const expectedSources = intArg('--expected-sources');
const expectedAdded = intArg('--expected-added');
const expectedModified = intArg('--expected-modified');
const expectedDeleted = intArg('--expected-deleted');

if (!beforePath || !afterPath || !priorAdmissionPath) {
  console.error(
    JSON.stringify(
      {
        status: 'BLOCKED',
        error: 'MISSING_REQUIRED_ARGS:--before --after --prior-admission',
        admissionAuthority: false,
        writesPerformed: false,
      },
      null,
      2,
    ),
  );
  process.exit(2);
}

const beforeAbs = path.resolve(beforePath);
const afterAbs = path.resolve(afterPath);
const priorAbs = path.resolve(priorAdmissionPath);

const beforeBytes = readFileSync(beforeAbs);
const beforeManifestSha256 = `sha256:${createHash('sha256').update(beforeBytes).digest('hex')}`;
const beforeSnapshot = JSON.parse(beforeBytes.toString('utf8'));
const afterSnapshot = JSON.parse(readFileSync(afterAbs, 'utf8'));
const priorAdmissionReceipt = JSON.parse(readFileSync(priorAbs, 'utf8'));

// Independent full source-byte readback (no digestCachePath passed).
const afterReadbackValidation = validateSnapshot(afterSnapshot);

const assessment = assessFreshSnapshotDeltaGateV1({
  beforeSnapshot,
  afterSnapshot,
  beforeManifestSha256,
  priorAdmissionReceipt,
  afterReadbackValidation,
  expectedAfterRevision,
  expectedSources,
  expectedAdded,
  expectedModified,
  expectedDeleted,
});

console.log(JSON.stringify(assessment, null, 2));
if (assessment.status !== 'READY_FOR_SEPARATE_ADMISSION_STEPS') {
  process.exit(1);
}
