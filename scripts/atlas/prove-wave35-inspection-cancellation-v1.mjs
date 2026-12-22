import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { withReadOnlyInspectionTransaction } from '../../sveltekit-frontend/src/mcp/db-inspection-tools.ts';

const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1 });
const controller = new AbortController();
let started;
const ready = new Promise(resolve => { started = resolve; });
let observedError = null;
const begin = Date.now();
try {
  const operation = withReadOnlyInspectionTransaction(pool, async client => {
    const pending = client.query('SELECT pg_sleep(5)');
    started();
    return pending;
  }, controller.signal);
  await Promise.race([ready, operation]);
  await new Promise(resolve => setTimeout(resolve, 150));
  controller.abort();
  try { await operation; } catch (error) { observedError = { name: error.name, code: error.code ?? null }; }
  const elapsedMs = Date.now() - begin;
  const result = await pool.query('SELECT 1 AS healthy');
  const receipt = { schema: 'wave35.inspection-cancellation.v1', readOnly: true,
    ownSessionOnly: true, observedError, elapsedMs, poolHealthy: result.rows[0]?.healthy === 1,
    status: observedError?.code === '57014' && elapsedMs < 5000 ? 'LIVE_CANCEL_PROVEN' : 'NOT_PROVEN',
    persistentWrites: 0 };
  const body = JSON.stringify(receipt, null, 2) + '\n';
  writeFileSync('.tmp/review/wave35-inspection-cancellation-v1.json', body);
  console.log(receipt.status, createHash('sha256').update(body).digest('hex'));
  if (receipt.status !== 'LIVE_CANCEL_PROVEN') process.exitCode = 1;
} finally { await pool.end(); }
