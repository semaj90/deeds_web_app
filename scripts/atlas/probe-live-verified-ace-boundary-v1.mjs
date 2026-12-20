import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { probeVerifiedAceStreamV1 } from './lib/verified-ace-stream-probe-v1.mjs';

const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
// Public read-only health and unauthenticated local protocol probe. No credentials or writes to stores.
const request = async (url, init = {}) => fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000) });
const capture = async fn => { try { return await fn(); } catch (e) { return { status: 'UNAVAILABLE', reason: e.message }; } };
const go = await capture(async () => {
  const response = await request('http://127.0.0.1:8100/health');
  const h = await response.json();
  return { httpStatus: response.status, status: h.status, readiness: h.readiness_state,
    codebaseReady: h.codebase_search?.ready ?? null, reason: h.codebase_search?.reason ?? null,
    databaseIdentityVerified: h.runtime_identity?.database_identity_verified ?? false };
});
const frontend = await capture(async () => probeVerifiedAceStreamV1(await request('http://127.0.0.1:5173/api/ace/stream', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'pgvector HNSW' }),
})));
const model = await capture(async () => {
  const response = await request('http://127.0.0.1:8090/props'); const p = await response.json();
  return { httpStatus: response.status, modelAlias: p.model_alias ?? null, slots: p.total_slots ?? null };
});
const report = { schema: 'atlas.live-verified-ace-boundary-probe.v1', go, frontend, model,
  authenticatedReplayProven: false, canonicalAuthority: false, writesPerformed: false };
const bytes = JSON.stringify(report, null, 2) + '\n';
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: createHash('sha256').update(bytes).digest('hex'), ...report }));
