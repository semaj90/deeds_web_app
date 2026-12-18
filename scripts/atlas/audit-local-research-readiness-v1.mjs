import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const output = process.argv[2];
if (!output || !/^\.tmp\/review\/[a-zA-Z0-9._-]+\.json$/.test(output)) throw Error('SCRATCH_OUTPUT_REQUIRED');
const hash = data => createHash('sha256').update(data).digest('hex');
const names = ['ldr-local-deep-research-1', 'legal-ai-searxng', 'legal-ai-postgres',
  'legal-ai-qdrant', 'atlas-gemma2-onnx-embed', 'legal-ai-go-retrieval'];
const containers = names.map(name => {
  try {
    const d = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8', timeout: 10000 }))[0];
    return { name, state: d.State.Status, health: d.State.Health?.Status ?? null, imageId: d.Image,
      imageRef: d.Config.Image, networks: Object.keys(d.NetworkSettings.Networks ?? {}),
      volumes: (d.Mounts ?? []).filter(m => m.Type === 'volume').map(m => ({ name: m.Name, destination: m.Destination })) };
  } catch { return { name, state: 'INSPECTION_UNAVAILABLE' }; }
});
const probes = [];
for (const [name, url] of [
  ['searxng-json', 'http://127.0.0.1:8889/search?q=DSPy%203.5.0&format=json'],
  ['postgres-via-container', null], ['qdrant', 'http://127.0.0.1:6333/'],
  ['eg2-cpu', 'http://127.0.0.1:8094/health'], ['eg2-rtx', 'http://127.0.0.1:18094/health'],
  ['go-retrieval', 'http://127.0.0.1:8100/health'], ['llama', 'http://127.0.0.1:8090/props'],
  ['trace', 'http://127.0.0.1:8788/health']]) {
  if (!url) {
    const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
      connectionTimeoutMillis: 5000, statement_timeout: 5000 });
    try {
      await client.connect();
      await client.query('BEGIN READ ONLY');
      const { rows } = await client.query("SELECT current_database() AS database, current_setting('server_version') AS version, current_setting('transaction_read_only') AS read_only");
      probes.push({ name: 'postgres-authenticated', ...rows[0] });
      await client.query('ROLLBACK');
    } catch { probes.push({ name: 'postgres-authenticated', status: 'CONNECTION_OR_QUERY_FAILED' }); }
    finally { await client.end().catch(() => {}); }
    continue;
  }
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const body = await response.json();
    probes.push({ name, httpStatus: response.status, json: true,
      ...(name === 'searxng-json' ? { resultCount: Array.isArray(body.results) ? body.results.length : null } : {}),
      ...(name === 'go-retrieval' ? { readinessState: body.readiness_state, eg2State: body.eg2_search?.status ?? null } : {}),
      ...(name === 'eg2-cpu' ? { status: body.status, artifactManifest: body.artifact_manifest_sha256 ?? null } : {}),
      ...(name === 'llama' ? { modelAlias: body.model_alias ?? null } : {}) });
  } catch { probes.push({ name, status: 'UNREACHABLE_OR_INVALID_JSON' }); }
}
const versionSource = readFileSync('tools/agentic-research/src/local-deep-research/src/local_deep_research/__version__.py');
const receipt = { schema: 'atlas.local-research-readiness.v1', observedAt: new Date().toISOString(),
  containers, probes, ldrVersionSourceSha256: hash(versionSource),
  ldrApplicationConnectivity: 'UNAVAILABLE_WHILE_STOPPED', serviceLifecycleChanged: false, datastoreWrites: false };
writeFileSync(output, JSON.stringify(receipt, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ containers: containers.map(c => [c.name, c.state]), probes }));
