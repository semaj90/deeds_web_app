#!/usr/bin/env node
// P2 (doc-knowledge-consolidation): owner proposals for the 11 pipeline stages that have no capability in
// docs/architecture/runtime-ownership-registry.json. Read-only and PROPOSAL_ONLY: it never edits the registry
// (adding an owner is an operator decision). Candidates are hand-picked from code search; the evidence columns
// (file exists, non-test importer count, test file present, last commit date) are computed mechanically.
// Writes docs/reports/runtime-ownership-gap-proposals-v1.{json,md}. --check exits 1 if the report is stale.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REGISTRY = 'docs/architecture/runtime-ownership-registry.json';
const SEARCH_ROOTS = ['sveltekit-frontend/src', 'sveltekit-frontend/scripts', 'scripts', 'python', 'packages', 'services'];

/** Registry vocabulary plus the challenger labels audit-runtime-ownership.mjs accepts. */
export const CLASSIFICATIONS = ['CANONICAL_OWNER', 'BACKEND', 'ADAPTER', 'EXPERIMENT', 'COMPATIBILITY', 'FIXTURE_ONLY', 'DEAD', 'OPTIONAL_CHALLENGER'];
/** PROPOSED_OWNER: one clear candidate. COVERED_BY_EXISTING: an existing registry capability already owns it. UNRESOLVED: peers, needs an operator decision. */
export const VERDICTS = ['PROPOSED_OWNER', 'COVERED_BY_EXISTING', 'UNRESOLVED'];

