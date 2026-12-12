#!/usr/bin/env node
// Read-only overlay on document-governance-registry-v2: classifies tracked .md files by use/need,
// records which OpenSpec task ledgers / instructions / code cite each doc, and groups near-duplicates.
// Writes only its own report files (default docs/reports/document-use-need-overlay-v1.{json,md}).
// No DB writes, no moves. Tuples are PROPOSAL_ONLY (canonicalAuthority:false).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
if (!existsSync(path.join(root, 'package.json'))) throw new Error('run from repo root');
const outArg = process.argv.find((a) => a.startsWith('--out-dir='));
const outDir = outArg ? outArg.slice(10) : 'docs/reports';
const STALE_DAYS = Number(process.env.DOC_STALE_DAYS ?? 60);
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30 });

import {
  EXCLUDED, isReceiptPath, isOpenspec, isInstruction, isGeneratedOrCorpus,
  runReferenceGrep, makeResolver, referenceBucket,
} from './lib/document-use-need-overlay-core-v1.mjs';

const docs = git(['ls-files', '*.md']).split('\n').filter((p) => p && !EXCLUDED.test(p));

// One pass: every .md-looking token in every tracked non-receipt text file.
const grepOut = runReferenceGrep(git);
const inbound = new Map(docs.map((d) => [d, { taskLedgers: new Set(), instructions: new Set(), code: new Set(), docs: new Set(), receipts: new Set(), ambiguous: 0 }]));
const resolve = makeResolver(docs);
const tokenCache = new Map();
for (const line of grepOut.split('\n')) {
  const i = line.indexOf(':');
  if (i < 0) continue;
  const from = line.slice(0, i);
  const tok = line.slice(i + 1);
  const key = from.includes('/') ? path.posix.dirname(from) + '|' + tok : '|' + tok;
  let hits = tokenCache.get(key);
  if (!hits) tokenCache.set(key, (hits = resolve(tok, from)));
  for (const target of hits) {
    if (target === from) continue;
    const rec = inbound.get(target);
    if (hits.length > 1) { rec.ambiguous++; continue; }
    rec[referenceBucket(from)].add(from);
  }
}

// Last commit time per doc (one log pass, newest first).
const lastCommit = new Map();
let cur = 0;
for (const line of git(['log', '--format=@%ct', '--name-only', '--', '*.md']).split('\n')) {
  if (line.startsWith('@')) cur = Number(line.slice(1));
  else if (line && !lastCommit.has(line)) lastCommit.set(line, cur);
}
const now = Date.now() / 1000;

// Existing registry kinds (read-only).
const regPath = path.join(root, 'docs/reports/document-governance-registry-v2.json');
const registry = existsSync(regPath) ? JSON.parse(readFileSync(regPath, 'utf8')) : { records: [] };
const regByPath = new Map(registry.records.map((r) => [r.path, r]));

// Content hashes for duplicate detection.
const hashes = new Map();
const sha = (p) => {
  try { return createHash('sha256').update(readFileSync(path.join(root, p))).digest('hex'); } catch { return null; }
};

const changeOf = (ledger) => ledger.replace(/\/tasks\.md$/, '');
const records = docs.map((d) => {
  const r = inbound.get(d);
  const ageDays = lastCommit.has(d) ? Math.round((now - lastCommit.get(d)) / 86400) : null;
  const h = sha(d);
  if (h) { if (!hashes.has(h)) hashes.set(h, []); hashes.get(h).push(d); }
  let useNeed;
  if (isInstruction(d)) useNeed = 'INSTRUCTION';
  else if (isGeneratedOrCorpus(d)) useNeed = 'GENERATED_OR_CORPUS';
  else if (isOpenspec(d)) useNeed = 'OPENSPEC_ARTIFACT';
  else if (isReceiptPath(d)) useNeed = 'RECEIPT';
  else if (r.taskLedgers.size || r.instructions.size || r.code.size) useNeed = 'ACTIVE_REFERENCED';
  else if (r.docs.size) useNeed = 'DOC_LINKED_ONLY';
  else if (r.receipts.size) useNeed = 'RECEIPT_CITED_ONLY';
  else if (ageDays !== null && ageDays < STALE_DAYS) useNeed = 'UNREFERENCED_RECENT';
  else useNeed = 'UNREFERENCED_STALE';
  return {
    path: d,
    topDir: d.includes('/') ? d.split('/')[0] : '(root)',
    registryKind: regByPath.get(d)?.documentKind ?? 'NOT_IN_REGISTRY_V2',
    useNeed,
    ageDays,
    sha256: h,
    citedByTaskLedgers: [...r.taskLedgers].sort(),
    citedByInstructions: r.instructions.size,
    citedByCode: r.code.size,
    citedByDocs: r.docs.size,
    citedByReceipts: r.receipts.size,
    ambiguousBasenameRefs: r.ambiguous,
  };
});

