#!/usr/bin/env node
/**
 * Promote staged daily Graphify output (see lib/daily-staged-output-v1.mjs). Dry run by default.
 *
 *   node scripts/atlas/promote-daily-staged-output-v1.mjs --run-id=<id> [--representation=<id>] [--step=<step>[,<step>]]
 *   ATLAS_DAILY_PROMOTION_AUTHORIZED=<id> node scripts/atlas/promote-daily-staged-output-v1.mjs --run-id=<id> --representation=<id> --apply
 *
 * --apply needs a canonical projection audit from the last few minutes with all 11 checks passing for the
 * staged workspace revision. The operator override for the daily gate is deliberately not honoured here.
 * Declaring a representation only refuses output staged from or for another one; it does not relax those checks.
 *
 * PostgreSQL steps are one transaction each: any changed pre-image, bad digest or bad readback rolls back.
 * Qdrant has no transactions. Every pre-image is checked before the first write and again per batch, each
 * outcome is journalled, and a run that stops part-way is reported PARTIAL. Re-running it resumes: rows that
 * already hold the staged value are counted as alreadyApplied and not written again. Steps that were already
 * promoted are refused, so name the remaining ones with --step.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeCanonicalProjectionAdmissionV1 } from './canonical-projection-admission-summary-v1.mjs';
import { ADMISSION_REUSE_MAX_AGE_MS } from './lib/canonical-projection-admission-override-v1.mjs';
import { stableStringify } from './lib/stable-json.mjs';
import {
  COLLECTION_REPRESENTATIONS, POSTGRES_TARGETS, QDRANT_PROMOTION_STAMP, STAGED_STEPS, createQdrantPayloadClientV1, defaultStagedRoot,
  loadStagedManifestV1, pickPresent, readAdmittedRevisionV1, readPostgresIdentityV1, readPostgresStatesV1,
  readQdrantStatesV1, readStagedBatchesV1, runDirectory, sameValue, stagedCollectionsV1,
} from './lib/daily-staged-output-v1.mjs';

export const AUTHORIZATION_ENV = 'ATLAS_DAILY_PROMOTION_AUTHORIZED';
const SAMPLE = 20;

/** PENDING: still at the pre-image. APPLIED: already at the staged value. CONFLICT: anything else. */
function classify(row, state, store) {
  const values = store === 'qdrant' ? state?.values ?? null : state ?? null;
  if (sameValue(values, row.preImage)) return 'PENDING';
  if (values && sameValue(pickPresent(values, Object.keys(row.newValue)), row.newValue)) return 'APPLIED';
  return 'CONFLICT';
}
const holdsNewValue = (row, state, store) => {
  const values = store === 'qdrant' ? state?.values : state;
  return Boolean(values) && sameValue(pickPresent(values, Object.keys(row.newValue)), row.newValue);
};
const newCounts = () => ({ rows: 0, pending: 0, written: 0, alreadyApplied: 0, conflicts: 0, readbackMatched: 0, readbackMismatched: 0 });
const note = (list, value) => { if (list.length < SAMPLE) list.push(value); };

/** Read-only pass over every row. Also verifies the staged file's digest. */
async function compareStep(staged, read, store) {
  const counts = newCounts();
  const conflictKeys = [];
  for await (const batch of readStagedBatchesV1(staged)) {
    // The representation check relies on the manifest's collection list, so rows must stay inside it.
    const undeclared = store === 'qdrant' && batch.find((row) => !Object.hasOwn(staged.manifest.target.collections ?? {}, row.key.collection));
    if (undeclared) throw new Error(`STAGED_COLLECTION_NOT_DECLARED:${undeclared.key.collection}`);
    const states = await read(batch);
    for (const row of batch) {
      counts.rows += 1;
      const outcome = classify(row, states.get(row.id), store);
      if (outcome === 'PENDING') counts.pending += 1;
      else if (outcome === 'APPLIED') counts.alreadyApplied += 1;
      else { counts.conflicts += 1; note(conflictKeys, row.key); }
    }
  }
  return { counts, conflictKeys };
}

async function verifyStep(staged, read, store, result) {
  result.counts.readbackMatched = 0;
  result.counts.readbackMismatched = 0;
  for await (const batch of readStagedBatchesV1(staged)) {
    const states = await read(batch);
    for (const row of batch) {
      if (holdsNewValue(row, states.get(row.id), store)) result.counts.readbackMatched += 1;
      else { result.counts.readbackMismatched += 1; note(result.mismatchKeys, row.key); }
    }
  }
  return result.counts.readbackMismatched === 0 && result.counts.readbackMatched === staged.manifest.rowCount;
}

