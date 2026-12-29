import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { createLdrSessionV1 } from '../../../sveltekit-frontend/scripts/mcp/ldr-session-v1.mjs';

export async function checkHistory(root, overrides = process.env, fetchImpl = fetch) {
  let local = {};
  try { local = parseEnv(readFileSync(join(root, 'sveltekit-frontend/.env.ldr.local'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const env = overrides.LDR_BASE_URL ? overrides : { ...local, ...overrides };
  if (env.LDR_ENABLED === 'false') return 'DISABLED';
  const baseUrl = (env.LDR_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');
  if (!/^http:\/\/(127\.0\.0\.1|localhost):5000$/.test(baseUrl)) return 'REFUSED_ENDPOINT';
  const deadline = AbortSignal.timeout(6000);
  const session = createLdrSessionV1({ baseUrl, env,
    fetchImpl: (url, init) => fetchImpl(url, { ...init, signal: deadline }) });
  const response = await session('/history/api?limit=1');
  if (!response.ok || !Array.isArray((await response.json()).items)) return 'INVALID_HISTORY';
  return 'HISTORY_READABLE';
}

function checkCaptures(root, fetcher) {
  const folder = join(root, 'docs/.okf/ldr');
  const manifests = process.env.GRAPHIFY_LDR_MANIFESTS?.split(',') ??
    readdirSync(folder).filter(name => /^manifest-[\da-f-]+\.json$/i.test(name)).sort();
  if (manifests.some(name => !/^manifest-[\da-f-]+\.json$/i.test(name))) throw Error('INVALID_MANIFEST_PATH');
  if (!manifests.length || manifests.length > 32) return { status: 'MANIFEST_SELECTION_REQUIRED' };
  const args = ['scripts/docs-atlas/prepare-ldr-vector-corpus.py', '--fetcher', fetcher,
    ...manifests.flatMap(name => ['--manifest', 'docs/.okf/ldr/' + name])];
  const windows = process.platform === 'win32';
  const result = JSON.parse(execFileSync(windows ? 'py' : 'python3', windows ? ['-3.13', ...args] : args,
    { cwd:root, timeout:15000, windowsHide:true, encoding:'utf8', stdio:['ignore','pipe','pipe'] }));
  if (result.fetcher !== fetcher || result.canonicalAuthority !== false || result.postgresWrites !== false ||
      result.qdrantWrites !== false || result.localArtifactsWritten !== false || result.embedding.status !== 'NOT_REQUESTED' ||
      !result.sourceCount || !result.chunkCount) throw Error('INVALID_STAGING');
  return { status:'VERIFIED_LOCAL', manifests, sources:result.sourceChecksums, chunks:result.chunkCount };
}

export async function checkDailyLdr(root) {
  const history = await checkHistory(root).catch(()=> 'UNAVAILABLE');
  const captures = {};
  for (const fetcher of ['FIRECRAWL_V2','BEAUTIFULSOUP_HTTP']) {
    try { captures[fetcher] = checkCaptures(root, fetcher); }
    catch { captures[fetcher] = { status:'STAGING_FAILED' }; }
  }
  const ready = history === 'HISTORY_READABLE' && Object.values(captures).every(c=>c.status==='VERIFIED_LOCAL');
  return { schema:'atlas.graphify.ldr-preflight.v1', observedAt:new Date().toISOString(),
    status:ready?'HISTORY_AND_CAPTURES_CHECKED':'DEGRADED', history, captures,
    canonicalAuthority:false, datastoreWrites:false, embeddingsRequested:false, projectionAuthorized:false };
}
