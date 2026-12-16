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
  const lineageRepo = process.argv.find(arg => arg.startsWith('--lineage-repo='))?.slice(15);
  const lineage = lineageRepo ? await (await import(
    '../../sveltekit-frontend/src/lib/server/atlas/identity/retrieved-chunk-lineage-reader-v1.js'
  )).readRetrievedChunkLineageV1(result.packets.flatMap(p =>
    p.source_ref && p.source_revision && p.workspace_revision ? [{
      chunkRowId: p.chunk_id, sourceRef: p.source_ref,
      sourceRevision: p.source_revision, workspaceRevision: p.workspace_revision,
    }] : []), lineageRepo) : null;
  const graphRevision = process.argv.find(arg => arg.startsWith('--graph-revision='))?.slice(17);
  if (graphRevision && !lineageRepo) throw new Error('GRAPH_REPLAY_REQUIRES_LINEAGE_REPO');
  let graphReadback: { status: string; requested: number; matched: number; proposalChecksums: string[] } | null = null;
  if (graphRevision && lineage) {
    const qualified = lineage.filter(row => row.status === 'CHUNK_REVISION_QUALIFIED');
    const workspaces = new Set(qualified.map(row => row.workspaceRevision));
    if (workspaces.size > 1) throw new Error('GRAPH_REPLAY_MIXED_WORKSPACES');
    const { createQualifiedFeatureTileEvidenceReaderV1 } = await import(
      '../../sveltekit-frontend/src/lib/server/atlas/retrieval/qualified-feature-tile-evidence-reader-v1.js');
    const evidence = qualified.length ? await createQualifiedFeatureTileEvidenceReaderV1({ lineageRepositoryId: lineageRepo })({
      requestId: 'readonly-lexical-graph-replay', workspaceRevision: qualified[0]!.workspaceRevision,
      graphRevision, snapshotChecksum: hash(JSON.stringify(qualified.map(row => [row.chunkRowId, row.sourceRevision]))),
      identities: qualified.map(row => ({ canonicalId: row.chunkRowId, packetKey: row.chunkRowId,
        chunkRowId: row.chunkRowId, sourceRef: row.sourceRef, sourceRevision: row.sourceRevision })),
    }) : null;
    graphReadback = { status: evidence?.naryProposals.length ? 'QUALIFIED_PROPOSALS_OBSERVED' : 'NO_QUALIFIED_NARY_PROPOSALS',
      requested: qualified.length, matched: evidence?.naryProposals.length ?? 0,
      proposalChecksums: evidence?.naryProposals.map(p => p.proposalChecksum).sort() ?? [] };
  }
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
    graphReadback,
    lineageReadback: lineage?.map(row => ({ chunkRowId: row.chunkRowId, status: row.status,
      ...('packetKey' in row ? { canonicalPacketKey: row.packetKey } : {}) })) ?? null,
    lexicalFeatureCoverage: {
      present: result.packets.filter(p => p.lexical !== undefined).length,
      returned: result.packets.length,
      sources: result.packets.map(p => p.retrieval_source ?? null),
    },
    candidates: result.packets.map(p => ({
      packetKey: p.packet_key, sourceRef: p.source_ref, sourceRevision: p.source_revision,
      workspaceRevision: p.workspace_revision,
    })),
    productionAdmission: false, writesAuthorized: false,
    limitations: ['No actor grant or independently admitted workspace supplied', 'No graph, dense or model reranking executed'],
  };
  const output = resolve(process.argv.find(arg => arg.startsWith('--out='))?.slice(6) ??
    '.tmp/review/goal-search-runtime-lexical-readonly-v1.json');
  mkdirSync(resolve('.tmp/review'), { recursive: true });
  writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: report.status, counts: report.counts, latencyMs: report.latencyMs, output }, null, 2));
} finally {
  await closeConnections();
}