async function promotePostgresStep({ staged, client }) {
  const table = staged.manifest.target.table;
  const target = POSTGRES_TARGETS[table];
  const result = { status: 'FAILED', counts: newCounts(), conflictKeys: [], mismatchKeys: [], livePersisted: false };
  const read = (batch, options) => readPostgresStatesV1(client, table, batch.map((row) => row.key), options);
  const write = async (sql, rows) => {
    if (!rows.length) return;
    const { rowCount } = await client.query(sql, [JSON.stringify(rows.map((row) => ({ ...row.newValue, ...row.key })))]);
    if (rowCount !== rows.length) throw Object.assign(new Error('POSTGRES_ROW_COUNT_MISMATCH'), { status: 'CONFLICT' });
  };
  let committing = false;
  await client.query('BEGIN');
  try {
    // The iterator throws on a bad digest, which rolls back everything written below.
    for await (const batch of readStagedBatchesV1(staged)) {
      const before = await read(batch, { lock: true });
      const pending = [];
      for (const row of batch) {
        result.counts.rows += 1;
        const outcome = classify(row, before.get(row.id), 'postgres');
        if (outcome === 'PENDING') pending.push(row);
        else if (outcome === 'APPLIED') result.counts.alreadyApplied += 1;
        else { result.counts.conflicts += 1; note(result.conflictKeys, row.key); }
      }
      if (result.counts.conflicts) throw Object.assign(new Error('PRE_IMAGE_CHANGED'), { status: 'CONFLICT' });
      await write(target.update, pending.filter((row) => row.preImage !== null));
      const inserts = pending.filter((row) => row.preImage === null);
      if (inserts.length && !target.insert) throw new Error(`INSERT_NOT_SUPPORTED:${table}`);
      await write(target.insert, inserts);
      const after = await read(batch);
      for (const row of batch) {
        if (!holdsNewValue(row, after.get(row.id), 'postgres')) {
          result.counts.readbackMismatched += 1;
          note(result.mismatchKeys, row.key);
        }
      }
      if (result.counts.readbackMismatched) throw Object.assign(new Error('READBACK_MISMATCH_BEFORE_COMMIT'), { status: 'READBACK_MISMATCH' });
      result.counts.written += pending.length;
      result.counts.pending += pending.length;
    }
    committing = true;
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* keep the first failure */ }
    // A lost COMMIT reply says nothing about whether the commit happened.
    if (committing) return { ...result, status: 'COMMIT_OUTCOME_UNKNOWN', error: error.message, livePersisted: null };
    return { ...result, counts: { ...result.counts, written: 0 }, status: error.status ?? 'FAILED', error: error.message };
  }
  result.livePersisted = result.counts.written > 0;
  try {
    result.status = await verifyStep(staged, (batch) => read(batch), 'postgres', result) ? 'PROMOTED' : 'READBACK_MISMATCH';
  } catch (error) {
    Object.assign(result, { status: 'READBACK_FAILED', error: error.message });
  }
  return result;
}

