import pg from 'pg';
import { bindFusedPromptEvidenceV1 } from './lib/fused-prompt-evidence-binding-v1.mjs';
import { selectMatchingCodeWorkspaceV1 } from './lib/mixed-workspace-selection-v1.mjs';
import { assessReadonlyRankCoverageV1, bindQualifiedRankProjectionV1 } from './lib/qualified-rank-projection-binding-v1.mjs';
import { bindMixedStructuralObservationV1 } from './lib/mixed-structural-observation-v1.mjs';
import { observeMixedCompilerReferencesV1 } from './lib/mixed-compiler-reference-observation-v1.mjs';
import { extractQualifiedSymbolQueryTermsV1, resolveUniqueQualifiedSymbolHitV1, resolveQualifiedSymbolAnchorV1 } from './lib/qualified-exact-symbol-hit-v1.mjs';
import { mergeSymbolNominationsV1, symbolNominationTermsV1, orderQualifiedNominationsV1 } from './lib/merge-symbol-nominations-v1.mjs';
import { readPinnedGoBm25ResponseV1 } from './lib/pinned-go-bm25-response-v1.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { loadTaskTriageCorpusV1 } from './lib/openspec-task-triage-shards-v1.mjs';
import { readbackCurrentTaskCardsV1 } from './lib/readback-current-task-cards-v1.mjs';
import { bindOpenSpecTaxonomyCardsV1, bindOpenSpecSemanticClustersV1, bindOpenSpecStructuralCanaryV1, bindOpenSpecHypergraphCanaryV1 } from './lib/openspec-taxonomy-card-binding-v1.mjs';
import { buildOpenSpecGraphRecommendationsV1 } from './lib/openspec-graph-recommendation-v1.mjs';
import { taskBlock } from './lib/wfu-metadata.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
import { searchDocCorpus } from '../../sveltekit-frontend/src/lib/server/atlas/docs/doc-intelligence-read-model.js';
import { readVerifiedCanonicalDocChunksV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-citation-readback-v1.js';
import { buildExternalDocLexicalOrdinalMapV1, buildExternalDocCandidateOrdinalMapV1, buildExternalDocContextManifestFromFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-context-manifest-v1.js';
import { materializeCandidateFeatureSnapshot, candidateFeatureSnapshotOrdinalMapBindingErrorV1, type CandidateFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-snapshot-v1.js';
import { buildExternalDocLexicalFeatureSnapshotV1, buildExternalDocDenseFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-snapshot-v1.js';
import { materializeOpenSpecTaskOrdinalMapV1, materializeCandidateOrdinalMap } from '../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.js';
import { materializeCandidateFacetBitsetsV1, type CandidateFacetObservationV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-facet-bitsets-v1.js';
import { buildSearchRuntimeUniverseSelectedCandidateSetV1, verifySearchRuntimeUniverseSelectedCandidateSetV1 } from '../../sveltekit-frontend/src/lib/server/atlas/retrieval/search-runtime-selected-candidate-set-v1.js';
import { resolveCurrentOpenSpecTaskBindingV1 } from '../../sveltekit-frontend/src/lib/server/atlas/openspec-board/task-receipt-view-v1.js';
import { buildCrossCorpusContextManifestV1 } from '../../sveltekit-frontend/src/lib/server/atlas/retrieval/cross-corpus-context-manifest-v1.js';
import { verifyContextManifestV2Selection } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { countLlama8090TokensV1, selectAndValidatePromptWithTokenizerV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.js';
import { normalizeLlamaServerBaseUrlV1, resolveLoadedLlamaModel } from '../../sveltekit-frontend/src/lib/server/ai/llama-server-model-resolver.js';
import { readSerializedChatTokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/serialized-chat-token-readback-v1.js';
import { DEFAULT_RESERVED_OUTPUT_TOKENS, LLAMA_SERVER_CONTEXT_LIMIT_TOKENS } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/prompt-plan-v1.js';
import { bindExternalDocEg2CanaryV1, readExternalDocEg2CanaryQueryBindingV1 } from './lib/external-doc-eg2-canary-binding-v1.mjs';
import { assessExternalDocRuntimeVersionV1 } from './lib/external-doc-runtime-version-binding-v1.mjs';
import { observeMixedCodeEg2V1 } from './lib/mixed-code-eg2-diagnostic-v1.mjs';
import { spanChecksumOf } from '../../sveltekit-frontend/src/lib/server/atlas/execution/topk-evidence-fetch-v1.js';
import type { PromptPlanSegmentV1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/prompt-plan-v1.js';
import { buildManifestBoundPromptPlanV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/context-manifest-prompt-plan-v1.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';
import { readExternalDocFrozenUniverseV1 } from './lib/external-doc-frozen-universe-v1.mjs';
import { bindExternalDocFtsScoreV1 } from './lib/external-doc-fts-score-binding-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1, spanWithinRecordedLinesV1 } from './lib/chunk-source-span-v1.mjs';

const query = process.argv.find(arg => arg.startsWith('--query='))?.slice(8) ?? 'pgvector HNSW';
// Reject mismatched pinned responses before any database or worker calls.
const earlyGoBm25Path = process.argv.find(arg => arg.startsWith('--go-bm25-response='))?.slice('--go-bm25-response='.length);
const earlyGoBm25Sha = process.argv.find(arg => arg.startsWith('--go-bm25-sha256='))?.slice('--go-bm25-sha256='.length);
if (Boolean(earlyGoBm25Path) !== Boolean(earlyGoBm25Sha)) throw Error('GO_BM25_PIN_REQUIRED');
if (earlyGoBm25Path && earlyGoBm25Sha) {
  if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(earlyGoBm25Path) || !/^[a-f0-9]{64}$/.test(earlyGoBm25Sha)) throw Error('GO_BM25_PIN_INVALID');
  readPinnedGoBm25ResponseV1(readFileSync(earlyGoBm25Path), earlyGoBm25Sha, query);
}
const docProduct = process.argv.find(arg => arg.startsWith('--doc-product='))?.slice('--doc-product='.length).trim() ?? null;
const docVersion = process.argv.find(arg => arg.startsWith('--doc-version='))?.slice('--doc-version='.length).trim() ?? null;
if ((docProduct === null) !== (docVersion === null) || (docProduct !== null &&
    (!docProduct || !docVersion || docProduct.length > 100 || docVersion.length > 100 ||
      /^(CURRENT_UPSTREAM|UNVERSIONED)(@|$)/i.test(docVersion)))) {
  throw new Error('DOC_PRODUCT_AND_PINNED_VERSION_REQUIRED');
}
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const requestId = 'read-only-mixed-lexical-replay';
const corpus = loadTaskTriageCorpusV1('docs/reports/openspec-task-triage-corpus-v1.json');
const files = corpus.taskCardCorpus.source.taskFileHashes as Record<string, string>;
const { accepted: cards, rejected } = readbackCurrentTaskCardsV1({
  root: process.cwd(), cards: corpus.taskCardCorpus.cards, taskFileHashes: files,
});
const taxonomyDir = 'docs/reports';
const taxonomyManifestBytes = readFileSync('.okf/pipelines/openspec-task-taxonomy-v1.yaml');
if (hash(taxonomyManifestBytes) !== '49886806d4c3869d6b76454497450ddefbfae09d18505e87e7cb5d38ac8432b2')
  throw new Error('TAXONOMY_MANIFEST_CHECKSUM_MISMATCH');
const taxonomyManifest = parse(taxonomyManifestBytes.toString('utf8')) as {
  canonical_authority: boolean; clusters: { id: string; label: string; size: number; dominant_domains: string[] }[];
};
if (taxonomyManifest.canonical_authority !== false) throw new Error('TAXONOMY_MANIFEST_SCOPE_INVALID');
const taxonomyCentroids = new Map(taxonomyManifest.clusters.map(c => [c.id, c]));
const taxonomyBindings = (() => {
  const report = JSON.parse(readFileSync(`${taxonomyDir}/organize-openspec-tasks-v1.json`, 'utf8'));
  return bindOpenSpecTaxonomyCardsV1({ bytes: readFileSync(`${taxonomyDir}/openspec-tasks-organized-enriched-v1.ndjson`),
    expectedSha256: report.clustering.output_sha256, cards, taskFileHashes: files });
})();
const semanticDir = '.tmp/review/openspec-task-clusters-v2';
const semanticClusters = bindOpenSpecSemanticClustersV1({
  bytes: readFileSync(`${semanticDir}/assignments.ndjson`), summary: JSON.parse(readFileSync(`${semanticDir}/summary.json`, 'utf8')),
  sourceBytes: readFileSync('docs/reports/openspec-all-tasks-export-v1.ndjson'),
  taxonomyBytes: readFileSync(`${taxonomyDir}/openspec-tasks-organized-enriched-v1.ndjson`),
  taxonomySha256: JSON.parse(readFileSync(`${taxonomyDir}/organize-openspec-tasks-v1.json`, 'utf8')).clustering.output_sha256,
});
const structuralCanary = bindOpenSpecStructuralCanaryV1({ reportBytes: readFileSync(`${semanticDir}/ast-canary.json`),
  expectedSha256: 'e0268a0a0f9ec426429622811b3bae5e3a632a120ed4fa6ed1894ee31d9ba031',
  taxonomyBytes: readFileSync(`${taxonomyDir}/openspec-tasks-organized-enriched-v1.ndjson`),
  taxonomySha256: JSON.parse(readFileSync(`${taxonomyDir}/organize-openspec-tasks-v1.json`, 'utf8')).clustering.output_sha256 });
const staleTasks = Object.values(rejected).reduce((sum: number, count: any) => sum + Number(count), 0);
// Score the verified source blocks using the existing BM25 reference owner.
// The historical workspace identity remains unadmitted.
const sourceCache = new Map<string, { bytes: Buffer; lines: string[]; offsets: number[] }>();
const documents = cards.map((card: any, ordinal: number) => {
  let file = sourceCache.get(card.sourcePath);
  if (!file) {
    const bytes = readFileSync(resolve(card.sourcePath));
    if ('sha256:' + hash(bytes) !== files[card.sourcePath]) throw new Error('TASK_SOURCE_CHANGED_DURING_REPLAY');
    const offsets = [0];
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) offsets.push(i + 1);
    file = { bytes, offsets, lines: bytes.toString('utf8').split(/\r?\n/) };
    sourceCache.set(card.sourcePath, file);
  }
  const first = card.sourceLine - 1;
  const count = taskBlock(file.lines, first).length;
  const byteStart = file.offsets[first];
  let byteEnd = file.offsets[first + count] ?? file.bytes.length;
  if (file.bytes[byteEnd - 1] === 10) byteEnd--;
  if (file.bytes[byteEnd - 1] === 13) byteEnd--;
  const text = file.bytes.subarray(byteStart, byteEnd).toString('utf8');
  return { candidateId: card.stableKey, ordinal, sourceRef: card.sourcePath,
    sourceRevision: files[card.sourcePath], workspaceRevision: corpus.taskCardCorpus.source.workspaceRevision,
    byteStart, byteEnd, text, sourceBytes: file.bytes, contentSha256: hash(text) };
});
const taskScores = documents.length ? scoreBm25QueryV1(buildBm25CorpusReferenceV1(documents), query).scores : [];
const taskHits = taskScores.filter((row: any) => row.score > 0).slice(0, 5)
  .map((row: any) => ({ card: cards[row.ordinal], score: row.score }));
// Optional diagnostic parity only. Columnar taxonomy never authorizes retrieval.
const columnarArg = process.argv.find(arg => arg.startsWith('--columnar-dir='))?.slice('--columnar-dir='.length);
const columnarReceiptSha = process.argv.find(arg => arg.startsWith('--columnar-receipt-sha256='))?.slice('--columnar-receipt-sha256='.length);
let columnarDiagnostic: unknown = null;
if (columnarArg || columnarReceiptSha) {
  if (!columnarArg || !columnarReceiptSha || !/^[a-f0-9]{64}$/.test(columnarReceiptSha))
    throw new Error('COLUMNAR_PIN_REQUIRED');
  const selected = taskHits.map((hit: any) => taxonomyBindings.find(b => b.stableKey === hit.card.stableKey))
    .filter(b => b?.taxonomyTaskId && b.status === 'PROPOSAL_ONLY');
  const run = spawnSync(resolve('.venv/Scripts/python.exe'), [
    '-m', 'atlas_compute.openspec_columnar_readback_v1',
    '--parquet', resolve(columnarArg, 'domain-zstd.parquet'),
    '--receipt', resolve(columnarArg, 'receipt.json'), '--receipt-sha256', columnarReceiptSha,
    '--source', resolve(taxonomyDir, 'openspec-tasks-organized-enriched-v1.ndjson')
  ], { input: JSON.stringify(selected.map(b => b!.taxonomyTaskId)), encoding: 'utf8',
    timeout: 60000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, PYTHONPATH: resolve('python'), CUDA_VISIBLE_DEVICES: '', OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1' } });
  if (run.status !== 0) throw new Error('COLUMNAR_READBACK_FAILED:' + (run.stderr || run.error?.message || 'unknown'));
  const result = JSON.parse(run.stdout);
  for (const binding of selected) {
    if (!binding || result.selected[binding.taxonomyTaskId!]?.sourceSha256 !== binding.sourceRevision)
      throw new Error('COLUMNAR_CANDIDATE_SOURCE_MISMATCH');
  }
  columnarDiagnostic = result;
}
// Run the existing bounded diagnostic graph owner on this query's verified task seeds.
const graphSeedIds = taskHits.map((hit: any) => taxonomyBindings.find(b => b.stableKey === hit.card.stableKey)?.taxonomyTaskId)
  .filter((id: unknown): id is string => typeof id === 'string');
const graphRun = spawnSync(resolve('.venv/Scripts/python.exe'), ['scripts/atlas/evaluate-openspec-task-hypergraph-canary-v1.py', '--query-seeds-stdin'], {
  input: JSON.stringify({ query, taskIds: graphSeedIds,
    currentTaskIds: taxonomyBindings.flatMap(b => b.taxonomyTaskId ? [b.taxonomyTaskId] : []) }),
  encoding: 'utf8', timeout: 60000, maxBuffer: 4 * 1024 * 1024,
  env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', CUDA_VISIBLE_DEVICES: '', OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1' },
});
if (graphRun.error || graphRun.status !== 0) throw new Error(
  'QUERY_HYPERGRAPH_DIAGNOSTIC_FAILED:' + (graphRun.error?.message ?? graphRun.stderr?.slice(-1200) ?? graphRun.status));
const graphBytes = Buffer.from(graphRun.stdout, 'utf8');
const graphReport = JSON.parse(graphRun.stdout);
const hypergraphCanary = bindOpenSpecHypergraphCanaryV1({ reportBytes: graphBytes, expectedSha256: hash(graphBytes),
  taxonomyBytes: readFileSync(`${semanticDir}/taxonomy-bindings.ndjson`),
  expectedTaxonomySha256: 'af061ee0bb90430644e5c46ee108f258b01fa12dc09decb0c56d83e736a7c067',
  domainBytes: readFileSync(`${taxonomyDir}/openspec-tasks-organized-enriched-v1.ndjson`),
  expectedDomainSha256: JSON.parse(readFileSync(`${taxonomyDir}/organize-openspec-tasks-v1.json`, 'utf8')).clustering.output_sha256, query });
// Historical graph witnesses must also match a currently verified task card before use.
const currentGraphBindings = new Map(taxonomyBindings.filter(b => b.taxonomyTaskId && hypergraphCanary.has(b.taxonomyTaskId))
  .map(b => {
    const witness = hypergraphCanary.get(b.taxonomyTaskId)!;
    const card = cards.find((c: any) => c.stableKey === b.stableKey);
    if (!card || files[card.sourcePath] !== witness.sourceRevision) throw new Error('GRAPH_CURRENT_SOURCE_MISMATCH');
    return [b.taxonomyTaskId, { stableKey: b.stableKey, taskRevision: b.taskRevision, ...witness }] as const;
  }));
const graphRecommendations = buildOpenSpecGraphRecommendationsV1({ bindings: taxonomyBindings,
  graphBindings: currentGraphBindings, semanticClusters, clusterTaskIds: new Set(graphSeedIds), routing: null,
  ontologyBytes: readFileSync('.okf/ontologies/atlas-domain-taxonomy-v1.obo'),
  ontologySha256: 'f707bdebc8f33816d3adf9424e0b31636345276929690f67ce466aa3d779ccdc' });
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
// The existing code lineage reader uses the application pool. Bind it to the same
// database and enforce read-only sessions before importing its owners.
const runtimeEnv = loadRepoEnv(process.env);
process.env.DATABASE_URL = resolveDatabaseUrl(runtimeEnv);
process.env.PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=15000';
const { createSearchRuntime } = await import('../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.js');
const { readRetrievedChunkLineageV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/identity/retrieved-chunk-lineage-reader-v1.js');
const { estimateExecutionState } = await import('../../sveltekit-frontend/src/lib/server/atlas/atlas-fsm-policy.js');
const { AtlasState } = await import('../../sveltekit-frontend/src/lib/server/atlas/atlas-runtime-context.js');
const { buildPrefillDagExecutionReceiptV1, verifyPrefillDagExecutionReceiptV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/prefill/prefill-contracts-v1.js');
const { executeContextToolDagV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/workflow/context-tool-dag-contracts.js');
const { retrievalOrderFallback } = await import('../../sveltekit-frontend/src/lib/server/retrieval/canonical-rerank-executor.js');
const { buildQueryFingerprintV1, verifyQueryFingerprintV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/agentic-file-compiler/query-fingerprint-v1.js');
const { closeConnections } = await import('../../sveltekit-frontend/src/lib/server/db/client.js');
const { resolveTrustedWorkspaceAuthorityV1 } = await import('../../sveltekit-frontend/src/lib/server/retrieval/trusted-workspace-authority-v1.js');
const workspaceAuthority = await resolveTrustedWorkspaceAuthorityV1();
const codeResult = await createSearchRuntime({ readOnly: true, lexicalOnly: true }).search({ text: query, topK: 25 });
const localLexicalRequests = codeResult.packets.flatMap(p => p.source_ref && p.source_revision && p.workspace_revision ? [{
  chunkRowId: p.chunk_id, sourceRef: p.source_ref, sourceRevision: p.source_revision, workspaceRevision: p.workspace_revision,
}] : []);
// Optional deployed BM25 evidence must be pinned and bound to this exact query.
const goBm25Path = process.argv.find(arg => arg.startsWith('--go-bm25-response='))?.slice('--go-bm25-response='.length);
const goBm25Sha = process.argv.find(arg => arg.startsWith('--go-bm25-sha256='))?.slice('--go-bm25-sha256='.length);
if (Boolean(goBm25Path) !== Boolean(goBm25Sha)) throw Error('GO_BM25_PIN_REQUIRED');
let goBm25Requests: typeof localLexicalRequests = [];
if (goBm25Path && goBm25Sha) {
  if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(goBm25Path) || !/^[a-f0-9]{64}$/.test(goBm25Sha))
    throw Error('GO_BM25_PIN_INVALID');
  const bytes = readFileSync(goBm25Path);
  const { response, workspaceRevision, sourceRevisionByRef } = readPinnedGoBm25ResponseV1(bytes, goBm25Sha, query);
  const { mapQualifiedGoFtsResponseV1 } = await import('../../sveltekit-frontend/src/lib/server/retrieval/retrieve-candidates.js');
  const qualified = mapQualifiedGoFtsResponseV1(response, { workspaceRevision,
    sourceRevisionByRef, scorer: 'PARADEDB_BM25' }, query);
  goBm25Requests = qualified.map(row => ({ chunkRowId: row.physicalChunkRowId!, sourceRef: row.sourceRef,
    sourceRevision: row.sourceRevision!, workspaceRevision: row.workspaceRevision! }));
}
const lexicalRequests = [...goBm25Requests, ...localLexicalRequests.filter(row =>
  !goBm25Requests.some(go => go.chunkRowId === row.chunkRowId))];
// A single exact identifier can nominate registry-linked chunks independently
// of FTS. The lineage reader and source/CST checks below still qualify them.
const nominationTerms = symbolNominationTermsV1(query);
const nominationDb = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=10000' });
let symbolRequests: typeof lexicalRequests = [];
if (nominationTerms.length) {
  await nominationDb.connect();
  try {
    await nominationDb.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await nominationDb.query(`SELECT DISTINCT c.id::text AS chunk_row_id,c.source_ref,c.source_revision,c.workspace_revision
      FROM public.atlas_symbol_versions v
      JOIN public.atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'
      JOIN public.atlas_packet_chunk_lineage l ON l.packet_key=v.packet_key AND l.source_ref=v.source_ref
        AND l.source_revision=v.source_revision AND l.revision_status='PROVEN'
      JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id=l.canonical_chunk_id
        AND c.source_ref=v.source_ref AND c.source_revision=v.source_revision AND c.workspace_revision=v.workspace_revision
      WHERE v.qualified_name=ANY($1::text[]) AND v.byte_end>v.byte_start
        AND EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b WHERE b.repo_id='deeds-web-app'
          AND b.canonical_source_ref=c.source_ref AND b.source_revision=c.source_revision
          AND b.workspace_revision=c.workspace_revision AND nullif(b.binding_checksum,'') IS NOT NULL)
      ORDER BY source_ref,chunk_row_id LIMIT 65`, [nominationTerms]);
    if (result.rows.length > 64) throw Error('SYMBOL_NOMINATION_OVERFLOW');
    symbolRequests = result.rows.map(r => ({ chunkRowId: r.chunk_row_id, sourceRef: r.source_ref,
      sourceRevision: r.source_revision, workspaceRevision: r.workspace_revision }));
  } finally { await nominationDb.query('ROLLBACK').catch(() => {}); await nominationDb.end(); }
}
const codeRequests = mergeSymbolNominationsV1(symbolRequests, lexicalRequests, 25);
const codeLineage = await readRetrievedChunkLineageV1(codeRequests, 'deeds-web-app');
const codeRejected: string[] = [];
const qualifiedCodeRows = codeLineage.flatMap(row => {
  if (row.status !== 'CHUNK_REVISION_QUALIFIED') { codeRejected.push(row.status); return []; }
  if (/(^|\/)(?:\.tmp|archive|archives|backups?|phase\d+-backups)(\/|$)/i.test(row.sourceRef)) {
    codeRejected.push('ARCHIVED_SOURCE'); return [];
  }
  let file: string;
  try { file = realpathSync(resolve(row.sourceRef)); }
  catch { codeRejected.push('LOCAL_SOURCE_UNAVAILABLE'); return []; }
  const rel = relative(realpathSync(process.cwd()), file);
  if (rel.startsWith('..') || isAbsolute(rel) || 'sha256:' + hash(readFileSync(file)) !== row.sourceRevision) {
    codeRejected.push('LOCAL_SOURCE_BYTES_MISMATCH'); return [];
  }
    const rank = codeRequests.findIndex(request => request.chunkRowId === row.chunkRowId);
  if (rank < 0) throw new Error('CODE_RETRIEVAL_IDENTITY_MISSING');
  return [{ ...row, rank }];
});
const codeRows = orderQualifiedNominationsV1(qualifiedCodeRows, codeRequests, 5);
const codeWorkspaces = new Set(codeRows.map(row => row.workspaceRevision));
if (codeWorkspaces.size > 1) throw new Error('CODE_WORKSPACE_MIXED');
// Bind exact declaration evidence before sealing the candidate map and fusion.
// Registry matches alone remain nominations until source and CST agree.
const earlySymbolEvidence: { canonicalId: string; chunkRowId: string; symbolVersionId: string; sourceRef: string;
  sourceRevision: string; workspaceRevision: string; qualifiedName: string; span: unknown; sourceSpanSha256: string }[] = [];
if (nominationTerms.length && codeRows.length) {
  const symbolDb = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
    options: '-c default_transaction_read_only=on -c statement_timeout=10000' });
  await symbolDb.connect();
  try {
    await symbolDb.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const records = (await symbolDb.query(`SELECT c.id::text AS chunk_row_id,c.content,v.symbol_version_id,
      v.qualified_name,v.byte_start::int,v.byte_end::int,v.source_ref,v.source_revision,v.workspace_revision,s.symbol_kind
      FROM atlas_symbol_versions v JOIN atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'
      JOIN atlas_packet_chunk_lineage l ON l.packet_key=v.packet_key AND l.source_ref=v.source_ref
        AND l.source_revision=v.source_revision AND l.revision_status='PROVEN'
      JOIN codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id=l.canonical_chunk_id
        AND c.source_ref=v.source_ref AND c.source_revision=v.source_revision AND c.workspace_revision=v.workspace_revision
      JOIN atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=v.source_ref
        AND p.source_revision=v.source_revision AND p.workspace_revision_key=v.workspace_revision
      JOIN atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app' AND b.canonical_source_ref=v.source_ref
        AND b.source_revision=v.source_revision AND b.workspace_revision=v.workspace_revision
        AND lower(regexp_replace(b.content_digest,'^sha256:','','i'))=lower(regexp_replace(v.source_revision,'^sha256:','','i'))
        AND nullif(b.binding_checksum,'') IS NOT NULL
      WHERE c.id=ANY($1::uuid[]) AND v.qualified_name=ANY($2::text[]) LIMIT 257`,
      [codeRows.map(r => r.chunkRowId), nominationTerms])).rows;
    if (records.length > 256) throw Error('SYMBOL_EVIDENCE_OVERFLOW');
    const { parseNodeTreeSitterSource } = await import('../../sveltekit-frontend/src/lib/server/atlas/language/node-tree-sitter-structured-value.js');
    const { utf16OffsetToUtf8Byte } = await import('./lib/tree-sitter-coordinate-v1.mjs');
    for (const record of records) {
      const row = codeRows.find(r => r.chunkRowId === record.chunk_row_id && r.sourceRef === record.source_ref
        && r.sourceRevision === record.source_revision && r.workspaceRevision === record.workspace_revision);
      if (!row || !/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(row.sourceRef)) continue;
      const sourceBytes = readFileSync(resolve(row.sourceRef));
      if ('sha256:' + hash(sourceBytes) !== row.sourceRevision) continue;
      const chunk = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: record.content, sourceRef: row.sourceRef });
      if (chunk.status !== 'BYTE_MATCH_NOT_ADMITTED' || !verifyNormalizedLineEndingSpanReadbackV1({
        descriptor: chunk, sourceBytes, chunkBytes: Buffer.from(record.content), expectedSourceRef: row.sourceRef,
        expectedSourceRevision: row.sourceRevision }).verified) continue;
      const anchor = resolveQualifiedSymbolAnchorV1({ candidateId: row.chunkRowId, sourceRef: row.sourceRef,
        sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
        byteStart: chunk.startByte, byteEnd: chunk.endByte, sourceBytes }, record, record.qualified_name);
      if (!anchor) continue;
      const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes);
      const ext = /\.([cm]?[jt]s|[jt]sx)$/i.exec(row.sourceRef)![1]!.toLowerCase();
      const language = ext === 'tsx' ? 'tsx' : ext === 'jsx' ? 'jsx' : /^[cm]?js$/.test(ext) ? 'javascript' : 'typescript';
      const parsed = parseNodeTreeSitterSource({ source, language });
      const stack = [parsed.rootNode];
      let matched = false;
      while (stack.length) {
        const node = stack.pop()!, name = node.childForFieldName?.('name');
        if (['interface_declaration','class_declaration','abstract_class_declaration','function_declaration',
          'type_alias_declaration','enum_declaration','variable_declarator','method_definition','method_signature',
          'abstract_method_signature'].includes(node.type) && name &&
          utf16OffsetToUtf8Byte(source, name.startIndex) === anchor.nameStartByte &&
          utf16OffsetToUtf8Byte(source, name.endIndex) === anchor.nameEndByte &&
          (utf16OffsetToUtf8Byte(source, node.startIndex) ?? -1) >= anchor.startByte &&
          (utf16OffsetToUtf8Byte(source, node.endIndex) ?? Infinity) <= anchor.endByte) { matched = true; break; }
        for (let i = 0; i < node.childCount; i++) { const child = node.child(i); if (child) stack.push(child); }
      }
      if (matched) earlySymbolEvidence.push({ canonicalId: row.canonicalChunkId, chunkRowId: row.chunkRowId,
        symbolVersionId: record.symbol_version_id, sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
        workspaceRevision: row.workspaceRevision, qualifiedName: record.qualified_name, span: anchor,
        sourceSpanSha256: hash(sourceBytes.subarray(anchor.startByte, anchor.endByte)) });
    }
  } finally { await symbolDb.query('ROLLBACK').catch(() => {}); await symbolDb.end(); }
}
const codeMap = codeRows.length ? materializeCandidateOrdinalMap({
  workspaceRevision: codeRows[0]!.workspaceRevision,
  candidateSnapshotRevision: 'sha256:' + hash(JSON.stringify(codeRows.map(r => [r.canonicalChunkId, r.sourceRevision, r.packetKey]))),
  producerRevision: 'readonly-code-lineage-replay-v1',
  candidates: codeRows.map(row => ({ canonicalId: row.canonicalChunkId, packetKey: row.packetKey,
    sourceRef: row.sourceRef, sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
    treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null,
    evidenceRefs: [...row.evidenceRefs, ...earlySymbolEvidence.filter(e => e.chunkRowId === row.chunkRowId)
      .flatMap(e => [e.symbolVersionId, 'sha256:' + e.sourceSpanSha256])] })),
}) : null;
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await client.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_REQUIRED');
  const runtimeVersions = (await client.query(`SELECT current_setting('server_version') AS postgresql,
    (SELECT extversion FROM pg_extension WHERE extname='vector') AS pgvector`)).rows[0];
  const docRuntimeBinding = assessExternalDocRuntimeVersionV1(docProduct, docVersion, runtimeVersions);
  if (docRuntimeBinding.status === 'MISMATCH') throw new Error('DOC_RUNTIME_VERSION_MISMATCH');
  // Explicit review-only expansion preserves the original query for scoring and
  // citation verification. Serving retains the default all-terms policy.
  const docFtsMode = process.argv.includes('--doc-any-term-review-only') ? 'ANY_TERM_REVIEW_ONLY' as const : 'ALL_TERMS' as const;
  const search = await searchDocCorpus({ pool: client as never, root: process.cwd(), q: query, limit: 5,
    canonicalOfficialOnly: true, ftsQueryMode: docFtsMode, product: docProduct, productVersion: docVersion });
  const readback = await readVerifiedCanonicalDocChunksV1({ pool: client as never, hits: search.hits });
  if (docProduct && readback.citations.some(c => c.product !== docProduct || c.productVersion !== docVersion)) {
    throw new Error('DOC_VERSION_CITATION_MISMATCH');
  }
  const docMap = buildExternalDocLexicalOrdinalMapV1({ readback, query });
  if (!docMap?.rowCount || !taskHits.length) {
    const docBlocker = search.postgresNote ? 'POSTGRES_QUERY_UNAVAILABLE' :
      !search.hits.length ? 'NO_MATCHING_DOCUMENTS' :
      !readback.citations.length ? 'NO_VERIFIED_CITATIONS' : 'ORDINAL_MAP_UNQUALIFIED';
    throw new Error(`MIXED_LEXICAL_COHORT_EMPTY:docs=${search.hits.length}:citations=${readback.citations.length}` +
      `:tasks=${taskHits.length}:eligible=${cards.length}:mode=${search.mode}:docBlocker=${docBlocker}` +
      `:ftsMode=${docFtsMode}:scope=${docProduct ?? 'UNSCOPED'}@${docVersion ?? 'UNPINNED'}` +
      `:citationStatus=${readback.status}`);
  }
  const queryDigest = hash(query);
  const common = { requestId, queryDigest, retrievalPolicyRevision: 'readonly-lexical-diagnostic-v1' };
  const docFeatureEnvelope = buildExternalDocLexicalFeatureSnapshotV1({ ordinalMap: docMap,
    producerRevision: 'atlas.external-doc-citation-readback.v1' });
  if (!docFeatureEnvelope || docFeatureEnvelope.snapshot.schema !== 'atlas.external-doc-candidate-feature-snapshot.v1')
    throw Error('DOC_FEATURE_SNAPSHOT_INVALID');
  const docFeatureSnapshot = docFeatureEnvelope.snapshot;
  const docUniverse = { universeKind: 'EXTERNAL_DOC_CHUNK' as const, ordinalMap: docMap };
  const frozenDocs = readExternalDocFrozenUniverseV1(readFileSync('.tmp/review/external-doc-ordinal-universe-v1.json'));
  const ftsByChunk = new Map(search.hits.filter(hit => hit.chunkId !== null)
    .map(hit => [hit.chunkId!, hit.postgresFtsScore ?? null]));
  const docFtsBindings = docMap.candidates.map(candidate => ({ candidateOrdinal: candidate.candidateOrdinal,
    chunkId: candidate.chunkId, ...bindExternalDocFtsScoreV1(candidate, frozenDocs.byChunk.get(candidate.chunkId), ftsByChunk.get(candidate.chunkId)) }));
  const docFtsSnapshot = { schema: 'atlas.external-doc-fts-diagnostic.v1', queryChecksum: docMap.queryChecksum,
    ordinalMapChecksum: docMap.ordinalMapChecksum, frozenChecksum: frozenDocs.checksum,
    producer: 'POSTGRES_TS_RANK', bindings: docFtsBindings };
  const docFtsSnapshotChecksum = canonicalSha256V1(docFtsSnapshot);
  const canaryPath = process.argv.find(arg => arg.startsWith('--eg2-canary='))?.slice('--eg2-canary='.length);
  const canarySha = process.argv.find(arg => arg.startsWith('--eg2-sha256='))?.slice('--eg2-sha256='.length);
  if (Boolean(canaryPath) !== Boolean(canarySha)) throw new Error('EG2_CANARY_PATH_AND_CHECKSUM_REQUIRED');
  let canaryBindings: { chunkId: string; cosine: number | null }[] = [];
  let docQueryBinding: ReturnType<typeof readExternalDocEg2CanaryQueryBindingV1> | null = null;
  if (canaryPath && canarySha) {
    const receiptBytes = readFileSync(canaryPath);
    const receipt = JSON.parse(receiptBytes.toString('utf8'));
    const health = await (await fetch('http://127.0.0.1:8094/health', { signal: AbortSignal.timeout(5000) })).json();
    const promptBytes = readFileSync('models/embeddinggemma2/onnx-q8/config_sentence_transformers.json');
    const promptArtifact = health.artifacts?.files?.find((file: any) => file.path === 'config_sentence_transformers.json');
    if (health.status !== 'ok' || health.artifact_manifest_sha256 !== receipt.artifact
      || health.artifacts?.tokenizer_sha256 !== receipt.tokenizer || health.model_id !== receipt.model
      || !promptArtifact || hash(promptBytes) !== promptArtifact.sha256) throw new Error('EG2_PROMPT_ARTIFACT_MISMATCH');
    const frozen = JSON.parse(readFileSync('.tmp/review/external-doc-ordinal-universe-v1.json', 'utf8'));
    const { checksum, ...body } = frozen;
    const ordinals = frozen.entries.map(({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision, chunkDigest, startByte, endByte }: any) =>
      ({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision, chunkDigest, startByte, endByte }));
    if (checksum !== 'sha256:' + hash(JSON.stringify(body))
      || frozen.ordinalMapSha256 !== 'sha256:' + hash(JSON.stringify(ordinals))
      || ordinals.some((row: any, index: number) => row.ordinal !== index)) throw new Error('FROZEN_ORDINAL_MAP_INVALID');
    const frozenById = new Map<string, any>(frozen.entries.map((row: any) => [row.chunkId, row]));
    if (frozenById.size !== frozen.entries.length) throw new Error('DUPLICATE_FROZEN_CHUNK');
    const bindingInput = { receiptBytes, receiptSha256: canarySha,
      query, citations: readback.citations, frozenById, prompts: JSON.parse(promptBytes.toString('utf8')).prompts };
    canaryBindings = bindExternalDocEg2CanaryV1(bindingInput);
    docQueryBinding = readExternalDocEg2CanaryQueryBindingV1(bindingInput);
  }
  const docSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
    ...common, universeMap: docUniverse,
    selectedCandidates: docMap.candidates.map(row => ({
      candidateOrdinal: row.candidateOrdinal, universeKind: 'EXTERNAL_DOC_CHUNK' as const,
      chunkId: row.chunkId, pageId: row.pageId, sourceRevision: row.sourceRevision,
      chunkEvidenceRevision: row.chunkEvidenceRevision, chunkChecksum: row.chunkChecksum,
      score: 1 / row.retrievalRank, evidenceRefs: [row.chunkEvidenceRevision],
    })),
  });
  const cosineById = new Map(canaryBindings.filter(row => row.cosine !== null).map(row => [row.chunkId, row.cosine!]));
  const denseMap = docQueryBinding && cosineById.size ? buildExternalDocCandidateOrdinalMapV1({
    readback: { ...readback, citations: readback.citations.filter(row => cosineById.has(row.chunkId)) },
    queryVectorChecksum: docQueryBinding.queryVectorChecksum, queryRecipeRevision: docQueryBinding.queryRecipeRevision,
  }) : null;
  const denseEnvelope = denseMap && docQueryBinding ? buildExternalDocDenseFeatureSnapshotV1({ ordinalMap: denseMap,
    representationRevision: docQueryBinding.representationRevision, producerRevision: 'readonly-eg2-canary:' + canarySha,
    scores: denseMap.candidates.map(row => ({ chunkId: row.chunkId, sourceRevision: row.sourceRevision,
      chunkChecksum: row.chunkChecksum, cosine: cosineById.get(row.chunkId)! })) }) : null;
  const denseSnapshot = denseEnvelope?.universeKind === 'EXTERNAL_DOC_CHUNK'
    && denseEnvelope.snapshot.schema === 'atlas.external-doc-dense-feature-snapshot.v1' ? denseEnvelope.snapshot : null;
  const denseUniverse = denseMap && denseSnapshot ? { universeKind: 'EXTERNAL_DOC_CHUNK' as const, ordinalMap: denseMap } : docUniverse;
  const denseQueryBindings = denseSnapshot && docQueryBinding ? [{ ...docQueryBinding, requestId,
    ordinalMapChecksum: denseSnapshot.ordinalMapChecksum }] : [];
  const denseCandidates = (denseMap?.candidates ?? []).filter(row => cosineById.has(row.chunkId)).map(row => ({
    candidateOrdinal: row.candidateOrdinal, universeKind: 'EXTERNAL_DOC_CHUNK' as const,
    chunkId: row.chunkId, pageId: row.pageId, sourceRevision: row.sourceRevision,
    chunkEvidenceRevision: row.chunkEvidenceRevision, chunkChecksum: row.chunkChecksum,
    score: cosineById.get(row.chunkId)!, evidenceRefs: [row.chunkEvidenceRevision, canarySha!],
  }));
  const denseDocSelection = denseSnapshot && denseCandidates.length ? buildSearchRuntimeUniverseSelectedCandidateSetV1({
    ...common, universeMap: denseUniverse, selectedCandidates: denseCandidates,
  }) : null;
  if (denseDocSelection) verifySearchRuntimeUniverseSelectedCandidateSetV1(denseDocSelection, denseUniverse);
  const taskCards = taskHits.map((row: any) => row.card);
  const taskMap = materializeOpenSpecTaskOrdinalMapV1({
    taskCards, taskFileHashes: files, workspaceRevision: corpus.taskCardCorpus.source.workspaceRevision,
    sourcePopulationChecksum: 'sha256:' + hash(JSON.stringify(taskCards.map((card: any) => [card.stableKey, card.taskRevision]))),
    producerRevision: 'readonly-task-file-readback-v1',
  });
  const taskUniverse = { universeKind: 'OPENSPEC_TASKCARD' as const, ordinalMap: taskMap };
  const taskSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
    ...common, universeMap: taskUniverse,
    selectedCandidates: taskMap.candidates.map(row => ({
      candidateOrdinal: row.candidateOrdinal, universeKind: 'OPENSPEC_TASKCARD' as const,
      taskStableKey: row.taskStableKey, taskRevision: row.taskRevision, sourcePath: row.sourcePath,
      sourceFileRevision: row.sourceFileRevision, workspaceRevision: row.workspaceRevision,
      taskCardChecksum: row.taskCardChecksum,
      score: taskHits.find((hit: any) => hit.card.stableKey === row.taskStableKey)?.score ?? 0,
      evidenceRefs: [row.sourceFileRevision],
    })),
  });
  verifySearchRuntimeUniverseSelectedCandidateSetV1(docSelection, docUniverse);
  verifySearchRuntimeUniverseSelectedCandidateSetV1(taskSelection, taskUniverse);
  const task = taskMap.candidates[0];
  const taskBinding = await resolveCurrentOpenSpecTaskBindingV1({
    logicalTaskKey: task.taskStableKey, taskRevision: task.taskRevision,
  });
  // Historical code can be inspected independently, but cannot share a context
  // manifest with a different task workspace. Keep its diagnostics below.
  const codeUniverse = selectMatchingCodeWorkspaceV1(codeMap, taskMap.workspaceRevision, workspaceAuthority, taskBinding, task) as
    { universeKind: 'PACKET_CANDIDATE'; ordinalMap: NonNullable<typeof codeMap> } | null;
  const diagnosticCodeUniverse = codeMap ? { universeKind: 'PACKET_CANDIDATE' as const, ordinalMap: codeMap } : null;
  const diagnosticCodeSelection = diagnosticCodeUniverse ? buildSearchRuntimeUniverseSelectedCandidateSetV1({
    ...common, universeMap: diagnosticCodeUniverse,
    selectedCandidates: diagnosticCodeUniverse.ordinalMap.candidates.map(row => ({ candidateOrdinal: row.candidateOrdinal,
      canonicalId: row.canonicalId, packetKey: row.packetKey!, sourceRef: row.sourceRef!,
      sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
      score: 1 / (codeRows.find(r => r.canonicalChunkId === row.canonicalId)!.rank + 1),
      evidenceRefs: row.evidenceRefs })),
  }) : null;
  const codeSelection = codeUniverse ? diagnosticCodeSelection : null;
  if (diagnosticCodeSelection && diagnosticCodeUniverse)
    verifySearchRuntimeUniverseSelectedCandidateSetV1(diagnosticCodeSelection, diagnosticCodeUniverse);
  if (codeSelection && codeUniverse) verifySearchRuntimeUniverseSelectedCandidateSetV1(codeSelection, codeUniverse);
  // Preserve the code/document evidence chain independently when the task corpus
  // belongs to another workspace. This diagnostic grants no workspace authority.
  let codeFeatureSnapshot: CandidateFeatureSnapshotV1 | null = null;
  let codeDocDiagnostic: { status: string; fusionChecksum: string; manifestChecksum: string;
    codeCount: number; docCount: number; workspaceRevision: string; workspaceTrusted: boolean;
    selectedKeys: string[]; canonicalAuthority: false; promptReadback?: {
      status: string; tokens: number | null; promptSha256: string | null; tokenSha256: string | null;
      modelId: string | null; failure?: string } } | null = null;
  let codeDocManifestForReadback: ReturnType<typeof buildCrossCorpusContextManifestV1> | null = null;
  let buildCodeDocSelectedManifest: ((keys: string[]) => ReturnType<typeof buildCrossCorpusContextManifestV1>) | null = null;
  if (diagnosticCodeSelection && diagnosticCodeUniverse) {
    const lanes = [{ selection: docSelection, universe: docUniverse, logicalLane: 'LEXICAL' as const },
      ...(denseDocSelection ? [{ selection: denseDocSelection, universe: denseUniverse, logicalLane: 'SEMANTIC' as const }] : []),
      { selection: diagnosticCodeSelection, universe: diagnosticCodeUniverse }];
    const codeDocFusion = await createSearchRuntime({ readOnly: true }).fuseUniverseSelections({ requestId,
      lanes: lanes.map(lane => lane.selection), logicalLanes: lanes.map(lane => 'logicalLane' in lane ? lane.logicalLane : undefined) });
    const codeDocManifest = buildCrossCorpusContextManifestV1({ query, requestId, tokenBudget: 4096,
      lanes, fusion: codeDocFusion, retrievalPolicyRevision: common.retrievalPolicyRevision,
      acePlaybookRevision: 'readonly-mixed-replay-v1' });
    codeDocManifestForReadback = codeDocManifest;
    buildCodeDocSelectedManifest = (keys: string[]) => buildCrossCorpusContextManifestV1({ query, requestId,
      tokenBudget: 4096, lanes, fusion: codeDocFusion, retrievalPolicyRevision: common.retrievalPolicyRevision,
      acePlaybookRevision: 'readonly-mixed-replay-v1', selectedUniverseKeys: keys,
      externalDocFeatureSnapshots: [docFeatureSnapshot, ...(denseSnapshot ? [denseSnapshot] : [])], externalDocQueryBindings: denseQueryBindings,
      ...(codeFeatureSnapshot ? { codeFeatureSnapshots: [codeFeatureSnapshot] } : {}) });
    verifyContextManifestV2Selection(codeDocManifest, { snapshotId: codeDocFusion.fusionChecksum,
      ordinalMapChecksum: codeDocFusion.fusionChecksum, selectedOrdinals: codeDocFusion.fused.map((_, i) => i) });
    codeDocDiagnostic = { status: 'SOURCE_BOUND_DIAGNOSTIC_ONLY', fusionChecksum: codeDocFusion.fusionChecksum,
      manifestChecksum: codeDocManifest.identityChecksum, codeCount: codeRows.length, docCount: docMap.rowCount,
      workspaceRevision: diagnosticCodeUniverse.ordinalMap.workspaceRevision,
      workspaceTrusted: workspaceAuthority.status === 'TRUSTED' && workspaceAuthority.workspaceRevision === diagnosticCodeUniverse.ordinalMap.workspaceRevision,
      selectedKeys: codeDocFusion.fused.map(row => row.universeKey), canonicalAuthority: false };
  }
  const fusionStarted = performance.now();
  const fused = await createSearchRuntime({ readOnly: true }).fuseUniverseSelections({
    requestId, lanes: [docSelection, ...(denseDocSelection ? [denseDocSelection] : []), taskSelection, ...(codeSelection ? [codeSelection] : [])],
    logicalLanes: ['LEXICAL', ...(denseDocSelection ? ['SEMANTIC' as const] : []), undefined, ...(codeSelection ? [undefined] : [])],
  });
  const fusionElapsedMs = performance.now() - fusionStarted;
  // Use the same sealed selections for each ablation. These distinct universes
  // measure evidence coverage and ordering only, without relevance judgments.
  const ablations = [];
  for (const [name, lanes] of [
    ['docs_only', [docSelection]],
    ...(denseDocSelection ? [['docs_dense_only', [denseDocSelection]], ['docs_hybrid', [docSelection, denseDocSelection]]] : []),
    ['tasks_only', [taskSelection]],
    ...(codeSelection ? [['code_only', [codeSelection]]] : []),
    ['without_code', [docSelection, ...(denseDocSelection ? [denseDocSelection] : []), taskSelection]],
    ['all', [docSelection, ...(denseDocSelection ? [denseDocSelection] : []), taskSelection, ...(codeSelection ? [codeSelection] : [])]],
  ] as const) {
    const started = performance.now();
    const result = name === 'all' ? fused : await createSearchRuntime({ readOnly: true })
      .fuseUniverseSelections({ requestId, lanes: [...lanes],
        logicalLanes: lanes.map(lane => lane === docSelection ? 'LEXICAL' as const
          : lane === denseDocSelection ? 'SEMANTIC' as const : undefined) });
    const keys = result.fused.map(row => row.universeKey);
    const baseline = new Set(fused.fused.map(row => row.universeKey));
    ablations.push({ name, candidateCount: keys.length, sharedWithAll: keys.filter(key => baseline.has(key)).length,
      topKeys: keys.slice(0, 10), fusionChecksum: result.fusionChecksum,
      elapsedMs: name === 'all' ? fusionElapsedMs : performance.now() - started });
  }
  const snapshot = buildExternalDocLexicalFeatureSnapshotV1({ ordinalMap: docMap,
    producerRevision: 'atlas.external-doc-citation-readback.v1' });
  const manifest = snapshot && buildExternalDocContextManifestFromFeatureSnapshotV1({
    requestId, query, tokenBudget: 4096, readback, featureSnapshot: snapshot,
    ...(taskBinding.status === 'CURRENT' && taskBinding.taskBinding.sourceFileSha256 === task.sourceFileRevision
      ? { taskBinding: taskBinding.taskBinding } : {}),
  });
  const mixedTaskWorkspaceMatches = workspaceAuthority.status === 'TRUSTED'
    && taskMap.workspaceRevision === workspaceAuthority.workspaceRevision
    && [...codeWorkspaces].every(revision => revision === taskMap.workspaceRevision);
  const qualifiedBinding = mixedTaskWorkspaceMatches && taskBinding.status === 'CURRENT' && taskBinding.taskBinding.sourceFileSha256 === task.sourceFileRevision
    ? taskBinding.taskBinding : undefined;
  const mixedManifest = buildCrossCorpusContextManifestV1({
    query, requestId, tokenBudget: 4096, fusion: fused,
    lanes: [{ selection: docSelection, universe: docUniverse, logicalLane: 'LEXICAL' }, ...(denseDocSelection ? [{ selection: denseDocSelection, universe: denseUniverse, logicalLane: 'SEMANTIC' as const }] : []), { selection: taskSelection, universe: taskUniverse },
      ...(codeSelection && codeUniverse ? [{ selection: codeSelection, universe: codeUniverse }] : [])],
    retrievalPolicyRevision: common.retrievalPolicyRevision, acePlaybookRevision: 'readonly-mixed-replay-v1',
    externalDocFeatureSnapshots: [docFeatureSnapshot, ...(denseSnapshot ? [denseSnapshot] : [])], externalDocQueryBindings: denseQueryBindings,
    ...(codeUniverse && codeFeatureSnapshot ? { codeFeatureSnapshots: [codeFeatureSnapshot] } : {}),
    ...(qualifiedBinding ? { taskBinding: qualifiedBinding } : {}),
  });
  verifyContextManifestV2Selection(mixedManifest, {
    snapshotId: fused.fusionChecksum, ordinalMapChecksum: fused.fusionChecksum,
    selectedOrdinals: fused.fused.map((_, index) => index),
  });
  const env = loadRepoEnv(process.env);
  const tokenizerEndpoint = env.LLAMA_SERVER_URL ? normalizeLlamaServerBaseUrlV1(env.LLAMA_SERVER_URL) : null;
  let tokenizerModel: string | null = null;
  if (tokenizerEndpoint) {
    try {
      const loaded = await resolveLoadedLlamaModel(tokenizerEndpoint, env.LLAMA_SERVER_MODEL ?? null, 5000);
      tokenizerModel = loaded.resolvedModel;
    } catch { /* Leave tokenizer evidence unavailable when discovery fails. */ }
  }
  const serialized = JSON.stringify(mixedManifest);
  let tokenReadback: { status: string; tokens: number | null; sha256: string } = {
    status: 'UNAVAILABLE', tokens: null, sha256: hash(serialized),
  };
  if (tokenizerEndpoint && tokenizerModel) {
    try {
      const tokens = await countLlama8090TokensV1({ text: serialized, modelId: tokenizerModel,
        endpoint: tokenizerEndpoint, timeoutMs: 5000 });
      tokenReadback = { ...tokenReadback, tokens, status: tokens <= 4096 ? 'WITHIN_BUDGET' : 'OVER_BUDGET' };
    } catch { /* Token budget remains unverified. */ }
  }
  const promptItems = [
    ...readback.citations.map(row => ({ key: 'EXTERNAL_DOC_CHUNK:' + row.chunkId, text: row.verifiedText })),
    ...documents.filter(row => taskMap.candidates.some(task => task.taskStableKey === row.candidateId))
      .map(row => ({ key: 'OPENSPEC_TASKCARD:' + row.candidateId, text: row.text })),
  ];
  const codeBodies = await client.query<{ id: string; content: string; line_start: number; line_end: number }>(
    'SELECT id::text, content, line_start, line_end FROM public.codebase_chunk_index WHERE id = ANY($1::uuid[])',
    [codeRows.map(row => row.chunkRowId)]);
  let rejectedPromptCode = 0;
  const verifiedCodeSpans: { canonicalChunkId: string; sourceRef: string; sourceRevision: string; byteStart: number; byteEnd: number; spanChecksum: string; sourceSpanDigest: string; chunkRecipeRevision: string }[] = [];
  const rankDocuments: { canonicalId: string; sourceRef: string; sourceRevision: string; workspaceRevision: string; text: string;
    sourceSpanBytes: number; candidateId: string; ordinal: number; byteStart: number; byteEnd: number; sourceBytes: Buffer; contentSha256: string }[] = [];
  for (const row of codeRows) {
    const body = codeBodies.rows.find(body => body.id === row.chunkRowId);
    const content = body?.content;
    const sourceBytes = readFileSync(resolve(row.sourceRef));
    const span = content?.trim() ? qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: content, sourceRef: row.sourceRef }) : null;
    const verified = span?.status === 'BYTE_MATCH_NOT_ADMITTED' && content
      ? verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes, chunkBytes: Buffer.from(content),
        expectedSourceRef: row.sourceRef, expectedSourceRevision: row.sourceRevision }) : null;
    if ('sha256:' + hash(sourceBytes) !== row.sourceRevision || !content?.trim() || !body || !verified?.verified
      || span?.status !== 'BYTE_MATCH_NOT_ADMITTED' || !spanWithinRecordedLinesV1(sourceBytes, span, body.line_start, body.line_end)) {
      rejectedPromptCode++;
      continue;
    }
    verifiedCodeSpans.push({ canonicalChunkId: row.canonicalChunkId, sourceRef: row.sourceRef,
      sourceRevision: row.sourceRevision, byteStart: span.startByte, byteEnd: span.endByte,
      sourceSpanDigest: span.sourceSpanDigest, chunkRecipeRevision: span.chunkRecipeRevision,
      spanChecksum: spanChecksumOf({ sourceRevision: row.sourceRevision, byteStart: span.startByte, byteEnd: span.endByte, text: content }) });
    const rawSpan = sourceBytes.subarray(span.startByte, span.endByte);
    rankDocuments.push({ canonicalId: row.canonicalChunkId, candidateId: row.chunkRowId, sourceRef: row.sourceRef,
      sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision, text: rawSpan.toString('utf8'),
      ordinal: rankDocuments.length, byteStart: span.startByte, byteEnd: span.endByte, sourceBytes,
      contentSha256: hash(rawSpan), sourceSpanBytes: span.endByte - span.startByte });
    promptItems.push({ key: 'PACKET_CANDIDATE:' + row.canonicalChunkId, text: content });
  }
  let codeFeatureSnapshotDiagnostic: { checksum: string; ordinalMapChecksum: string; rows: number;
    lexicalMeasured: number; semanticMeasured: number; workspaceAdmission: string } | null = null;
  let lexicalRankFeatures: { featureNames: string[]; rows: { canonicalId: string; sourceRevision: string; workspaceRevision: string; values: number[]; availability: boolean[] }[]; checksum: string } | null = null;
  let routingDiagnostic: { status: string; topState: string; recommendedFsmAction: string; executionAuthorized: false;
    policyState: string; allowMutation: boolean } | null = null;
  let rankEligibility: ReturnType<typeof assessReadonlyRankCoverageV1> | null = null;
  let codeEg2Receipt: Awaited<ReturnType<typeof observeMixedCodeEg2V1>> | null = null;
  let oboDiagnostics: unknown[] = [];
  let facetDiagnostic: { checksum: string; maskBytes: number; manifest: unknown; canonicalAuthority: false } | null = null;
  const facetObservations: CandidateFacetObservationV1[] = [];
  let treeRankDiagnostics: unknown = null;
  const structuralDiagnostics: { canonicalId: string; sourceRevision: string; workspaceRevision: string; status: string; observation?: ReturnType<typeof bindMixedStructuralObservationV1> }[] = [];
  for (const doc of rankDocuments) {
    const language = /\.[cm]?ts$/.test(doc.sourceRef) ? 'typescript' : /\.tsx$/.test(doc.sourceRef) ? 'tsx'
      : /\.[cm]?jsx?$/.test(doc.sourceRef) ? 'javascript' : /\.sql$/i.test(doc.sourceRef) ? 'sql'
      : /\.pyi?$/i.test(doc.sourceRef) ? 'python' : /\.svelte$/i.test(doc.sourceRef) ? 'svelte' : null;
    const identity = { canonicalId: doc.canonicalId, sourceRevision: doc.sourceRevision, workspaceRevision: doc.workspaceRevision };
    if (!language) { structuralDiagnostics.push({ ...identity, status: 'LANGUAGE_UNSUPPORTED' }); continue; }
    try {
      const sidecar = (runtimeEnv.NLP_SIDECAR_URL || runtimeEnv.MINIFORGE_SIDECAR_URL || runtimeEnv.LANGEXTRACT_URL || 'http://127.0.0.1:8095').replace(/\/+$/, '');
      const response = await fetch(sidecar + '/ast/chunk', { method: 'POST',
        headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ source: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(doc.sourceBytes),
          language, filePath: doc.sourceRef, sourceRef: doc.sourceRef, sourceRevision: doc.sourceRevision,
          workspaceRevision: doc.workspaceRevision }) });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        const fields = Array.isArray(detail?.detail) ? detail.detail.map((d: { loc?: unknown[] }) => d.loc?.join('.')).filter(Boolean) : [];
        throw Error('AST_HTTP_' + response.status + (fields.length ? ':' + fields.join(',') : ''));
      }
      const observation = bindMixedStructuralObservationV1(doc, await response.json());
      structuralDiagnostics.push({ ...identity, status: 'OBSERVED_NOT_ADMITTED', observation });
    } catch (error) {
      structuralDiagnostics.push({ ...identity, status: error instanceof Error ? error.message : 'AST_UNAVAILABLE' });
    }
  }
  // Resolve references with the existing TypeScript compiler owner against
  // the exact source bytes. These remain observations, never graph admission.
  for (const symbol of earlySymbolEvidence) {
    const doc = rankDocuments.find(d => d.canonicalId === symbol.canonicalId && d.sourceRevision === symbol.sourceRevision
      && d.workspaceRevision === symbol.workspaceRevision);
    if (!doc || !['startByte','endByte','nameStartByte','nameEndByte'].every(k => Number.isSafeInteger((symbol.span as Record<string, number>)[k]))) continue;
    const related = structuralDiagnostics.filter(d => d.observation && d.sourceRevision === doc.sourceRevision
      && d.workspaceRevision === doc.workspaceRevision && rankDocuments.some(r => r.canonicalId === d.canonicalId && r.sourceRef === doc.sourceRef));
    const graph = related.find(d => d.canonicalId === doc.canonicalId)?.observation?.graphObservation;
    if (!graph) continue;
    const nodes = [...new Map(related.flatMap(d => d.observation!.graphObservation.nodes).map(n => [n.tree_node_id, n])).values()];
    const witnesses = observeMixedCompilerReferencesV1(doc, { ...graph, nodes }, symbol);
    for (const d of related) {
      const g = d.observation!.graphObservation;
      const existing = g as typeof g & { compilerReferenceWitnesses?: typeof witnesses };
      const combined = [...(existing.compilerReferenceWitnesses ?? []), ...witnesses];
      const unique = [...new Map(combined.map(w => [JSON.stringify([w.from, w.to, w.startByte, w.endByte, w.symbolVersionId]), w])).values()];
      if (unique.length > 128) throw Error('COMPILER_REFERENCE_WITNESS_OVERFLOW');
      Object.assign(g, { compilerReferenceWitnesses: unique, compilerReferenceNodes: nodes });
    }
  }
  if (rankDocuments.length) {
    if (codeMap) {
      for (const doc of rankDocuments) {
        const structural = structuralDiagnostics.find(d => d.canonicalId === doc.canonicalId && d.sourceRevision === doc.sourceRevision
          && d.workspaceRevision === doc.workspaceRevision);
        const ext = /\.([a-z0-9]+)$/i.exec(doc.sourceRef)?.[1]?.toLowerCase() ?? null;
        const language = ext ? ({ ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
          js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx', py: 'python', sql: 'sql',
          json: 'json', svelte: 'svelte' } as Record<string, string>)[ext] ?? null : null;
        const common = { canonicalId: doc.canonicalId, sourceRevision: doc.sourceRevision };
        facetObservations.push({ ...common, facet: 'language', values: language ? [language] : null,
          evidenceRef: `source-path:${doc.sourceRef}`, producerRevision: 'source-extension-language-hint-v1' });
        const nodes = structural?.observation?.overlappingNodes;
        if (nodes) facetObservations.push({ ...common, facet: 'ast_kind', values: [...new Set(nodes.map(n => n.kind))],
          evidenceRef: structural!.observation!.observationChecksum, producerRevision: structural!.observation!.extractor });
      }
    }
    // Opt-in CPU diagnostic over exact source spans, separate from serving admission.
    const codePinPath = process.argv.find(arg => arg.startsWith('--code-eg2-pin='))?.slice('--code-eg2-pin='.length);
    const codePinSha = process.argv.find(arg => arg.startsWith('--code-eg2-pin-sha256='))?.slice('--code-eg2-pin-sha256='.length);
    if (Boolean(codePinPath) !== Boolean(codePinSha)) throw Error('CODE_EG2_PIN_AND_CHECKSUM_REQUIRED');
    let codeEg2: Awaited<ReturnType<typeof observeMixedCodeEg2V1>> | null = null;
    if (codePinPath && codePinSha) {
      const pinBytes = readFileSync(codePinPath);
      if (hash(pinBytes) !== codePinSha) throw Error('CODE_EG2_PIN_CHECKSUM_MISMATCH');
      const pin = JSON.parse(pinBytes.toString('utf8'));
      codeEg2 = await observeMixedCodeEg2V1({ query, documents: rankDocuments.slice(0, 8), pin,
        baseUrl: (runtimeEnv.EG2_CPU_URL || 'http://127.0.0.1:8094').replace(/\/+$/, '') });
      codeEg2Receipt = codeEg2;
    }
    const corpus = buildBm25CorpusReferenceV1(rankDocuments);
    const scores = new Map(scoreBm25QueryV1(corpus, query).scores.map((r: { candidateId: string; score: number }) => [r.candidateId, r.score]));
    // Only exact identifier queries can establish the symbol feature. Join through
    // the same packet, source, workspace and chunk identities used by hydration.
    const symbolTerms = extractQualifiedSymbolQueryTermsV1(query);
    const symbols = symbolTerms.length ? (await client.query(`
      SELECT c.id::text AS chunk_row_id, v.symbol_version_id, v.qualified_name, s.symbol_kind,
        v.byte_start::int, v.byte_end::int, v.source_ref, v.source_revision, v.workspace_revision
      FROM public.atlas_packet_chunk_lineage l
      JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id=l.canonical_chunk_id
        AND c.source_ref=l.source_ref AND c.source_revision=l.source_revision
      JOIN public.atlas_symbol_versions v ON v.packet_key=l.packet_key AND v.source_ref=c.source_ref
        AND v.source_revision=c.source_revision AND v.workspace_revision=c.workspace_revision
      JOIN public.atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'
      JOIN public.atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=v.source_ref
        AND p.source_revision=v.source_revision AND p.workspace_revision_key=v.workspace_revision
      WHERE c.id=ANY($1::uuid[]) AND l.revision_status='PROVEN'
        AND EXISTS (SELECT 1 FROM unnest($2::text[]) AS term(value) WHERE v.qualified_name=term.value
          OR right(v.qualified_name, length(term.value)+1)='.'||term.value
          OR right(v.qualified_name, length(term.value)+2)='::'||term.value
          OR right(v.qualified_name, length(term.value)+1)='#'||term.value)
        AND EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b WHERE b.repo_id='deeds-web-app'
          AND b.canonical_source_ref=v.source_ref AND b.source_revision=v.source_revision
          AND b.workspace_revision=v.workspace_revision AND nullif(b.binding_checksum,'') IS NOT NULL
          AND lower(regexp_replace(b.content_digest,'^sha256:','','i'))=lower(regexp_replace(v.source_revision,'^sha256:','','i')))
      ORDER BY c.id,v.symbol_version_id LIMIT 257`, [rankDocuments.map(d => d.candidateId), symbolTerms])).rows : [];
    if (symbols.length > 256) throw Error('MIXED_SYMBOL_COHORT_OVERFLOW');
    const rows = rankDocuments.map(({ candidateId, sourceBytes: _bytes, ...doc }) => {
      const document = { ...doc, candidateId, sourceBytes: _bytes };
      const structural = structuralDiagnostics.find(d => d.canonicalId === doc.canonicalId
        && d.sourceRevision === doc.sourceRevision && d.workspaceRevision === doc.workspaceRevision);
      const symbolId = resolveUniqueQualifiedSymbolHitV1(document, symbols, symbolTerms,
        structural?.observation?.graphObservation.nodes ?? []);
      const symbolEvidence = earlySymbolEvidence.filter(e => e.canonicalId === doc.canonicalId
        && e.sourceRevision === doc.sourceRevision && e.workspaceRevision === doc.workspaceRevision
        && e.sourceRef === doc.sourceRef && e.chunkRowId === candidateId);
      const eg2 = codeEg2?.rows.find(r => r.canonicalId === doc.canonicalId && r.sourceRevision === doc.sourceRevision
        && r.workspaceRevision === doc.workspaceRevision && r.contentSha256 === doc.contentSha256);
      return { ...doc, bm25CsrScore: scores.get(candidateId), ...(eg2 ? { eg2Diagnostic: { querySha256: codeEg2!.querySha256,
        canonicalId: eg2.canonicalId, sourceRevision: eg2.sourceRevision, workspaceRevision: eg2.workspaceRevision,
        inputSha256: eg2.inputSha256, pin: codeEg2!.pin,
        contentSha256: eg2.contentSha256, cosines: eg2.cosines, qualification: 'DIAGNOSTIC_ONLY' } } : {}),
        frozenLineDepthObservation: structural?.observation?.legacyLineDepthDiagnostic ?? null,
        ...(symbolId && symbolEvidence.length === 1 && symbolEvidence[0]!.symbolVersionId === symbolId
          ? { explicitSymbolHit: 1, symbolObservation: symbolEvidence[0] } : {}) };
    });
    const python = spawnSync(resolve('.venv/Scripts/python.exe'), ['-m', 'atlas_compute.qualified_rank_feature_projection_v1'], {
      input: JSON.stringify({ query, rows, treeObservations: Object.fromEntries(structuralDiagnostics
        .filter(d => d.observation).map(d => [d.canonicalId, d.observation!.graphObservation])),
        oboSnapshot: [{ path: '.okf/ontologies/atlas-domain-taxonomy-v1.obo',
        sha256: 'f707bdebc8f33816d3adf9424e0b31636345276929690f67ce466aa3d779ccdc' },
        { path: '.okf/ontologies/atlas-codebase-semantic-terms-v1.obo',
        sha256: 'e0b476ffa28828b1d84d764fe85ea39cc1d9fd29400818f084809cac51a6c47c' }],
        graphObservation: { status: 'ADVISORY_ONLY', canonicalAuthority: false,
        executionAuthorized: false, candidateCount: graphRecommendations.recommendations.length } }), encoding: 'utf8', timeout: 60000,
      env: { ...process.env, PYTHONPATH: 'python', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', CUDA_VISIBLE_DEVICES: '',
        OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '2', MKL_NUM_THREADS: '2' },
    });
    if (python.error || python.status !== 0) throw new Error('MIXED_RANK_PROJECTION_FAILED');
    const projection = JSON.parse(python.stdout);
    oboDiagnostics = projection.oboDiagnostics ?? [];
    if (codeMap) {
      if (codeEg2) for (const row of codeEg2.rows) {
        const pin = codeEg2.pin as { modelId?: string; artifactManifestSha256?: string; tokenizerSha256?: string };
        if (!pin.modelId || !pin.artifactManifestSha256 || !pin.tokenizerSha256 ||
            !rankDocuments.some(d => d.canonicalId === row.canonicalId && d.sourceRevision === row.sourceRevision
              && d.workspaceRevision === row.workspaceRevision && d.contentSha256 === row.contentSha256))
          throw Error('FACET_EG2_BINDING_INVALID');
        facetObservations.push({ canonicalId: row.canonicalId, sourceRevision: row.sourceRevision, facet: 'model_revision',
          values: [`${pin.modelId}:${pin.artifactManifestSha256}`], evidenceRef: `sha256:${row.inputSha256}`,
          producerRevision: `tokenizer:${pin.tokenizerSha256}` });
      }
      for (const raw of oboDiagnostics) {
        const obo = raw as { canonicalId: string; sourceRevision: string; workspaceRevision: string;
          sharedTermIds: string[]; ontologyRevisions: string[]; qualification: string };
        const doc = rankDocuments.find(d => d.canonicalId === obo.canonicalId && d.sourceRevision === obo.sourceRevision
          && d.workspaceRevision === obo.workspaceRevision);
        if (!doc || obo.qualification !== 'PROPOSAL_ONLY' || !Array.isArray(obo.sharedTermIds) || !Array.isArray(obo.ontologyRevisions))
          throw Error('FACET_OBO_BINDING_INVALID');
        facetObservations.push({ canonicalId: doc.canonicalId, sourceRevision: doc.sourceRevision, facet: 'concept',
          values: [...new Set(obo.sharedTermIds)], evidenceRef: 'sha256:' + hash(JSON.stringify(obo)),
          producerRevision: 'readonly-obo-literal-v1:' + hash(JSON.stringify(obo.ontologyRevisions)) });
      }
      const facets = materializeCandidateFacetBitsetsV1({ ordinalMap: codeMap, observations: facetObservations,
        recipeRevision: 'mixed-source-structural-obo-facets-v1' });
      facetDiagnostic = { checksum: facets.checksum, maskBytes: facets.maskBytes, manifest: facets.manifest, canonicalAuthority: false };
    }
    treeRankDiagnostics = projection.treeRankDiagnostics ?? null;
    // A historical code projection is checked against its own frozen map when
    // excluded from mixed fusion. It cannot contribute to the ACE selection.
    const rankKeys = codeUniverse ? new Set(fused.fused.map(f => f.universeKey))
      : new Set(codeMap?.candidates.map(c => 'PACKET_CANDIDATE:' + c.canonicalId) ?? []);
    const aligned = bindQualifiedRankProjectionV1(rows, projection, rankKeys);
    rankEligibility = assessReadonlyRankCoverageV1(aligned);
    // Seal only observed, source-bound code features. The separate EG2 and graph
    // diagnostics have no serving admission and cannot populate canonical scores.
    if (codeMap) {
      const byId = new Map(aligned.map(row => [row.canonicalId, row]));
      const featureRevision = 'mixed-code-bm25-diagnostic-v1';
      const featureRows = codeMap.candidates.map(candidate => {
        const observation = byId.get(candidate.canonicalId);
        if (observation && (observation.sourceRevision !== candidate.sourceRevision
          || observation.workspaceRevision !== candidate.workspaceRevision)) throw Error('CODE_FEATURE_SOURCE_BINDING_MISMATCH');
        const lexical = observation?.availability[4] ? observation.values[4]! : null;
        return {
          schema: 'atlas.candidate-feature-row.v1' as const, candidateOrdinal: candidate.candidateOrdinal,
          canonicalId: candidate.canonicalId, packetKey: candidate.packetKey, sourceRef: candidate.sourceRef,
          treeNodeId: candidate.treeNodeId, symbolVersionId: candidate.symbolVersionId,
          workspaceRevision: candidate.workspaceRevision, sourceRevision: candidate.sourceRevision,
          graphRevision: candidate.graphRevision, semanticRevision: candidate.semanticRevision,
          representationBindings: candidate.representationBindings, degradedIdentity: candidate.degradedIdentity,
          featureRevision, lexicalRelevance: lexical, laneMask: lexical === null ? [] : ['lexical' as const],
          evidenceRefs: [...candidate.evidenceRefs, ...(lexical === null ? [] : ['rank-projection:' + canonicalSha256V1({
            canonicalId: candidate.canonicalId, sourceRevision: candidate.sourceRevision, queryDigest, lexical,
            recipe: 'bm25_csr_norm',
          })])],
        };
      });
      const snapshot = materializeCandidateFeatureSnapshot({ ordinalMap: codeMap, rows: featureRows,
        featureRevision, producerRevision: 'mixed-readonly-bm25-v1' });
      codeFeatureSnapshot = snapshot;
      const bindingError = candidateFeatureSnapshotOrdinalMapBindingErrorV1({ snapshot, ordinalMap: codeMap });
      if (bindingError) throw Error('CODE_FEATURE_SNAPSHOT_BINDING:' + bindingError);
      if (codeDocDiagnostic && diagnosticCodeUniverse && diagnosticCodeSelection) {
        const diagnosticLanes = [{ selection: docSelection, universe: docUniverse, logicalLane: 'LEXICAL' as const },
          ...(denseDocSelection ? [{ selection: denseDocSelection, universe: denseUniverse, logicalLane: 'SEMANTIC' as const }] : []),
          { selection: diagnosticCodeSelection, universe: diagnosticCodeUniverse }];
        codeDocManifestForReadback = buildCrossCorpusContextManifestV1({ query, requestId, tokenBudget: 4096,
          lanes: diagnosticLanes, fusion: await createSearchRuntime({ readOnly: true }).fuseUniverseSelections({
            requestId, lanes: diagnosticLanes.map(lane => lane.selection),
            logicalLanes: diagnosticLanes.map(lane => 'logicalLane' in lane ? lane.logicalLane : undefined),
          }), retrievalPolicyRevision: common.retrievalPolicyRevision, acePlaybookRevision: 'readonly-mixed-replay-v1',
          codeFeatureSnapshots: [snapshot], externalDocFeatureSnapshots: [docFeatureSnapshot, ...(denseSnapshot ? [denseSnapshot] : [])], externalDocQueryBindings: denseQueryBindings });
        codeDocDiagnostic.manifestChecksum = codeDocManifestForReadback.identityChecksum;
      }
      codeFeatureSnapshotDiagnostic = { checksum: snapshot.snapshotChecksum, ordinalMapChecksum: codeMap.ordinalMapChecksum,
        rows: snapshot.rowCount, lexicalMeasured: snapshot.rows.filter(row => row.lexicalRelevance !== null).length,
        semanticMeasured: snapshot.rows.filter(row => row.semanticRelevance !== null).length,
        workspaceAdmission: workspaceAuthority.status === 'TRUSTED' && workspaceAuthority.workspaceRevision === codeMap.workspaceRevision
          ? 'TRUSTED_MATCH' : 'UNPROVEN' };
    }

    const belief = projection.routingDiagnostic;
    if (belief?.schema !== 'atlas.cognitive-hmm-belief.v1' || belief.fsmAuthorityPreserved !== true
      || belief.canonicalAuthority !== false || !Number.isFinite(belief.posteriorSum) || Math.abs(belief.posteriorSum - 1) > 1e-6
      || typeof belief.topState !== 'string' || typeof belief.recommendedFsmAction !== 'string')
      throw Error('MIXED_HMM_DIAGNOSTIC_INVALID');
    // The diagnostic has no current workspace grant or validation receipt.
    const decision = estimateExecutionState(AtlasState.RETRIEVE, {
      lastTool: 'read-only-mixed-replay', lastToolSucceeded: true, retrievalConfidence: 0,
      evidenceCount: aligned.length, validationStatus: 'WARN', authFailure: false,
      revisionMismatch: true, tokenPressure: 0, iterationNumber: 0,
    });
    if (decision.allowMutation || decision.state !== AtlasState.RECOVER) throw Error('MIXED_FSM_GUARD_INVALID');
    routingDiagnostic = { status: 'ADVISORY_ONLY', topState: belief.topState,
      recommendedFsmAction: belief.recommendedFsmAction, executionAuthorized: false,
      policyState: decision.state, allowMutation: decision.allowMutation };
    const graphBelief = projection.graphRoutingDiagnostic;
    if (graphBelief?.schema !== 'atlas.cognitive-hmm-belief.v1' || graphBelief.fsmAuthorityPreserved !== true
      || graphBelief.canonicalAuthority !== false || Math.abs(graphBelief.posteriorSum - 1) > 1e-6)
      throw Error('MIXED_GRAPH_HMM_DIAGNOSTIC_INVALID');
    graphRecommendations.hmmAction = graphBelief.recommendedFsmAction;
    graphRecommendations.hmmBelief = graphBelief;
    for (const recommendation of graphRecommendations.recommendations)
      recommendation.suggestedAction = graphBelief.recommendedFsmAction;
    for (const recommendation of graphRecommendations.clusterRecommendations)
      recommendation.suggestedAction = graphBelief.recommendedFsmAction;
    lexicalRankFeatures = { featureNames: projection.featureNames, rows: aligned, checksum: hash(JSON.stringify([projection.featureNames, aligned])) };
  }
  let wholePrompt: { status: string; tokens: number | null; selected: number; rejectedCode: number; failure?: string } = {
    status: 'UNAVAILABLE', tokens: null, selected: 0, rejectedCode: rejectedPromptCode,
  };
  let promptSelection: { selectedIds: string[]; droppedIds: string[] } | null = null;
  const fusedPromptKeys = new Set(fused.fused.map(row => row.universeKey));
  const boundPromptItems = bindFusedPromptEvidenceV1(promptItems.filter(item => fusedPromptKeys.has(item.key)), fused.fused);
  // Measure the separate code/document diagnostic with its own fusion identity.
  if (codeDocDiagnostic && codeDocManifestForReadback && tokenizerEndpoint && tokenizerModel) {
    try {
      const diagnosticKeys = new Set(codeDocDiagnostic.selectedKeys);
      const diagnosticItems = promptItems.filter(item => diagnosticKeys.has(item.key));
      if (diagnosticItems.length !== diagnosticKeys.size) throw Error('CODE_DOC_EVIDENCE_MISSING');
      const byKey = new Map(diagnosticItems.map(item => [item.key, item.text]));
      let keys = [...codeDocDiagnostic.selectedKeys];
      let chat: Awaited<ReturnType<typeof readSerializedChatTokensV1>>;
      let selectedManifest = codeDocManifestForReadback;
      const budget = Math.min(4096, LLAMA_SERVER_CONTEXT_LIMIT_TOKENS - DEFAULT_RESERVED_OUTPUT_TOKENS);
      for (;;) {
        if (!keys.length) throw Error('CODE_DOC_PROMPT_BUDGET_EXHAUSTED');
        selectedManifest = buildCodeDocSelectedManifest!(keys);
        const rendered = [JSON.stringify(selectedManifest), ...keys.map(key => byKey.get(key)!)].join('\n');
        chat = await readSerializedChatTokensV1({ endpoint: tokenizerEndpoint, modelId: tokenizerModel,
          messages: [{ role: 'user', content: rendered }], timeoutMs: 5000 });
        if (chat.tokens <= budget) break;
        keys.pop();
      }
      if (!keys.some(key => key.startsWith('PACKET_CANDIDATE:')) || !keys.some(key => key.startsWith('EXTERNAL_DOC_CHUNK:')))
        throw Error('CODE_DOC_BOTH_LANES_REQUIRED');
      codeDocDiagnostic.selectedKeys = keys;
      codeDocDiagnostic.manifestChecksum = selectedManifest.identityChecksum;
      codeDocDiagnostic.promptReadback = { ...chat, status: chat.tokens <= Math.min(4096,
        LLAMA_SERVER_CONTEXT_LIMIT_TOKENS - DEFAULT_RESERVED_OUTPUT_TOKENS) ? 'WITHIN_BUDGET' : 'OVER_BUDGET' };
    } catch (error) {
      codeDocDiagnostic.promptReadback = { status: 'UNAVAILABLE', tokens: null, promptSha256: null,
        tokenSha256: null, modelId: tokenizerModel, failure: error instanceof Error ? error.message : 'TOKEN_READBACK_UNAVAILABLE' };
    }
  }
  // Exercise the canonical order-preserving fallback without inventing learned scores.
  const sourceByKey = new Map([
    ...readback.citations.map(row => ['EXTERNAL_DOC_CHUNK:' + row.chunkId, row.url] as const),
    ...documents.map(row => ['OPENSPEC_TASKCARD:' + row.candidateId, row.sourceRef] as const),
    ...rankDocuments.map(row => ['PACKET_CANDIDATE:' + row.canonicalId, row.sourceRef] as const),
  ]);
  const textByKey = new Map(boundPromptItems.map(row => [row.id, row.text]));
  const fallbackCandidates = fused.fused.filter(row => textByKey.has(row.universeKey)).map((row, index) => {
    const sourceRef = sourceByKey.get(row.universeKey);
    if (!sourceRef) throw Error('FALLBACK_SOURCE_IDENTITY_MISSING');
    return { packetKey: row.universeKey, sourceRef, content: textByKey.get(row.universeKey)!, retrievedRank: index + 1 };
  });
  const fallback = retrievalOrderFallback(fallbackCandidates, 'LEARNED_RANKING_NOT_QUALIFIED');
  if (fallback.ranked.length !== fallbackCandidates.length || fallback.ranked.some((row, index) =>
    row.packetKey !== fallbackCandidates[index]!.packetKey || row.rankAfter !== index + 1
    || row.scoreMethod !== 'RETRIEVAL_ORDER_FALLBACK')) throw Error('FALLBACK_IDENTITY_MISMATCH');
  const fallbackReceipt = { method: 'RETRIEVAL_ORDER_FALLBACK', reason: fallback.fallbackReason,
    fusionChecksum: fused.fusionChecksum, candidateKeys: fallback.ranked.map(row => row.packetKey),
    learnedScoresUsed: false, canonicalAuthority: false };
  const fallbackChecksum = canonicalSha256V1(fallbackReceipt);
  const fingerprint = verifyQueryFingerprintV1(buildQueryFingerprintV1({ requestId, query,
    normalizerRevision: 'query-fingerprint-v1' }));
  const diagnosticTrace = { scope: 'READ_ONLY_DIAGNOSTIC', queryFingerprint: fingerprint.checksum,
    queryChecksum: fingerprint.queryChecksum, fusionChecksum: fused.fusionChecksum, fallbackChecksum,
    candidateKeys: fallbackReceipt.candidateKeys, fusionElapsedMs, independentlyReviewed: false,
    productionTrace: false, promotionEligible: false };
  const diagnosticTraceChecksum = canonicalSha256V1(diagnosticTrace);
  if (tokenizerEndpoint && tokenizerModel) {
    try {
    const checked = await selectAndValidatePromptWithTokenizerV1({
      items: boundPromptItems,
      promptPrefix: serialized, modelId: tokenizerModel, endpoint: tokenizerEndpoint,
      contextWindow: 4096, generationReserve: 0, timeoutMs: 5000,
    });
    wholePrompt = { status: checked.wholePromptTokens <= 4096 ? 'WITHIN_BUDGET' : 'OVER_BUDGET',
      tokens: checked.wholePromptTokens, selected: checked.selection.selected.length, rejectedCode: rejectedPromptCode };
    promptSelection = { selectedIds: checked.selection.selected.map(row => row.item.id), droppedIds: checked.selection.droppedIds };
    } catch (error) {
      wholePrompt.failure = error instanceof Error ? error.message : 'TOKENIZER_UNAVAILABLE';
    }
  }
  const selectedKeySet = new Set(promptSelection?.selectedIds ?? []);
  const selectedUniverseKeys = fused.fused.filter(row => selectedKeySet.has(row.universeKey)).map(row => row.universeKey);
  const selectedTaskBinding = qualifiedBinding && selectedUniverseKeys.includes('OPENSPEC_TASKCARD:' + qualifiedBinding.logicalTaskKey)
    ? qualifiedBinding : undefined;
  const selectedManifest = selectedUniverseKeys.length ? buildCrossCorpusContextManifestV1({
    query, requestId, tokenBudget: 4096, fusion: fused,
    lanes: [{ selection: docSelection, universe: docUniverse, logicalLane: 'LEXICAL' }, ...(denseDocSelection ? [{ selection: denseDocSelection, universe: denseUniverse, logicalLane: 'SEMANTIC' as const }] : []),
      { selection: taskSelection, universe: taskUniverse }, ...(codeSelection && codeUniverse ? [{ selection: codeSelection, universe: codeUniverse }] : [])],
    retrievalPolicyRevision: common.retrievalPolicyRevision, acePlaybookRevision: 'readonly-mixed-replay-v1',
    selectedUniverseKeys, externalDocFeatureSnapshots: [docFeatureSnapshot, ...(denseSnapshot ? [denseSnapshot] : [])], externalDocQueryBindings: denseQueryBindings, ...(codeUniverse && codeFeatureSnapshot ? { codeFeatureSnapshots: [codeFeatureSnapshot] } : {}),
    ...(selectedTaskBinding ? { taskBinding: selectedTaskBinding } : {}),
  }) : null;
  if (selectedManifest) verifyContextManifestV2Selection(selectedManifest, {
    snapshotId: fused.fusionChecksum, ordinalMapChecksum: fused.fusionChecksum,
    selectedOrdinals: fused.fused.flatMap((row, index) => selectedKeySet.has(row.universeKey) ? [index] : []),
  });
  let selectedPromptReadback: { status: string; tokens: number | null; sha256: string | null; failure?: string } = {
    status: 'UNAVAILABLE', tokens: null, sha256: null,
  };
  let diagnosticPromptPlan: { checksum: string; manifestChecksum: string; segmentCount: number; tokenizerIdentity: string } | null = null;
  let diagnosticChatTokenReadback: { status: string; tokens: number | null; promptSha256: string | null; tokenSha256: string | null; modelId: string | null; failure?: string } = {
    status: 'UNAVAILABLE', tokens: null, promptSha256: null, tokenSha256: null, modelId: tokenizerModel,
  };
  if (selectedManifest && tokenizerEndpoint && tokenizerModel) {
    try {
    const textByKey = new Map(boundPromptItems.map(item => [item.id, item.text]));
    const rendered = [JSON.stringify(selectedManifest), ...selectedUniverseKeys.map(key => textByKey.get(key)!)].join('\n');
    try {
      const chat = await readSerializedChatTokensV1({ endpoint: tokenizerEndpoint, modelId: tokenizerModel,
        messages: [{ role: 'user', content: rendered }], timeoutMs: 5000 });
      diagnosticChatTokenReadback = { ...chat, status: chat.tokens <= Math.min(4096, LLAMA_SERVER_CONTEXT_LIMIT_TOKENS - DEFAULT_RESERVED_OUTPUT_TOKENS) ? 'WITHIN_BUDGET' : 'OVER_BUDGET' };
    } catch (error) {
      diagnosticChatTokenReadback.failure = error instanceof Error ? error.message : 'CHAT_TOKEN_READBACK_UNAVAILABLE';
    }
    const tokens = await countLlama8090TokensV1({ text: rendered, modelId: tokenizerModel,
      endpoint: tokenizerEndpoint, timeoutMs: 5000 });
    selectedPromptReadback = { status: tokens <= 4096 ? 'WITHIN_BUDGET' : 'OVER_BUDGET', tokens, sha256: hash(rendered) };
    if (tokens <= 4096) {
      const endpoint = tokenizerEndpoint;
      const response = await fetch(`${endpoint}/props`, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('SYNTHESIS_TOKENIZER_IDENTITY_UNAVAILABLE');
      const props = await response.json() as { model_path?: string; build_info?: string; model_alias?: string };
      if (!props.model_path || !props.build_info) throw new Error('SYNTHESIS_TOKENIZER_IDENTITY_UNAVAILABLE');
      // Runtime identity is diagnostic; it does not attest tokenizer artifact bytes.
      const tokenizerIdentity = 'runtime-props:' + hash(JSON.stringify([props.model_path, props.build_info, props.model_alias ?? null]));
      const count = (text: string) => countLlama8090TokensV1({ text, modelId: tokenizerModel!, endpoint, timeoutMs: 5000 });
      const segments: PromptPlanSegmentV1[] = [];
      const assignedEvidenceRefs = new Set<string>();
      const manifestText = JSON.stringify(selectedManifest);
      segments.push({ ordinal: 0, kind: 'INSTRUCTION' as const, packetKey: null, evidenceRefs: [],
        contentChecksum: hash(manifestText), tokenCount: await count(manifestText) });
      for (const key of selectedUniverseKeys) {
        const row = fused.fused.find(candidate => candidate.universeKey === key)!;
        const body = textByKey.get(key)!;
        const evidenceRefs = row.evidenceRefs.filter(ref => !assignedEvidenceRefs.has(ref));
        evidenceRefs.forEach(ref => assignedEvidenceRefs.add(ref));
        segments.push({ ordinal: segments.length, kind: 'EVIDENCE', packetKey: key,
          evidenceRefs, contentChecksum: hash(body), tokenCount: await count(body) });
      }
      // This envelope binds the diagnostic manifest only; it grants no production admission.
      const admission = { manifest: selectedManifest,
        selectedOrdinalSetChecksum: selectedManifest.identityInput.selectedOrdinalSetChecksum,
        sourceRevisionSetChecksum: canonicalSha256V1({ schema: 'atlas.ace-context-source-revision-set.v1',
          revisions: [...new Set(selectedManifest.identityInput.sourceRevisionBindings!.map(b => b.sourceRevision))].sort() }),
        canonicalAuthority: false as const };
      const { promptPlan: plan } = buildManifestBoundPromptPlanV1({ admission,
        tokenizerRevision: tokenizerIdentity, promptTemplateRevision: 'readonly-mixed-render-v1',
        instructionRevision: 'readonly-manifest-prefix-v1', modelRevision: tokenizerIdentity, adapterRevision: null,
        toolSchemaRevision: 'readonly-no-tools-v1', systemPolicyRevision: 'readonly-diagnostic-v1',
        stablePrefix: manifestText, segments, contextLimitTokens: LLAMA_SERVER_CONTEXT_LIMIT_TOKENS,
        reservedOutputTokens: DEFAULT_RESERVED_OUTPUT_TOKENS, maxInputTokens: 4096 });
      diagnosticPromptPlan = { checksum: plan.checksumSha256, manifestChecksum: plan.contextManifestChecksum,
        segmentCount: plan.segments.length, tokenizerIdentity };
    }
    } catch (error) {
      selectedPromptReadback = { status: 'UNAVAILABLE', tokens: null, sha256: null,
        failure: error instanceof Error ? error.message : 'TOKENIZER_UNAVAILABLE' };
      diagnosticPromptPlan = null;
    }
  }
  // Record the actual diagnostic stages. A blocked authority gate prevents a production execution receipt.
  const stageNodes = [
    { dagNodeId: 'fusion', inputChecksum: hash(query), outputChecksum: fused.fusionChecksum },
    ...(lexicalRankFeatures ? [{ dagNodeId: 'lexical-features', inputChecksum: fused.fusionChecksum, outputChecksum: lexicalRankFeatures.checksum }] : []),
    ...(routingDiagnostic ? [{ dagNodeId: 'state-policy', inputChecksum: lexicalRankFeatures!.checksum,
      outputChecksum: hash(JSON.stringify(routingDiagnostic)) }] : []),
    { dagNodeId: 'rank-fallback', inputChecksum: fused.fusionChecksum, outputChecksum: fallbackChecksum },
    ...(selectedManifest && routingDiagnostic ? [{ dagNodeId: 'diagnostic-context', inputChecksum: fused.fusionChecksum,
      outputChecksum: selectedManifest.identityChecksum }] : []),
    ...(diagnosticPromptPlan && selectedManifest && routingDiagnostic ? [{ dagNodeId: 'prompt-plan',
      inputChecksum: selectedManifest.identityChecksum, outputChecksum: diagnosticPromptPlan.checksum }] : []),
  ];
  const diagnosticDag = buildPrefillDagExecutionReceiptV1({ requestId,
    pipelineChecksum: canonicalSha256V1({ schema: 'atlas.readonly-mixed-stage-list.v1', nodes: stageNodes.map(n => n.dagNodeId) }),
    nodes: stageNodes.map(node => ({ ...node, nodeRevision: 'readonly-mixed-replay-v1' })),
    status: 'BLOCKED_LINEAGE', canonicalAuthority: false, writesPerformed: false, producerRevision: 'readonly-mixed-replay-v1' });
  verifyPrefillDagExecutionReceiptV1(JSON.parse(JSON.stringify(diagnosticDag)));
  // Execute the existing read-only DAG owner against the actual computed artifacts.
  // Each handler checks its upstream checksum. Missing admission remains a hard gate.
  const artifacts: Record<string, unknown> = { fusion: fused.fusionChecksum,
    ...(lexicalRankFeatures ? { 'lexical-features': lexicalRankFeatures.checksum } : {}),
    ...(routingDiagnostic ? { 'state-policy': hash(JSON.stringify(routingDiagnostic)) } : {}),
    'rank-fallback': fallbackChecksum,
    ...(selectedManifest && routingDiagnostic ? { 'diagnostic-context': selectedManifest.identityChecksum } : {}),
    ...(diagnosticPromptPlan && selectedManifest && routingDiagnostic ? { 'prompt-plan': diagnosticPromptPlan.checksum } : {}) };
  const dependencyMap: Record<string, string[]> = { fusion: [], 'lexical-features': ['fusion'],
    'state-policy': ['lexical-features'], 'rank-fallback': ['fusion'], 'diagnostic-context': ['rank-fallback'], 'prompt-plan': ['diagnostic-context'] };
  const ids = stageNodes.map(node => node.dagNodeId);
  if (ids.some(id => !(id in artifacts)) || Object.keys(artifacts).length !== ids.length)
    throw Error('DAG_ARTIFACT_STAGE_MISMATCH');
  const dagExecution = await executeContextToolDagV1({ schema: 'atlas.context-tool-dag.v1',
    workflowId: 'readonly-mixed-replay', workflowRevision: 1, requestId,
    workspaceRevision: codeWorkspaces.size === 1 ? [...codeWorkspaces][0]! : corpus.taskCardCorpus.source.workspaceRevision,
    graphRevision: null, canonicalWritesAllowed: false, producerRevision: 'readonly-mixed-replay-v1',
    nodes: ids.map(id => ({ nodeId: id, kind: id === 'fusion' ? 'RETRIEVAL' : id === 'prompt-plan' ? 'MATERIALIZE' : 'VALIDATE',
      dependsOn: dependencyMap[id]!.filter(dep => ids.includes(dep)), canonicalIds: [], toolName: null,
      readOnly: true, requiresExactPromotion: false, requiresValidation: true, maxAttempts: 1 })) },
    Object.fromEntries(ids.map(id => [id, async ({ inputs, signal }: { inputs: Record<string, unknown>; signal: AbortSignal }) => {
      signal.throwIfAborted();
      for (const [key, value] of Object.entries(inputs)) if (value !== artifacts[key]) throw Error('DAG_ARTIFACT_LINEAGE_MISMATCH');
      if (id === 'fusion' && canonicalSha256V1({ schema: 'atlas.readonly-mixed-stage-list.v1', nodes: ids })
        !== diagnosticDag.pipelineChecksum) throw Error('DAG_STAGE_LIST_MISMATCH');
      if (id === 'lexical-features') {
        if (!lexicalRankFeatures || hash(JSON.stringify([lexicalRankFeatures.featureNames, lexicalRankFeatures.rows]))
          !== lexicalRankFeatures.checksum) throw Error('DAG_FEATURE_CHECKSUM_MISMATCH');
        assessReadonlyRankCoverageV1(lexicalRankFeatures.rows);
      }
      if (id === 'state-policy' && (!routingDiagnostic || routingDiagnostic.allowMutation
        || routingDiagnostic.executionAuthorized)) throw Error('DAG_POLICY_NOT_READONLY');
      if (id === 'rank-fallback' && canonicalSha256V1(fallbackReceipt) !== fallbackChecksum) throw Error('DAG_FALLBACK_CHECKSUM_MISMATCH');
      if (id === 'diagnostic-context') {
        if (!selectedManifest) throw Error('DAG_MANIFEST_MISSING');
        verifyContextManifestV2Selection(selectedManifest, { snapshotId: fused.fusionChecksum,
          ordinalMapChecksum: fused.fusionChecksum,
          selectedOrdinals: fused.fused.flatMap((row, index) => selectedKeySet.has(row.universeKey) ? [index] : []) });
      }
      if (id === 'prompt-plan' && (!diagnosticPromptPlan || !selectedManifest
        || !/^[a-f0-9]{64}$/.test(diagnosticPromptPlan.checksum)
        || diagnosticPromptPlan.manifestChecksum !== selectedManifest.identityChecksum
        || selectedPromptReadback.status !== 'WITHIN_BUDGET')) throw Error('DAG_PROMPT_LINEAGE_INVALID');
      return artifacts[id];
    }])), { maxConcurrency: 2, nodeTimeoutMs: 5000 });
  const report = {
    schema: 'atlas.mixed-lexical-readonly-replay.v1',
    status: manifest && codeSelection ? 'MIXED_CODE_DOC_TASK_CONTEXT_DIAGNOSTIC' : manifest ? 'MIXED_FUSION_DOC_CONTEXT_PROVEN' : 'BLOCKED',
    identity, head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    querySha256: queryDigest, docMode: search.mode, docFtsMode, citationStatus: readback.status,
    docFtsEvidence: { owner: 'POSTGRES_TS_RANK', snapshotChecksum: docFtsSnapshotChecksum,
      queryChecksum: docMap.queryChecksum, ordinalMapChecksum: docMap.ordinalMapChecksum, frozenChecksum: frozenDocs.checksum,
      ordinalMapSha256: frozenDocs.ordinalMapSha256, bindings: docFtsBindings, canonicalAuthority: false },
    documentVersionScope: docProduct ? { product: docProduct, version: docVersion, status: 'REQUEST_FILTER_MATCHED', runtimeCompatibility: docRuntimeBinding.status, runtimeVersion: docRuntimeBinding.actual }
      : { product: null, version: null, status: 'UNQUALIFIED_DIAGNOSTIC' },
    docCount: docMap.rowCount, taskCount: taskMap.rowCount, staleTasksExcluded: staleTasks, codeDocDiagnostic,
    code: { retrieved: codeResult.packets.length, deployedBm25Nominations: goBm25Requests.length,
      contextSelectionStatus: codeMap && !codeUniverse ? 'WORKSPACE_REVISION_MISMATCH' : codeUniverse ? 'SAME_WORKSPACE_UNPROVEN' : 'NO_CODE_UNIVERSE',
      deployedBm25ResponseSha256: goBm25Sha ?? null, exactSymbolNominations: symbolRequests.length,
      lineageQualified: codeLineage.filter(r => r.status === 'CHUNK_REVISION_QUALIFIED').length,
      localByteVerified: codeRows.length, rejected: codeRejected, missingRevision: codeResult.packets.length - lexicalRequests.length,
      ordinalChecksum: codeMap?.ordinalMapChecksum ?? null,
      workspaceCurrentness: workspaceAuthority.status === 'TRUSTED' && codeMap?.workspaceRevision === workspaceAuthority.workspaceRevision
        ? 'TRUSTED_MATCH' : 'UNPROVEN',
      refs: codeRows.map(r => ({ canonicalChunkId: r.canonicalChunkId, packetKey: r.packetKey, sourceRef: r.sourceRef,
        sourceRevision: r.sourceRevision, workspaceRevision: r.workspaceRevision })) },
    workspaceAuthority: { status: workspaceAuthority.status, reason: workspaceAuthority.status === 'UNAVAILABLE' ? workspaceAuthority.reason : null },
    taskWorkspaceRevision: taskMap.workspaceRevision, taskWorkspaceCurrentness: workspaceAuthority.status === 'TRUSTED'
      && taskMap.workspaceRevision === workspaceAuthority.workspaceRevision ? 'TRUSTED_MATCH' : 'UNPROVEN',
    taskScorer: 'BM25_REFERENCE_SOURCE_BLOCKS', docOrdinalChecksum: docMap.ordinalMapChecksum,
    graphRecommendations, columnarDiagnostic, taxonomyDiagnostic: { status: 'PROPOSAL_ONLY', graphInputSeedCount: graphSeedIds.length,
      graphQualifiedSeedCount: graphReport.results[0]?.seedCount ?? 0,
      graphStatus: graphReport.results[0]?.status ?? (graphReport.results[0]?.converged ? 'CONVERGED' : 'NOT_CONVERGED'),
      graphReportSha256: hash(graphBytes), graphReportUtf8: graphBytes.toString('utf8'), graphRevision: graphReport.graphRevision,
      graphSnapshotChecksum: graphReport.snapshotChecksum ?? null,
      graphExpanded: [...hypergraphCanary.entries()].map(([taskId, binding]) => ({ taskId, ...binding })),
      currentGraphExpanded: [...currentGraphBindings.entries()].map(([taskId, binding]) => ({ taskId, ...binding })),
      graphHistoricalOnlyCount: hypergraphCanary.size - currentGraphBindings.size,
      boundCards: taxonomyBindings.filter(b => b.status === 'PROPOSAL_ONLY').length,
      unboundCards: taxonomyBindings.filter(b => b.status === 'UNBOUND').length,
      nominated: taxonomyBindings.filter(b => taskHits.some((hit: any) => hit.card.stableKey === b.stableKey))
        .map(b => ({ ...b, centroidSummary: b.cluster ? taxonomyCentroids.get(b.cluster) ?? null : null,
          semanticTextCluster: b.taxonomyTaskId ? semanticClusters.get(b.taxonomyTaskId) ?? null : null,
          structuralObservation: b.taxonomyTaskId ? structuralCanary.get(b.taxonomyTaskId) ?? null : null,
          hypergraphWitness: b.taxonomyTaskId ? hypergraphCanary.get(b.taxonomyTaskId) ?? null : null })),
      graphCanaryMatched: hypergraphCanary.size > 0,
      rankingAuthority: false },
    eg2Canary: { receiptSha256: canarySha ?? null, matchedCitations: cosineById.size,
      unavailableCitations: canaryBindings.length - cosineById.size, productionAdmission: false },
    taskOrdinalChecksum: taskMap.ordinalMapChecksum, fusionChecksum: fused.fusionChecksum,
    ablations, ablationScope: 'SAME_SEALED_SELECTION_COVERAGE_ONLY_NO_RELEVANCE_LABELS',
    fusedKeys: fused.fused.map(row => row.universeKey), docManifestChecksum: manifest?.identityChecksum ?? null,
    taskBindingStatus: taskBinding.status,
    mixedTaskWorkspaceStatus: mixedTaskWorkspaceMatches ? 'TRUSTED_MATCH' : 'UNPROVEN_OR_MIXED',
    taskBoundDocumentManifestProven: Boolean(manifest?.identityInput.taskBinding),
    mixedContextManifestProven: true, mixedManifestChecksum: mixedManifest.identityChecksum,
    docFeatureSnapshotChecksum: docFeatureSnapshot.snapshotChecksum,
    denseDocFeatureEvidence: denseSnapshot && docQueryBinding ? {
      status: 'DIAGNOSTIC_PARITY_UNPROVEN', snapshotChecksum: denseSnapshot.snapshotChecksum,
      ordinalMapChecksum: denseSnapshot.ordinalMapChecksum, rowCount: denseSnapshot.rowCount,
      selectedChunkIds: denseCandidates.filter(row =>
        selectedKeySet.has('EXTERNAL_DOC_CHUNK:' + row.chunkId)).map(row => row.chunkId),
      queryBinding: docQueryBinding, producerRevision: denseSnapshot.producerRevision,
    } : null,
    codeFeatureBoundToMixedManifest: Boolean(codeUniverse && codeFeatureSnapshot),
    codeFeatureBoundToDiagnosticManifest: Boolean(codeDocManifestForReadback?.identityInput.evidenceRevisions.featureRevision),
    serializedManifestTokenReadback: tokenReadback,
    diagnosticWholePromptTokenReadback: wholePrompt,
    promptEvidenceBinding: { scoreOwner: 'SEARCH_RUNTIME_RRF', graphAndQuality: 'UNAVAILABLE',
      count: boundPromptItems.length, checksum: hash(JSON.stringify(boundPromptItems.map(({ id, relevanceScore }) => [id, relevanceScore]))) },
    promptSelection, verifiedCodeSpans, selectedManifestChecksum: selectedManifest?.identityChecksum ?? null,
    selectedUniverseKeys, selectedManifest, codeFeatureSnapshotDiagnostic, diagnosticChatTokenReadback,
    diagnosticBudget: { aceInputLimit: 4096, contextLimit: LLAMA_SERVER_CONTEXT_LIMIT_TOKENS, reservedOutput: DEFAULT_RESERVED_OUTPUT_TOKENS, basis: 'PLAN_DEFAULTS_RUNTIME_CAPACITY_UNVERIFIED' },
    selectedSymbolEvidence: earlySymbolEvidence.filter(row => selectedKeySet.has('PACKET_CANDIDATE:' + row.canonicalId)),
    selectedTaskBinding: Boolean(selectedTaskBinding), selectedPromptReadback, diagnosticPromptPlan, lexicalRankFeatures, codeEg2Receipt, oboDiagnostics, treeRankDiagnostics, structuralDiagnostics, facetDiagnostic, routingDiagnostic, rankEligibility, fallbackReceipt, fallbackChecksum, diagnosticTrace, diagnosticTraceChecksum, diagnosticDag, dagExecution,
    productionAdmission: false, writesPerformed: false,
  };
  await client.query('ROLLBACK');
  mkdirSync('.tmp/review', { recursive: true });
  const output = process.argv.find(arg => arg.startsWith('--output='))?.slice('--output='.length)
    ?? '.tmp/review/goal-mixed-lexical-readonly-v1.json';
  if (!/^\.tmp\/review\/[a-zA-Z0-9._-]+\.json$/.test(output)) throw new Error('SCRATCH_OUTPUT_REQUIRED');
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  try { await client.query('ROLLBACK'); } catch {}
  throw error;
} finally { await client.end(); await closeConnections(); }
import { parse } from 'yaml';