// Pipeline stages, in pipeline order. Capability IDs point at existing owners
// in docs/architecture/runtime-ownership-registry.json. The fourth field marks
// a genuine owner gap even where a neighboring capability is registered; it
// does not describe runtime or data readiness.
const STAGES = [
  ['eg2_chunking_embedding', ['source_chunk_preparation', 'eg2_embedding_execution', 'eg2_semantic_768'], /embeddinggemma|\beg2\b|semantic_768|content_embedding|chunk(ing|er)\b|re-?embed/gi, true],
  ['ast_grep_extraction', ['ast_structural_extraction', 'structural_extraction', 'symbol_identity'], /ast-grep|ast_grep|tree-sitter|treesitter|\bcst\b|symbol_version|atlas_ast_nodes|ts-morph/gi, true],
  ['keyword_lexical_search', ['lexical_exact'], /\bbm25\b|tsvector|pg_search|paradedb|\bfts\b|pg_trgm|ripgrep|lexical/gi],
  ['semantic_index_search', ['eg2_semantic_768', 'semantic_retrieval'], /pgvector|\bhnsw\b|qdrant|turbovec|\bann\b|dense search|vector search/gi],
  ['kmeans_som_clustering', ['kmeans_som_clustering'], /k-?means|\bsom\b|self-organizing|cluster(ing)?\b|centroid|cuvs/gi],
  ['graph_analysis_passes', ['graph_analysis', 'ontology_resolution'], /pagerank|cheirank|neo4j|networkx|cugraph|louvain|graphsage|hypergraph|graphify|obo|oaklib/gi, true],
  ['recommendations', ['recommendation_generation'], /recommendation|recommend(er)?\b|next[- ]action|kanban/gi],
  ['mlp_learned_ranking', ['rerank'], /\bmlp\b|xgboost|rerank|learning[- ]to[- ]rank|backprop|logistic regression/gi],
  ['fsm_hmm_mapping', ['fsm_execution_policy', 'hmm_tool_ranking'], /\bfsm\b|state machine|xstate|\bhmm\b|viterbi|baum-welch/gi],
  ['token_feature_matrix', ['candidate_feature_matrix', 'feature_schema_remapping'], /feature matrix|CandidateFeatureMatrix|feature_revision|token remap|\bmrl\b|matryoshka|latent_(64|128|256)|autoencoder|random fourier|\brff\b/gi],
  ['rtx_gpu_acceleration', ['eg2_embedding_execution', 'tensorrt_rtx_decoder_challenger', 'cutile_kernel_challenger'], /\brtx\b|tensorrt|\bcuda\b|cutile|libtorch|\bvram\b|\bgpu\b/gi, true],
  ['couchdb_storage', ['couchdb_offline_replication'], /couchdb|pouchdb/gi],
  ['rpc_packet_creation', ['hyperrag_rpc_packet', 'feature_row_rpc_packet'], /packet[- ]rpc|json-rpc|\bgrpc\b|msgpack|packet_key|AcePacketV3|packet creation|\bpfb1\b/gi, true],
  ['openai_facade', ['openai_compatible_generation'], /openai[- ]compatible|\/api\/v1\/chat|openai facade|chat\/completions/gi],
  ['materializer', ['graph_materialization'], /materiali[sz]e[rd]?|materialization/gi, true],
  ['context_assembler', ['ace_context_assembler'], /context[- ]assembl|ContextManifest|PromptPlan|ace context|assembleACEContext/gi],
  ['validator', ['ace_packet_validator', 'packet_envelope_validation', 'atlas_envelope_validation'], /validator|envelope validation|fail[- ]closed|readback|\bzod\b/gi],
  ['indexing', ['eg2_semantic_768', 'ast_structural_extraction'], /\bindex(ing|er)\b|backfill|ingest(ion)?\b|projection/gi, true],
  // Answer synthesis belongs to the OpenAI-compatible generation facade;
  // n_ary_relationship_synthesis is ontology/KAG relationship synthesis.
  ['concat_synthesis', ['openai_compatible_generation'], /synthesis|concatenat|grounded answer|citation readback|llama-server|:8090/gi, true],
  ['topk_ranking_fusion', ['rrf_fusion'], /top-?k\b|\brrf\b|reciprocal rank|fusion|SearchRuntime|recall@/gi],
  ['qlora_training', ['qlora_training_eligibility'], /qlora|\blora\b|\bsft\b|fine-?tun|unsloth|\bdpo\b|\bgrpo\b|gepa/gi, true],
  ['gan_validation', ['gan_validation_lifecycle'], /\bgan\b|adversarial|ganValidated|gan-audit/gi],
  ['golden_labels_eval', ['golden_relevance_review'], /golden|gold label|reviewed label|held-?out|ground truth|relevance judg/gi],
];
const MIN_HITS = Number(process.env.DOC_STAGE_MIN_HITS ?? 3);
const stageDocText = (p) => {
  try { const b = readFileSync(path.join(root, p)); return b.subarray(0, 200_000).toString('utf8'); } catch { return ''; }
};
for (const rec of records) {
  const text = rec.path + '\n' + stageDocText(rec.path);
  const scores = [];
  for (const [id, , re] of STAGES) {
    const n = (text.match(re) ?? []).length + ((rec.path.match(re) ?? []).length * 5);
    if (n >= MIN_HITS) scores.push([id, n]);
  }
  scores.sort((a, b) => b[1] - a[1]);
  rec.primaryStage = scores[0]?.[0] ?? null;
  rec.stages = scores.slice(0, 4).map(([id, n]) => ({ id, hits: n }));
}
const KEEP = new Set(['INSTRUCTION', 'OPENSPEC_ARTIFACT', 'ACTIVE_REFERENCED']);
const MERGE = new Set(['DOC_LINKED_ONLY', 'UNREFERENCED_STALE', 'UNREFERENCED_RECENT']);
const stageIndex = STAGES.map(([id, capability, , stageHasGap]) => {
  const members = records.filter((r) => r.primaryStage === id);
  const by = (set) => members.filter((r) => set.has(r.useNeed));
  const score = (r) => (r.stages[0]?.hits ?? 0) + 20 * r.citedByTaskLedgers.length + 10 * r.citedByInstructions + 5 * r.citedByCode;
  const changes = {};
  for (const r of members) for (const l of r.citedByTaskLedgers) changes[changeOf(l)] = (changes[changeOf(l)] ?? 0) + 1;
  return {
    id,
    registryCapabilities: capability,
    ownerGap: stageHasGap ?? capability.length === 0,
    primaryDocs: members.length,
    byUseNeed: members.reduce((m, r) => ((m[r.useNeed] = (m[r.useNeed] ?? 0) + 1), m), {}),
    canonicalCandidates: by(KEEP).filter((r) => r.useNeed !== 'INSTRUCTION').sort((a, b) => score(b) - score(a)).slice(0, 5).map((r) => r.path),
    mergeOrArchiveCandidates: by(MERGE).sort((a, b) => (b.ageDays ?? 0) - (a.ageDays ?? 0)).map((r) => r.path),
    openspecChanges: Object.entries(changes).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, n]) => ({ change: c, citedDocs: n })),
  };
});

