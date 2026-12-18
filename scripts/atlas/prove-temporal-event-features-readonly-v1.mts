import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { inspectTemporalIdentityFieldsV1, inspectOpenCodeDiagnosticReceiptV1, classifyTemporalRecoveryV1 } from './lib/temporal-identity-diagnostics-v1.mjs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { compileTemporalEventFeaturesV1 } from '../../packages/parent-atlas/src/core/temporal-event-feature-compiler-v1.js';

const require = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url));
const { Client } = require('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only, version() AS version")).rows[0];
  const counts = (await db.query(`SELECT count(*)::int AS events, count(DISTINCT execution_key)::int AS executions
    FROM public.atlas_agent_action_events`)).rows[0];
  const groups = (await db.query(`SELECT execution_key, workflow_id, workflow_revision, action_id
    FROM public.atlas_agent_action_events GROUP BY execution_key, workflow_id, workflow_revision, action_id
    ORDER BY count(*) DESC, execution_key LIMIT 32`)).rows;
  const results = [];
  for (const group of groups) {
    const rows = (await db.query(`SELECT event_id, event_checksum, ledger_sequence, event_json, producer_revision FROM public.atlas_agent_action_events
      WHERE execution_key=$1 AND workflow_id=$2 AND workflow_revision=$3 AND action_id=$4
      ORDER BY ledger_sequence LIMIT 256`, [group.execution_key, group.workflow_id, group.workflow_revision, group.action_id])).rows;
    const diagnostics = {
      rowsRead: rows.length,
      missingEventIdentity: rows.filter(r => typeof r.event_json?.event_id !== 'string').length,
      missingEventChecksum: rows.filter(r => typeof r.event_json?.event_checksum !== 'string').length,
      eventIdMismatch: rows.filter(r => typeof r.event_json?.event_id === 'string' && r.event_json.event_id !== r.event_id).length,
      checksumMismatch: rows.filter(r => typeof r.event_json?.event_checksum === 'string' && r.event_json.event_checksum !== r.event_checksum).length,
    };
    const fieldDiagnostics = rows.map(inspectTemporalIdentityFieldsV1);
    const legacyDiagnostics = rows.map(inspectOpenCodeDiagnosticReceiptV1);
    const recoveryDispositions = rows.map(classifyTemporalRecoveryV1);
    try {
      if (Object.entries(diagnostics).some(([key, value]) => key !== 'rowsRead' && value > 0)) throw new Error('COLUMN_IDENTITY_MISMATCH');
      const cutoff = Math.max(...rows.map(r => Number(r.event_json.ledger_sequence)));
      const compiled = compileTemporalEventFeaturesV1(rows.map(r => r.event_json), cutoff);
      results.push({ executionKey: group.execution_key, workflowId: group.workflow_id, workflowRevision: group.workflow_revision, actionId: group.action_id, diagnostics, fieldDiagnostics, legacyDiagnostics, recoveryDispositions, status: 'COMPILED', count: compiled.observations.length,
        featureRevision: compiled.featureRevision, checksum: compiled.checksum });
    } catch (error) {
      results.push({ executionKey: group.execution_key, workflowId: group.workflow_id, workflowRevision: group.workflow_revision, actionId: group.action_id, diagnostics, fieldDiagnostics, legacyDiagnostics, recoveryDispositions, status: 'REJECTED', reason: String(error).slice(0, 180) });
    }
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.temporal-event-feature-readback.v2', identity, counts, sampledGroups: groups.length,
    sampledRows: results.reduce((n, r) => n + r.diagnostics.rowsRead, 0), results,
    trainingEligible: false, writesPerformed: false, limitations: ['Bounded sample; no independently reviewed outcome labels or training permission.'] };
  const output = process.argv[2];
  if (!output || !/^\.tmp\/review\/[a-zA-Z0-9._-]+\.json$/.test(output)) throw new Error('SCRATCH_OUTPUT_REQUIRED');
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ identity, counts, compiled: results.filter(r => r.status === 'COMPILED').length,
    rejected: results.filter(r => r.status === 'REJECTED').length, output }));
} catch (error) {
  await db.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await db.end();
}