async function promoteQdrantStep({ staged, client, journal, promotedAt }) {
  const result = { status: 'FAILED', counts: newCounts(), conflictKeys: [], mismatchKeys: [], livePersisted: false };
  const read = (batch) => readQdrantStatesV1(client, batch);
  let failure = null;
  let uncertain = false;
  try {
    for await (const batch of readStagedBatchesV1(staged, 64)) {
      const before = await read(batch);
      const pending = [];
      for (const row of batch) {
        result.counts.rows += 1;
        const outcome = classify(row, before.get(row.id), 'qdrant');
        if (outcome === 'PENDING') pending.push(row);
        else if (outcome === 'APPLIED') result.counts.alreadyApplied += 1;
        else { result.counts.conflicts += 1; note(result.conflictKeys, row.key); }
      }
      if (result.counts.conflicts) { failure = { status: 'CONFLICT', error: 'PRE_IMAGE_CHANGED' }; break; }
      result.counts.pending += pending.length;
      const attempted = [];
      for (const row of pending) {
        attempted.push(row);
        journal({ key: row.key, outcome: 'ATTEMPTED' });
        try {
          await client.setPayload(row.key.collection, row.key.pointId, { ...row.newValue, [QDRANT_PROMOTION_STAMP]: promotedAt });
        } catch (error) {
          failure = { status: 'FAILED', error: error.message };
          break;
        }
      }
      if (attempted.length) {
        uncertain = true;
        const after = await read(attempted);
        uncertain = false;
        for (const row of attempted) {
          // A request that failed can still have been applied, so only the readback decides.
          const applied = holdsNewValue(row, after.get(row.id), 'qdrant');
          journal({ key: row.key, outcome: applied ? 'CONFIRMED' : 'NOT_CONFIRMED' });
          if (applied) result.counts.written += 1;
          else { note(result.mismatchKeys, row.key); failure ??= { status: 'READBACK_MISMATCH', error: 'QDRANT_READBACK_MISMATCH' }; }
        }
      }
      if (failure) break;
    }
  } catch (error) {
    failure ??= { status: 'FAILED', error: error.message };
  }
  result.livePersisted = uncertain ? null : result.counts.written > 0;
  if (failure) {
    return { ...result, error: failure.error, cause: failure.status, status: result.livePersisted === false ? failure.status : 'PARTIAL' };
  }
  try {
    result.status = await verifyStep(staged, read, 'qdrant', result) ? 'PROMOTED' : 'READBACK_MISMATCH';
  } catch (error) {
    Object.assign(result, { status: 'READBACK_FAILED', error: error.message });
  }
  return result;
}

/** Staged collections that do not hold the declared representation. */
function representationMismatches(manifests, representationId) {
  return manifests.flatMap((manifest) => stagedCollectionsV1(manifest).flatMap((collection) => {
    const held = Object.hasOwn(COLLECTION_REPRESENTATIONS, collection) ? COLLECTION_REPRESENTATIONS[collection] : null;
    if (held === representationId) return [];
    return [`STAGED_REPRESENTATION_${held ? 'MISMATCH' : 'UNKNOWN'}:${manifest.step}:${collection}`];
  }));
}

/** Reasons an apply must not start. Empty means every condition holds. */
export function applyRefusalsV1({ manifests, runId, env, admitted, auditReport, nowMs }) {
  const reasons = [];
  if (env[AUTHORIZATION_ENV] !== runId) reasons.push('AUTHORIZATION_MISSING_OR_FOR_ANOTHER_RUN');
  if (!summarizeCanonicalProjectionAdmissionV1(auditReport).admitted) reasons.push('CANONICAL_PROJECTION_NOT_ADMITTED');
  const ageMs = nowMs - Date.parse(auditReport?.generated_at ?? '');
  if (!(ageMs >= 0 && ageMs <= ADMISSION_REUSE_MAX_AGE_MS)) reasons.push('PROJECTION_AUDIT_NOT_CURRENT');
  if (auditReport?.predicates?.REVISION_QUALIFIED?.admitted_workspace_revision !== admitted.workspaceRevision) {
    reasons.push('PROJECTION_AUDIT_FOR_ANOTHER_REVISION');
  }
  for (const { step, input, scope } of manifests) {
    // A scan cut off by a page or row limit gives incomplete derived values.
    if (scope?.scanComplete === false) reasons.push(`STAGED_SCAN_INCOMPLETE:${step}`);
    if (input?.modifiedAt && !(Date.parse(input.modifiedAt) >= Date.parse(admitted.admittedAt))) reasons.push(`STAGED_INPUT_OLDER_THAN_ADMITTED_REVISION:${step}`);
  }
  return reasons;
}

/**
 * `stores.postgres()` resolves to { client, close }; `stores.qdrant()` returns a payload client.
 * Always writes an exclusive-create receipt in the run directory and returns it.
 */