// Duplicate groups: exact content, and stem groups (same basename minus dates/version/session numbers).
const exactDupGroups = [...hashes.values()].filter((g) => g.length > 1).map((g) => g.sort());
const stem = (p) => path.posix.basename(p, '.md').toLowerCase()
  .replace(/\d{4}-\d{2}-\d{2}|\d{8}(t\d+z?)?/g, '')
  .replace(/(^|[-_])(v\d+|r\d+|session[-_]?\d+[a-z]?|phase[-_]?\d+[a-z]?|\d+)(?=$|[-_])/g, '$1')
  .replace(/[-_]+/g, '-').replace(/^-|-$/g, '');
const stems = new Map();
for (const rec of records) {
  if (rec.useNeed === 'INSTRUCTION' || rec.useNeed === 'OPENSPEC_ARTIFACT') continue;
  const k = path.posix.dirname(rec.path) + '::' + stem(rec.path);
  if (!stem(rec.path)) continue;
  if (!stems.has(k)) stems.set(k, []);
  stems.get(k).push(rec.path);
}
const stemGroups = [...stems.entries()].filter(([, g]) => g.length > 2).map(([k, g]) => ({ key: k, size: g.length, members: g.sort() }))
  .sort((a, b) => b.size - a.size);

const proposalTuples = records.flatMap((rec) => rec.citedByTaskLedgers.map((l) => ({
  subject: `doc:${rec.path}`, predicate: 'CITED_BY_TASK_LEDGER', object: `openspec:${changeOf(l)}`,
  evidence: { ledger: l, docSha256: rec.sha256 }, status: 'PROPOSAL_ONLY', canonicalAuthority: false,
})));

