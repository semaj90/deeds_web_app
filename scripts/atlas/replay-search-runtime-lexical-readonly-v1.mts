import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadRuntimeEnv } from '../../sveltekit-frontend/src/lib/server/config/load-runtime-env.js';

loadRuntimeEnv({ cwd: process.cwd(), mode: 'development' });
const { createSearchRuntime } = await import('../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.js');
const { closeConnections } = await import('../../sveltekit-frontend/src/lib/server/db/client.js');
const query = process.argv.find(arg => arg.startsWith('--query='))?.slice(8) ?? 'IngestionJobStatus';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const runtime = createSearchRuntime({ readOnly: true, lexicalOnly: true });
try {
  const result = await runtime.search({ text: query, topK: 5 });
  const report = {
    schema: 'atlas.search-runtime-lexical-readonly-replay.v1',
    head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    querySha256: hash(query), readOnly: result.provenance.readOnly,
    status: result.packets.length ? 'LEXICAL_RESULTS_OBSERVED_UNADMITTED' : 'NO_HYDRATED_RESULTS',
    counts: {
      retrieved: result.metadata.candidatesRetrieved, fused: result.metadata.candidatesFused,
      scored: result.metadata.candidatesScored, reranked: result.metadata.candidatesReranked,
      returned: result.packets.length,
    },
    latencyMs: result.metadata.durationMs, stages: result.metadata.stages,
    sources: result.provenance.retrievalSources,
    laneReceipts: result.proof?.laneReceipts ?? [],
    hydration: {
      canonicalJoinedCount: result.proof?.canonicalJoinedCount ?? null,
      canonicalJoinMissingCount: result.proof?.canonicalJoinMissingCount ?? null,
      validationReasons: result.proof?.validationReasons ?? {},
    },
    modelRerankerUsed: result.provenance.rerankerUsed,
    candidates: result.packets.map(p => ({
      packetKey: p.packet_key, sourceRef: p.source_ref, sourceRevision: p.source_revision,
      workspaceRevision: p.workspace_revision,
    })),
    productionAdmission: false, writesAuthorized: false,
    limitations: ['No actor grant or independently admitted workspace supplied', 'No graph, dense or model reranking executed'],
  };
  const output = resolve('.tmp/review/goal-search-runtime-lexical-readonly-v1.json');
  mkdirSync(resolve('.tmp/review'), { recursive: true });
  writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: report.status, counts: report.counts, latencyMs: report.latencyMs, output }, null, 2));
} finally {
  await closeConnections();
}