export async function promoteDailyStagedOutputV1({
  stagedRoot, runId, representationId = null, steps = null, apply = false, env = {}, stores, loadAdmitted, loadAuditReport, now = () => new Date(),
}) {
  const directory = runDirectory(stagedRoot, runId);
  if (!fs.existsSync(directory)) throw new Error(`STAGED_RUN_NOT_FOUND:${runId}`);
  const startedAt = now();
  const stamp = startedAt.toISOString().replace(/[-:.]/g, '');
  const receipt = {
    schema: 'atlas.daily-staged-output-promotion-receipt.v1', runId, mode: apply ? 'APPLY' : 'DRY_RUN',
    startedAt: startedAt.toISOString(), status: 'FAILED', reasons: [], workspaceRevision: null, representationId, steps: {}, livePersisted: false,
  };
  const markerPath = (name) => path.join(directory, `${name}.promoted.json`);
  const finish = (status) => {
    receipt.status = status;
    receipt.finishedAt = now().toISOString();
    let file = path.join(directory, `promotion-${stamp}.${apply ? 'apply' : 'dry-run'}.receipt.json`);
    for (let n = 1; fs.existsSync(file); n += 1) file = file.replace(/(\.\d+)?\.receipt\.json$/, `.${n}.receipt.json`);
    fs.writeFileSync(file, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
    return { ...receipt, receiptPath: file };
  };
  const refuse = (reasons) => { receipt.reasons.push(...reasons); return finish('REFUSED'); };

  const allSteps = Object.keys(STAGED_STEPS);
  const unknown = (steps ?? []).filter((step) => !allSteps.includes(step));
  if (unknown.length) return refuse(unknown.map((step) => `STAGED_STEP_UNKNOWN:${step}`));
  // Without --step, a step that is half-written or never started blocks the run rather than being skipped.
  const selected = allSteps.filter((step) => !steps || steps.includes(step));
  if (!selected.length) return refuse(['STAGED_RUN_EMPTY']);

  let admitted;
  const staged = {};
  try {
    admitted = loadAdmitted();
    for (const step of selected) staged[step] = loadStagedManifestV1({ stagedRoot, runId, step });
  } catch (error) { return refuse([error.message]); }
  receipt.workspaceRevision = admitted.workspaceRevision;
  const manifests = selected.map((step) => staged[step].manifest);
  const blocking = [
    ...manifests.filter((m) => m.workspaceRevision !== admitted.workspaceRevision).map((m) => `STAGED_REVISION_NOT_CURRENT:${m.step}`),
    ...selected.filter((step) => fs.existsSync(markerPath(step))).map((step) => `ALREADY_PROMOTED:${step}`),
    ...(representationId ? representationMismatches(manifests, representationId) : []),
  ];
  let refusals;
  try {
    refusals = applyRefusalsV1({ manifests, runId, env, admitted, auditReport: loadAuditReport(), nowMs: startedAt.getTime() });
  } catch (error) { refusals = [`PROJECTION_AUDIT_UNAVAILABLE:${error.message}`]; }
  if (!representationId && manifests.some((m) => stagedCollectionsV1(m).length)) refusals.push('REPRESENTATION_NOT_DECLARED');
  if (blocking.length) return refuse(blocking);
  if (apply && refusals.length) return refuse(refusals);
  receipt.applyWouldBeRefusedFor = refusals;

  let postgres = null;
  let qdrant = null;
  try {
    if (manifests.some((m) => m.target.store === 'postgres')) postgres = await stores.postgres();
    if (manifests.some((m) => m.target.store === 'qdrant')) qdrant = stores.qdrant();

    // Compare every selected step first, so nothing is written when any of them conflicts.
    if (postgres) await postgres.client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      const identity = postgres && await readPostgresIdentityV1(postgres.client);
      for (const step of selected) {
        const { manifest } = staged[step];
        const { target } = manifest;
        const sameStore = target.store === 'postgres'
          ? target.database === identity.database && target.systemIdentifier === identity.systemIdentifier
          : target.origin === qdrant.origin;
        if (!sameStore) throw new Error(`STAGED_TARGET_STORE_MISMATCH:${step}`);
        const read = target.store === 'postgres'
          ? (batch) => readPostgresStatesV1(postgres.client, target.table, batch.map((row) => row.key))
          : (batch) => readQdrantStatesV1(qdrant, batch);
        const { counts, conflictKeys } = await compareStep(staged[step], read, target.store);
        receipt.steps[step] = {
          status: counts.conflicts ? 'CONFLICT' : 'READY', target, rowCount: manifest.rowCount, sha256: manifest.sha256,
          revisionBinding: manifest.input?.revisionBinding ?? null, scope: manifest.scope, preflight: counts, conflictKeys,
        };
      }
    } finally {
      if (postgres) await postgres.client.query('ROLLBACK');
    }
    const conflicted = selected.filter((step) => receipt.steps[step].status === 'CONFLICT');
    if (conflicted.length) {
      receipt.reasons.push(...conflicted.map((step) => `PRE_IMAGE_CHANGED:${step}`));
      return finish('CONFLICT');
    }
    if (!apply) return finish('DRY_RUN_READY');

    for (const step of selected) {
      if (loadAdmitted().workspaceRevision !== admitted.workspaceRevision) {
        receipt.reasons.push(`ADMITTED_REVISION_CHANGED_BEFORE:${step}`);
        return finish(receipt.livePersisted ? 'PARTIAL' : 'REFUSED');
      }
      let result;
      if (staged[step].manifest.target.store === 'postgres') {
        result = await promotePostgresStep({ staged: staged[step], client: postgres.client });
      } else {
        const journalPath = path.join(directory, `promotion-${stamp}.${step}.journal.ndjson`);
        const fd = fs.openSync(journalPath, 'wx');
        receipt.steps[step].journal = path.basename(journalPath);
        try {
          result = await promoteQdrantStep({
            staged: staged[step], client: qdrant, promotedAt: startedAt.toISOString(),
            journal: (entry) => fs.writeSync(fd, `${stableStringify(entry)}\n`),
          });
        } finally { fs.closeSync(fd); }
      }
      Object.assign(receipt.steps[step], result);
      if (result.livePersisted !== false) receipt.livePersisted = receipt.livePersisted === null ? null : result.livePersisted;
      if (result.status !== 'PROMOTED') {
        receipt.reasons.push(`${result.status}:${step}${result.error ? `:${result.error}` : ''}`);
        const earlier = selected.some((other) => other !== step && receipt.steps[other].status === 'PROMOTED');
        return finish(earlier ? 'PARTIAL' : result.status);
      }
      fs.writeFileSync(markerPath(step), `${JSON.stringify({
        schema: 'atlas.daily-staged-step-promoted.v1', runId, step, workspaceRevision: admitted.workspaceRevision,
        sha256: staged[step].manifest.sha256, rowCount: staged[step].manifest.rowCount, promotedAt: now().toISOString(), counts: result.counts,
      }, null, 2)}\n`, { flag: 'wx' });
    }
    // The run is promoted only when all three steps are; a subset is reported as such.
    if (!allSteps.every((step) => fs.existsSync(markerPath(step)))) return finish('STEPS_PROMOTED');
    fs.writeFileSync(markerPath('run'), `${JSON.stringify({
      schema: 'atlas.daily-staged-run-promoted.v1', runId, state: 'PROMOTED', workspaceRevision: admitted.workspaceRevision,
      steps: allSteps, promotedAt: now().toISOString(),
    }, null, 2)}\n`, { flag: 'wx' });
    return finish('PROMOTED');
  } catch (error) {
    receipt.reasons.push(error.message);
    return finish(receipt.livePersisted === false ? 'FAILED' : 'PARTIAL');
  } finally {
    await postgres?.close();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const value = (name) => argv.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
  const unknown = argv.filter((arg) => arg !== '--apply' && !/^--(run-id|step|representation)=/.test(arg));
  const runId = value('--run-id') ?? process.env.ATLAS_DAILY_RUN_ID;
  if (unknown.length || !runId) {
    console.error(`Usage: promote-daily-staged-output-v1.mjs --run-id=<id> [--representation=<id>] [--step=${Object.keys(STAGED_STEPS).join(',')}] [--apply]`);
    process.exitCode = 2;
    return;
  }
  const { default: pg } = await import('pg');
  const { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } = await import('./connection-config.mjs');
  const env = loadRepoEnv(process.env);
  const receipt = await promoteDailyStagedOutputV1({
    stagedRoot: defaultStagedRoot(REPO_ROOT), runId, representationId: value('--representation') || null, steps: value('--step')?.split(',') ?? null,
    apply: argv.includes('--apply'), env: process.env,
    loadAdmitted: () => readAdmittedRevisionV1(REPO_ROOT),
    loadAuditReport: () => JSON.parse(fs.readFileSync(
      path.join(REPO_ROOT, 'docs', 'reports', `atlas-canonical-projection-fabric-audit-${new Date().toISOString().slice(0, 10)}.json`), 'utf8')),
    stores: {
      async postgres() {
        const client = new pg.Client({ connectionString: resolveDatabaseUrl(env) });
        client.on('error', () => {}); // a lost connection surfaces as a failed query, so a receipt is still written
        await client.connect();
        return { client, close: () => client.end() };
      },
      qdrant: () => createQdrantPayloadClientV1({ url: env.QDRANT_URL ?? 'http://127.0.0.1:6333' }),
    },
  });
  console.log(JSON.stringify(receipt, null, 2));
  if (!['DRY_RUN_READY', 'STEPS_PROMOTED', 'PROMOTED'].includes(receipt.status)) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(`[promote-daily-staged-output] ${error.message}`); process.exitCode = 1; });
}