const count = (k) => records.reduce((m, r) => ((m[r[k]] = (m[r[k]] ?? 0) + 1), m), {});
const byDirNeed = {};
for (const r of records) {
  byDirNeed[r.topDir] ??= {};
  byDirNeed[r.topDir][r.useNeed] = (byDirNeed[r.topDir][r.useNeed] ?? 0) + 1;
}
const report = {
  schema: 'atlas.document-use-need-overlay.v1',
  generatedBy: 'scripts/atlas/document-governance-use-need-overlay-v1.mjs',
  generatedAt: new Date().toISOString(),
  canonicalAuthority: false,
  writesPerformed: false,
  registryBase: { path: 'docs/reports/document-governance-registry-v2.json', generatedAt: registry.generatedAt ?? null, records: registry.records.length },
  staleDays: STALE_DAYS,
  totals: { docs: records.length, byUseNeed: count('useNeed'), exactDuplicateGroups: exactDupGroups.length, stemGroups: stemGroups.length, proposalTuples: proposalTuples.length },
  byTopDir: byDirNeed,
  exactDupGroups,
  stemGroups,
  stageMinHits: MIN_HITS,
  stageIndex,
  proposalTuples,
  records,
};
const jsonPath = path.resolve(root, outDir, 'document-use-need-overlay-v1.json');
writeFileSync(jsonPath, JSON.stringify(report, null, 1) + '\n');

const topDirs = Object.entries(byDirNeed).map(([d, m]) => [d, Object.values(m).reduce((a, b) => a + b, 0), m]).sort((a, b) => b[1] - a[1]);
const needs = ['INSTRUCTION', 'GENERATED_OR_CORPUS', 'OPENSPEC_ARTIFACT', 'ACTIVE_REFERENCED', 'DOC_LINKED_ONLY', 'RECEIPT', 'RECEIPT_CITED_ONLY', 'UNREFERENCED_RECENT', 'UNREFERENCED_STALE'];
const md = [
  '# Document use/need overlay v1',
  `**Generated**: ${report.generatedAt} | **Writes**: none | **Base registry**: ${report.registryBase.path} (${report.registryBase.records} records, ${report.registryBase.generatedAt})`,
  '',
  '## TL;DR',
  `${records.length} tracked .md files (archives excluded). ${needs.map((n) => `${n} ${report.totals.byUseNeed[n] ?? 0}`).join(', ')}. ${exactDupGroups.length} exact-duplicate groups, ${stemGroups.length} name-stem groups (>2 files). ${proposalTuples.length} doc→OpenSpec citation tuples (PROPOSAL_ONLY). Nothing is archived by this report.`,
  '',
  '## By top folder',
  `| Folder | Total | ${needs.join(' | ')} |`,
  `|---|---|${needs.map(() => '---').join('|')}|`,
  ...topDirs.slice(0, 40).map(([d, t, m]) => `| ${d} | ${t} | ${needs.map((n) => m[n] ?? 0).join(' | ')} |`),
  '',
  '## Largest name-stem groups (consolidation candidates)',
  '| Folder::stem | Files |',
  '|---|---|',
  ...stemGroups.slice(0, 30).map((g) => `| \`${g.key}\` | ${g.size} |`),
  '',
  '## Exact duplicate groups (first 30)',
  ...exactDupGroups.slice(0, 30).map((g) => `- ${g.map((p) => `\`${p}\``).join(' = ')}`),
  '',
  '## Pipeline stages (primary stage per doc; canonical = cited by OpenSpec/instructions/code)',
  '| Stage | Registry owner | Docs | Keep | Merge/archive review | Top OpenSpec change | Canonical candidate |',
  '|---|---|---|---|---|---|---|',
  ...stageIndex.map((st) => `| ${st.id} | ${st.ownerGap ? '**none (gap)**' : st.registryCapabilities.join(', ')} | ${st.primaryDocs} | ${['INSTRUCTION', 'OPENSPEC_ARTIFACT', 'ACTIVE_REFERENCED'].reduce((a, k) => a + (st.byUseNeed[k] ?? 0), 0)} | ${st.mergeOrArchiveCandidates.length} | ${st.openspecChanges[0] ? '`' + st.openspecChanges[0].change.split('/').pop() + '`' : '-'} | ${st.canonicalCandidates[0] ? '`' + st.canonicalCandidates[0] + '`' : '-'} |`),
  `Untagged (fewer than ${MIN_HITS} stage-term hits): ${records.filter((r) => !r.primaryStage).length}.`,
  '',
  '## Next steps',
  '- Review `UNREFERENCED_STALE` per folder; archive only after review (`.archive/` + `docs/archive-manifest.json`).',
  '- Merge name-stem groups into one master doc per topic where the newest member supersedes the rest.',
  '- Feed `proposalTuples` to the workboard/kanban owners as proposals only.',
  '',
];
writeFileSync(path.resolve(root, outDir, 'document-use-need-overlay-v1.md'), md.join('\n'));
console.log(JSON.stringify({ out: jsonPath, totals: report.totals }, null, 1));
