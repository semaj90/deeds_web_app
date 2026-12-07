// Read-only check for the EG2 TRT-RTX worker (:18094) and the EG2 table.
// Reports worker health, lease binding and execution-proof fields, plus row counts by representation.
// Writes nothing: no grant, no insert, no worker start or stop.
//
// Run from sveltekit-frontend with DATABASE_URL in the environment:
//   node ../scripts/atlas/eg2-rtx-worker-check-v1.mjs [--worker=http://127.0.0.1:18094]
import pg from 'pg';

const workerUrl = (process.argv.find((a) => a.startsWith('--worker='))?.slice('--worker='.length) ?? 'http://127.0.0.1:18094').replace(/\/+$/, '');

async function checkWorker() {
  let res;
  try {
    res = await fetch(`${workerUrl}/health`, { signal: AbortSignal.timeout(5000) });
  } catch (e) {
    return { reachable: false, error: e.message };
  }
  const j = await res.json().catch(() => ({}));
  return {
    reachable: true,
    httpStatus: res.status,
    status: j.status ?? null,
    executionProofStatus: j.execution_proof_status ?? null,
    gpuExecutionProven: j.gpu_execution_proven ?? null,
    gpuLeaseValid: j.gpu_lease_valid ?? null,
    gpuLeaseId: j.gpu_lease_id ?? null,
    gpuLeaseGeneration: j.gpu_lease_generation ?? null,
    workerInstanceId: j.gpu_worker_instance_id ?? null,
    cutoverEligible: j.cutover_eligible ?? null,
    jitCacheProven: j.jit_cache_proven ?? null,
  };
}

async function checkTable() {
  if (!process.env.DATABASE_URL) return { error: 'DATABASE_URL_NOT_SET' };
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, statement_timeout: 120000 });
  try {
    await pool.query('SET TRANSACTION READ ONLY').catch(() => {});
    const r = await pool.query(
      `SELECT representation_id, model_revision, count(*)::int AS rows, max(created_at) AS last_at
         FROM public.codebase_chunk_eg2_embeddings
        GROUP BY 1, 2 ORDER BY 1, 2`,
    );
    return { rows: r.rows };
  } catch (e) {
    return { error: e.message };
  } finally {
    await pool.end();
  }
}

const report = { worker: await checkWorker(), eg2Table: await checkTable(), writesPerformed: false };
console.log(JSON.stringify(report, null, 2));