/** [stage, verdict, note, candidates: [path, export|null, proposedClassification, why, searchToken?]] (token overrides a shared export name) */
export const STAGES = [
  ['kmeans_som_clustering', 'UNRESOLVED',
    'Recommendation: split into kmeans_clustering (one executor: cuVS run_cuvs_soft_kmeans, proposable owner) and som_routing (no owner yet). A 2026-12-10 multiline search for UPDATE ... SET som_* found at least 20 writer scripts under scripts/atlas (search hit its time limit, so the count is a floor), including Qdrant-sourced and heuristic backfills (phase-1b-sync-som-from-qdrant, phase-1b-som-backfill-heuristic). SOM stays routing-only; name a single SOM writer before registering it.',
    [
      ['python/atlas_compute/cluster_softmax.py', 'run_cuvs_soft_kmeans', 'CANONICAL_OWNER', 'CLAUDE.md: KMeans executor is cuVS (WSL atlas-rapids-cu13).'],
      ['python/atlas_compute/som.py', 'SomReceipt', 'BACKEND', 'SOM lattice with receipts and checksums.'],
      ['python/atlas_compute/gpu_mini_fabric/atlas_som_lite_v1.py', null, 'EXPERIMENT', 'GPU mini-fabric SOM lite.'],
    ]],
  ['recommendations', 'PROPOSED_OWNER',
    'One ranker plus its evidence bundle. Low-rank sampling inside the bundle stays challenger evidence.',
    [
      ['sveltekit-frontend/src/lib/server/atlas/recommendations/contextual-candidate-ranker-v1.ts', 'recommendContextualCandidatesV1', 'CANONICAL_OWNER', 'Named in the P2 plan; called from search-runtime top-k and classification control plane.'],
      ['sveltekit-frontend/src/lib/server/atlas/recommendations/recommendation-evidence-bundle-v1.ts', null, 'BACKEND', 'Evidence bundle used by the ranker.'],
    ]],
  ['fsm_hmm_mapping', 'UNRESOLVED',
    'Recommendation: owner = scripts/atlas/runtime-mcp-tool-selector.mjs, loaded at runtime by src/mcp/server.ts and routes/api/acp/tools. Finding: routes/api/tools/search imports selectTool from hmm-tool-selector.ts, so the HMM selector that CLAUDE.md calls CHALLENGER_ONLY (DEFER-VIBRETI-01) is also served by a live route: a second tool-selection path. Decide whether that route is demo-only or must route through the canonical selector. XState machines are UI orchestration, not this stage.',
    [
      ['sveltekit-frontend/src/lib/server/analysis/k-best-viterbi.ts', null, 'OPTIONAL_CHALLENGER', 'Decoder kernel.'],
      ['sveltekit-frontend/src/lib/server/retrieval/hmm-tool-selector.ts', null, 'OPTIONAL_CHALLENGER', 'HMM tool selector; imported by live route api/tools/search (second selection path).'],
      ['sveltekit-frontend/src/lib/server/retrieval/mcp-tool-viterbi-bridge-v1.ts', null, 'OPTIONAL_CHALLENGER', 'MCP bridge, canonicalAuthority:false.'],
      ['scripts/atlas/runtime-mcp-tool-selector.mjs', null, 'CANONICAL_OWNER', 'Current production query-to-tool selection (Qdrant tool_manifest, registry fallback).'],
    ]],
  ['couchdb_storage', 'PROPOSED_OWNER',
    'Recommendation: register couchdb_storage as an optional, non-authoritative store whose owner is the config resolver resolveCouchDbConfigV1 (couchdb-config.ts); CouchDB is never the registry or truth (CLAUDE.md storage decision tree). 2026-12-10 count: 30 non-test files in sveltekit-frontend/src touch CouchDB (COUCHDB_URL, :5984 or the config module) but only 14 import the resolver, so about 16 build their own connection: consolidation candidates. CouchDB 3.3.3 is live on :5984.',
    [
      ['sveltekit-frontend/src/lib/server/config/couchdb-config.ts', 'resolveCouchDbConfigV1', 'CANONICAL_OWNER', 'Shared connection config; 14 importers.'],
      ['sveltekit-frontend/src/lib/server/agents/regen/writers/couchdb-writer.ts', null, 'ADAPTER', 'Card writer.'],
      ['sveltekit-frontend/src/lib/server/graph/couchdb-pagerank.ts', null, 'ADAPTER', 'PageRank over CouchDB; the canonical PageRank owner is graph_analysis.'],
    ]],
  ['openai_facade', 'PROPOSED_OWNER',
    'One route and one implementation, documented in CLAUDE.md "OpenAI-Compatible v1 Facade".',
    [
      ['sveltekit-frontend/src/lib/server/ai/openai-facade.ts', 'runChatCompletion', 'CANONICAL_OWNER', 'Imported by routes/api/v1/chat/completions.'],
      ['sveltekit-frontend/src/routes/api/v1/chat/completions/+server.ts', 'POST', 'ADAPTER', 'HTTP surface.'],
    ]],
  ['materializer', 'UNRESOLVED',
    'Two different jobs that share the export name materializePacket: ace-materializer projects validated packets to Qdrant/Redis mirrors; packet-materializer-pipeline is the Postgres-first truth flow (write, invalidate, emit). Neither has a runtime caller (tests and audit scripts only; audit-dormant-writer-admission-v1.mjs lists the ACP one as dormant). Recommendation: two capabilities (mirror projection vs truth-flow writer); register neither as owner until a caller is admitted.',
    [
      ['sveltekit-frontend/src/lib/server/ace/ace-materializer.ts', 'materializePacket', 'EXPERIMENT', 'Mirror projection writer (Qdrant + bifrost:sem:packet). Dormant: no runtime caller.', 'ace/ace-materializer'],
      ['sveltekit-frontend/src/lib/server/acp/packet-materializer-pipeline.ts', 'materializePacket', 'EXPERIMENT', 'Postgres-first 5-step truth-flow writer. Dormant: no runtime caller.', 'acp/packet-materializer-pipeline'],
    ]],
  ['indexing', 'PROPOSED_OWNER',
    'Analyzed 2026-12-10 from docs/reports/semantic-768-writer-ownership-followup-20261003.json (18 writers, verdict OWNER_NOT_PROVEN; it predates the EG2 decision). Per surface: (1) EG2 target table codebase_chunk_eg2_embeddings has exactly one grant-guarded writer, build-eg2-index-batch-v1.mts: propose it as CANONICAL_OWNER for the EG2 representation; it never writes content_embedding_768. (2) EG1 content_embedding_768: 2 writers (1 guarded 15-row lineage backfill, 1 unguarded); frozen legacy, no promotion. (3) Legacy content_embedding (halfvec): 4 writers, 3 unguarded; historical. (4) atlas_packets.embedding: 11 unguarded writers, but that column is legacy and not the embedding source (CLAUDE.md schema split); classify all 11 COMPATIBILITY/DEAD in one sweep, never as owners. mirror-qdrant-to-postgres.ts writes Postgres FROM the Qdrant mirror (reverse truth direction), has no dry-run or apply flag, and no npm/task invoker: DEAD, archive candidate, must not be run.',
    [
      ['scripts/atlas/build-eg2-index-batch-v1.mts', null, 'CANONICAL_OWNER', 'Only insert into codebase_chunk_eg2_embeddings; grant-guarded.'],
      ['sveltekit-frontend/src/routes/api/codebase-index/index-stream/+server.ts', 'POST', 'COMPATIBILITY', 'EG1 chunk-index writer (frozen).'],
      ['scripts/atlas/index-full-repo-for-search.mjs', null, 'COMPATIBILITY', 'EG1 chunk-index writer (frozen).'],
      ['sveltekit-frontend/scripts/batch-upsert-codeintel.mjs', null, 'COMPATIBILITY', 'EG1 chunk-index writer (frozen).'],
      ['sveltekit-frontend/scripts/mirror-qdrant-to-postgres.ts', null, 'DEAD', 'Writes Postgres from Qdrant (reverse truth direction); unguarded, no invoker. Archive candidate; never run.'],
    ]],
  ['concat_synthesis', 'COVERED_BY_EXISTING',
    'Concatenation is ace_context_assembler (context-assembler.ts); answer synthesis is the facade calling llama-server :8090. Finding: a second exported assembleACEContext exists in wiki/encyclopedia.ts with a different signature.',
    [
      ['sveltekit-frontend/src/lib/server/features/ai/ace/context-assembler.ts', 'assembleACEContext', 'CANONICAL_OWNER', 'Registry capability ace_context_assembler.', 'ace/context-assembler'],
      ['sveltekit-frontend/src/lib/server/wiki/encyclopedia.ts', 'assembleACEContext', 'COMPATIBILITY', 'Same export name, different contract; only caller is routes/api/wiki/encyclopedia. Rename candidate.', 'wiki/encyclopedia'],
    ]],
  ['qlora_training', 'UNRESOLVED',
    'Training is not authorized (plan rules). No trainer owner should be named until a training-artifact registry is approved. Checked 2026-12-10: the 2026-12-07 change (0ed0713fafc) CLOSED the routes rather than opening training. Every durable-write/export surface returns 409/503 QLORA_PERSISTED_VALIDATION_RECEIPT_REQUIRED with writesPerformed:false. The gate is a hard-coded `hasPersistedValidationReceiptOwnerV1() { return false }`, duplicated in the analytics route and rabbitmq-manager-fixed.ts; the missing piece is one immutable validation-receipt reader, which would replace both copies.',
    [
      ['python/parent_atlas_learning/task_prefill_ace_qlora_packet_v1.py', null, 'EXPERIMENT', 'QLoRA packet preparation.'],
      ['python/atlas_corpus_lib/atlas_corpus_lib/schema_validator_qlora.py', null, 'EXPERIMENT', 'Dataset schema validator.'],
      ['sveltekit-frontend/src/routes/api/qlora/generate/+server.ts', 'GET', 'COMPATIBILITY', 'Legacy evidence->JSONL export; closed 2026-12-07 (always 409, no DB read).'],
      ['sveltekit-frontend/src/routes/api/admin/qlora/+server.ts', 'POST', 'COMPATIBILITY', 'Admin status (GET trainingEligible:false); POST always 503, no writes.'],
      ['sveltekit-frontend/src/routes/api/analytics/qlora-dataset/+server.ts', 'POST', 'EXPERIMENT', 'Dataset candidate builder; dry-run allowed, durable writes, background distill and JSONL export refused by the receipt gate (spec: qlora-dataset-receipt-gate.route.spec.ts).'],
      ['sveltekit-frontend/src/lib/server/queue/rabbitmq-manager-fixed.ts', 'hasPersistedValidationReceiptOwnerV1', 'EXPERIMENT', 'qlora.distill consumer; dead-letters jobs while the gate is false. Second copy of the gate constant.'],
    ]],
  ['gan_validation', 'PROPOSED_OWNER',
    'CLAUDE.md names the GAN audit orchestrator (Postgres -> validate -> Postgres -> Redis invalidate -> NATS). The hooks are advisory and never authorize.',
    [
      ['packages/atlas-core/src/validation/gan-audit-integration.ts', null, 'CANONICAL_OWNER', 'GAN audit orchestrator.'],
      ['packages/atlas-core/src/validation/gan-deep-audit.ts', null, 'BACKEND', 'Deep audit checks.'],
      ['scripts/atlas/gan-validation-hook.mjs', null, 'ADAPTER', 'Advisory report only.'],
    ]],
  ['golden_labels_eval', 'PROPOSED_OWNER',
    'One workbench; P7 fixes its queue floor and synthetic-key fallback before it can be promoted.',
    [
      ['python/atlas_graph_runtime/golden_label_workbench_v1.py', null, 'CANONICAL_OWNER', 'Named in the P2 plan; has python/tests/test_golden_label_workbench_v1.py.'],
      ['scripts/atlas/build-golden-label-proposals-v1.mjs', null, 'ADAPTER', 'Builds proposals for review.'],
    ]],
];

const isTest = (p) => /(\.spec|\.test)\.[cm]?[jt]s$|(^|\/)tests?\/|(^|\/)test_[^/]+\.py$/.test(p);

function lastCommit(p) {
  try {
    return execFileSync('git', ['log', '-1', '--format=%cs', '--', p], { cwd: ROOT, encoding: 'utf8' }).trim() || null;
  } catch { return null; }
}

/** Token searched for a candidate: route URL for +server files, else the named export, else the module stem. */
export function searchToken(file, exp, override) {
  if (override) return override;
  if (file.includes('/routes/')) return file.split('/routes/')[1].replace(/\/\+server\.ts$/, '');
  if (exp && exp !== 'POST') return exp;
  return path.basename(file).replace(/\.[^.]+$/, '');
}

/** One rg pass for all tokens -> Map(token -> Set(file)). */
function mentionIndex(tokens) {
  let out = '';
  try {
    out = execFileSync('rg', ['-o', '--with-filename', '--no-line-number', '--no-messages', '-g', '!.archive/**', '-g', '!**/node_modules/**', '-g', '!**/docs/**', '-g', '!*.md', '-g', '!*.json', '-g', '!*.jsonl', '-F', ...tokens.flatMap((t) => ['-e', t]), ...SEARCH_ROOTS], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  } catch (e) {
    if (e.status !== 1) throw e;
  }
  const idx = new Map(tokens.map((t) => [t, new Set()]));
  for (const line of out.split(/\r?\n/)) {
    const i = line.lastIndexOf(':');
    if (i < 0) continue;
    const tok = line.slice(i + 1);
    if (idx.has(tok)) idx.get(tok).add(line.slice(0, i).replace(/\\/g, '/'));
  }
  return idx;
}

/** Mechanical evidence for one candidate. Importers = non-test files (other than itself) that mention its token. */
export function evidenceFor(file, token, idx) {
  const exists = existsSync(path.join(ROOT, file));
  const mentions = [...(idx.get(token) ?? [])].filter((p) => p !== file);
  return { exists, searchToken: token, importers: mentions.filter((p) => !isTest(p)).length, tests: mentions.filter(isTest).length, lastCommit: exists ? lastCommit(file) : null };
}

export function buildReport() {
  const registry = JSON.parse(readFileSync(path.join(ROOT, REGISTRY), 'utf8'));
  const tokens = [...new Set(STAGES.flatMap(([, , , cands]) => cands.map(([f, e, , , o]) => searchToken(f, e, o))))];
  const idx = mentionIndex(tokens);
  const stages = STAGES.map(([stage, verdict, note, cands]) => ({
    stage,
    inRegistry: Object.prototype.hasOwnProperty.call(registry.capabilities, stage),
    verdict,
    note,
    candidates: cands.map(([file, exp, classification, why, o]) => ({ file, export: exp, classification, why, ...evidenceFor(file, searchToken(file, exp, o), idx) })),
  }));
  return {
    schema: 'atlas.runtime-ownership-gap-proposals.v1',
    generator: 'scripts/atlas/runtime-ownership-gap-proposals-v1.mjs',
    status: 'PROPOSAL_ONLY',
    registryEdited: false,
    registry: REGISTRY,
    verdictCounts: Object.fromEntries(VERDICTS.map((v) => [v, stages.filter((s) => s.verdict === v).length])),
    stages,
  };
}

export function renderMarkdown(r) {
  const out = [
    '# Runtime ownership gap proposals (P2)',
    `**Status**: ${r.status} | **Registry edited**: no | **Generator**: \`${r.generator}\``,
    '',
    '## TL;DR',
    `Owner proposals for the 11 pipeline stages missing from \`${r.registry}\`: ${r.verdictCounts.PROPOSED_OWNER} with one clear owner, ${r.verdictCounts.COVERED_BY_EXISTING} already covered by an existing capability, ${r.verdictCounts.UNRESOLVED} needing an operator decision. Adding any of them to the registry is your call.`,
    '',
    '| Stage | Verdict | Proposed owner | Note |',
    '|---|---|---|---|',
  ];
  for (const s of r.stages) {
    const owner = s.candidates.filter((c) => c.classification === 'CANONICAL_OWNER').map((c) => `\`${c.file}\``).join('<br>') || '-';
    out.push(`| ${s.stage} | ${s.verdict} | ${owner} | ${s.note} |`);
  }
  out.push('', '## Candidate evidence', '| Stage | File | Class | Token | Exists | Importers | Tests | Last commit |', '|---|---|---|---|---|---|---|---|');
  for (const s of r.stages) for (const c of s.candidates) {
    out.push(`| ${s.stage} | \`${c.file}\`${c.export ? ` (${c.export})` : ''} | ${c.classification} | \`${c.searchToken}\` | ${c.exists ? 'yes' : 'NO'} | ${c.importers} | ${c.tests} | ${c.lastCommit ?? '-'} |`);
  }
  out.push('', 'Importers and tests count non-test and test files that mention the search token (export name, route path, or module stem). A mention is not proof of a live call.', '');
  return out.join('\n');
}

const OUT_JSON = 'docs/reports/runtime-ownership-gap-proposals-v1.json';
const OUT_MD = 'docs/reports/runtime-ownership-gap-proposals-v1.md';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = buildReport();
  const json = JSON.stringify(r, null, 2) + '\n';
  const md = renderMarkdown(r);
  if (process.argv.includes('--check')) {
    const stale = [[OUT_JSON, json], [OUT_MD, md]].filter(([p, s]) => !existsSync(path.join(ROOT, p)) || readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n') !== s);
    if (stale.length) { console.error(`STALE: ${stale.map(([p]) => p).join(', ')}`); process.exit(1); }
    console.log('runtime ownership gap proposals up to date');
  } else {
    writeFileSync(path.join(ROOT, OUT_JSON), json);
    writeFileSync(path.join(ROOT, OUT_MD), md);
    console.log(JSON.stringify(r.verdictCounts));
  }
}
