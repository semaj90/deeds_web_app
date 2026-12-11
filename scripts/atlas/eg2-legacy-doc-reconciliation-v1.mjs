#!/usr/bin/env node
// P1 (doc-knowledge-consolidation): reconcile the 25 EG1-era embedding docs to EG2.
// Read-only. Extracts open checklist items and code references from each doc body (annotation block
// excluded), classifies each with an ordered rule table, and writes
// docs/reports/eg2-legacy-doc-reconciliation-v1.{json,md}. --check exits 1 if the report is stale.
// Live facts are pinned below (read-only probe 2026-12-10); the script itself touches no database or service.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EG2_LEGACY_DOCS, ROOT, stripAnnotation } from './eg2-legacy-doc-annotations-v1.mjs';

export const STATUSES = [
  'HISTORICALLY_VERIFIED',
  'EG2_IMPLEMENTED',
  'EG2_FIXTURE_PROVEN',
  'EG2_LIVE_VERIFIED',
  'EG2_REVALIDATION_REQUIRED',
  'SUPERSEDED',
  'BLOCKED',
];

const EG2 = 'openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md';
const ONNX = 'openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md';
const RETR = 'openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md';

/** Read-only probe, 2026-12-10 (psql on legal-ai-postgres; Qdrant GET /collections/<name>). */
export const LIVE_FACTS = {
  probedAt: '2026-12-10',
  atlasRepresentationsRows: 9,
  eg2RegistryRows: 'semantic_768_eg2_trt_rtx_v1 + _mrl512: CANDIDATE / SAMPLE_VERIFIED; embeddinggemma2-q8-challenger has vectors but no registry row',
  eg1RegistryRows: 'semantic_768/512/384: CANDIDATE / UNVERIFIED',
  eg2Vectors: { semantic_768_eg2_trt_rtx_v1: 135287, 'embeddinggemma2-q8-challenger': 1000 },
  qdrant: { atlas_codebase_eg2_mrl_v1: 135287, codebase_chunks_768: 338908, codebase_chunks_384: 0 },
  packetEmbeddings768TableExists: false,
  eg2CpuRtxParity: 'CLAUDE.md 2026-12-09: cosine mean >= 0.9999 at 768/512/256/128, 100 docs / 200 queries',
  eg2CutoverGates: 'not passed (EG2 tasks.md gate list; source-binding admission blocked)',
};

/**
 * Ordered rules: first match wins. [id, regex, status, eg2Equivalent, owner].
 * Regexes match the requirement text (checkbox body) or, for code refs, "coderef:<path>:<state>".
 */
export const RULES = [
  // Operator preconditions from one-off runbooks (git clean, docker up, branch pulled) — session housekeeping, not requirements.
  ['runbook-precondition', /docker (desktop )?is running|git (working tree|status) is clean|git is clean|branch is (current|pulled)|latest branch is pulled|terminal is in project root/i,
    'SUPERSEDED', 'None: one-off runbook precondition.', null],
  // Retrieval quality and primary selection (before the 384 rule: '384 or 768' and '384 vs 768' are choices, not 384 lanes).
  ['retrieval-ablation', /RETRIEVAL_ABLATION|search ranking operational|end-to-end semantic query/i, 'EG2_REVALIDATION_REQUIRED',
    'Cutover gate 3: tie-aware recall@10 on the frozen 1,000-query set >= EG1 0.984.', RETR],
  ['primary-selection', /PRIMARY_REPRESENTATION_SELECTED|canonical dimension chosen|DIMENSION[_-]?POLICY|single source of truth|no contradictions/i, 'HISTORICALLY_VERIFIED',
    '768 was chosen (2026-08-23); EG2 replaces EG1 as the target (2026-12-06). One canonical representation_id is cutover gate 4.', EG2],
  // 384 lanes and ONNX-384 derivation: 384 is retired.
  ['retired-384', /\b384\b|ONNX_384/i, 'SUPERSEDED',
    '384 is retired from retrieval (CLAUDE.md Embedding Dimensions Policy). Qdrant codebase_chunks_384 has 0 points.', null],
  // Ollama-specific probes: EG1 is frozen; EG2 equivalents are the RTX/CPU worker checks.
  ['ollama-768-dim-norm', /OLLAMA_768_(DIMENSION|NORMALIZATION)/, 'EG2_LIVE_VERIFIED',
    'EG2 768-d, L2 norm 1.0 verified live on :8097 (model embeddinggemma2:q8_0) and the RTX worker :18094.', EG2],
  ['ollama-mrl', /OLLAMA_MRL|MRL_(512|256|128)/, 'EG2_LIVE_VERIFIED',
    'EG2 MRL 512/256/128 prefixes: CPU/RTX parity cosine >= 0.9999 (2026-12-09). Lane semantic_768_eg2_trt_rtx_v1_mrl512 is SAMPLE_VERIFIED.', EG2],
  ['ollama-prompt', /PROMPT_CONTRACT/, 'EG2_IMPLEMENTED',
    'EG2 prompts fixed in embeddinggemma-task-representation-v1.ts (document title/text, code-retrieval query). JS-trim/BOM contract has tests.', EG2],
  ['ollama-identity', /OLLAMA_MODEL_IDENTITY|embeddinggemma:latest dimension/i, 'SUPERSEDED',
    'EG1 Ollama identity probe. EG2 identity = registry artifact digest (eg2-trt-epcontext@sha256:ca64...).', null],
  // Representation registry (migration 0152).
  ['registry-table', /atlas_representations|migration applies|tables created|all tables|MIGRATION_(STATIC_VALIDATION|APPLIED)|seed data inserted|indexes created successfully|no constraint violations/i,
    'HISTORICALLY_VERIFIED', 'atlas_representations exists with 9 rows, including two EG2 rows. Migration 0152 (revised) is applied.', EG2],
  ['registry-trigger', /trigger fires|foreign key|unique constraints prevent/i, 'EG2_REVALIDATION_REQUIRED',
    'Registry constraint behaviour was never receipted; needs a rollback-rehearsed check before the EG2 row is promoted.', EG2],
  ['registry-health', /representations validated via health|contract validator tests|fallback chain proof/i, 'EG2_REVALIDATION_REQUIRED',
    'EG1 rows are UNVERIFIED; EG2 rows are SAMPLE_VERIFIED only. Promotion needs the cutover gates.', EG2],
  ['representation-id-wiring', /--representation-id|active representation IDs|spec updated with active/i, 'EG2_IMPLEMENTED',
    'EG2 writers stamp representation_id + model_revision on every row (codebase_chunk_eg2_embeddings primary key).', EG2],
  // Qdrant audits and parity.
  ['qdrant-audit', /QDRANT_(DIMENSION|PAYLOAD)_AUDIT|qdrant audit completed|collections inventoried|collections match registry|qdrant payload inspection|collection resolver|alias resolver/i,
    'EG2_REVALIDATION_REQUIRED', 'Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover.', EG2],
  ['pg-qdrant-parity', /POSTGRES_QDRANT_PARITY|qdrant synced from postgres/i, 'EG2_REVALIDATION_REQUIRED',
    'EG2 Postgres rows (135,287) and Qdrant atlas_codebase_eg2_mrl_v1 (135,287) match in count; no per-id parity receipt yet.', EG2],
  ['production-ready', /PRODUCTION_READY|lifted|safe to proceed/i, 'BLOCKED',
    'EG2 cutover gates not passed; source-binding admission and Graphify execution are operator-owned.', EG2],
  // Schema/backfill plans from the pgvector audit.
  ['pg-migration-plan', /migration plan|backfill SOP|drizzle migration file|cutover strategy/i, 'EG2_REVALIDATION_REQUIRED',
    'Cutover gate 5: a reviewed migration or alias for the canonical column, EG1 column archived.', EG2],
  ['packet-embeddings-768', /packet_embeddings_768|52,380 vectors backfilled|model_revision audit|codebase_chunks_768. collection created/i, 'SUPERSEDED',
    'packet_embeddings_768 does not exist. EG2 storage is codebase_chunk_eg2_embeddings; canonical stays codebase_chunk_index.', null],
  ['go-health-768', /go retrieval health/i, 'EG2_REVALIDATION_REQUIRED',
    ':8100 reports READY_EG2 but production_ready:false; consumers must gate on capability (go-retrieval-health-capability-v1.mjs).', EG2],
  ['cache-hit', /cache hit|redis cache warmed/i, 'SUPERSEDED', 'Old cache claim; BitFrost warming is a separate gated canary.', null],
  // Phase 106 stage completion counts and session-138 health checks.
  ['phase106-stage', /stage 4|stages 5-13|neo4j topology built|compilation complete|zero (data loss|corruption)/i, 'SUPERSEDED',
    'Phase 106 EG1 backfill bookkeeping. EG2 coverage is tracked by the EG2 recovery matrix (93,067 first-stage candidates).', null],
  ['session138-health', /select count\(\*\) from atlas_packets|:6333\/collections|:8081\/v1\/models|valkey-cli ping|:8094\/health/i, 'SUPERSEDED',
    'Point-in-time health commands. Current health: service-capability-rank-v1.mjs (service_capabilities).', null],
  ['step-audits', /step \d: .*(verified|inventoried|audited)|autoencoder dimension contract|output documents exist|tests pass/i, 'HISTORICALLY_VERIFIED',
    'Completed in the 2026-08 pgvector dimension audit; superseded in detail by the EG2 facts.', null],
  // LiteRT triggers (carried to ONNX OpenSpec as LITERT-01).
  ['litert-trigger', /mobile|PWA|CDN cost|throughput becomes|MediaPipe|ahead of schedule|Phase 107/i, 'BLOCKED',
    'Decision triggers, not tasks. Carried as LITERT-01 (EG2 re-scoped); waits on a trigger firing.', ONNX],
  // Code references.
  ['coderef-missing', /^coderef:.*:missing$/, 'SUPERSEDED', 'Referenced file no longer exists.', null],
  ['coderef-eg1', /^coderef:.*:eg1$/, 'HISTORICALLY_VERIFIED', 'File exists and still calls the EG1 path (frozen legacy; do not extend).', EG2],
  ['coderef-exists', /^coderef:.*:exists$/, 'HISTORICALLY_VERIFIED', 'File exists; no EG1 call in it.', null],
];

const CODE_REF = /\b(?:sveltekit-frontend\/|scripts\/|python\/|services\/|drizzle\/|packages\/|src\/)[\w./-]+\.(?:ts|mts|mjs|js|py|go|sql|svelte)\b/g;
const EG1_CALL = /embeddinggemma:latest|\/api\/embed\b|:11434/;

export function classify(text) {
  const isRef = text.startsWith('coderef:');
  for (const [id, re, status, eg2Equivalent, owner] of RULES) {
    if (id.startsWith('coderef-') !== isRef) continue; // code refs use only code-ref rules (a path can contain 'mediapipe')
    if (re.test(text)) return { rule: id, status, eg2Equivalent, owner };
  }
  return { rule: null, status: 'UNCLASSIFIED', eg2Equivalent: null, owner: null };
}

function codeRefState(ref) {
  const hit = [ref, `sveltekit-frontend/${ref}`].map((p) => path.join(ROOT, p)).find((p) => existsSync(p));
  if (!hit) return 'missing';
  return EG1_CALL.test(readFileSync(hit, 'utf8')) ? 'eg1' : 'exists';
}

export function extractItems(body) {
  const items = [];
  const lines = body.split('\n');
  lines.forEach((raw, i) => {
    const m = raw.match(/^\s*[-*] \[ \]\s*(.+)$/);
    if (m) items.push({ kind: 'open_checkbox', line: i + 1, text: m[1].trim().slice(0, 200) });
  });
  for (const ref of new Set(body.match(CODE_REF) || [])) {
    items.push({ kind: 'code_ref', text: ref, state: codeRefState(ref) });
  }
  return items.map((it) => ({
    ...it,
    ...classify(it.kind === 'code_ref' ? `coderef:${it.text}:${it.state}` : it.text),
  }));
}

export function buildReport() {
  const docs = EG2_LEGACY_DOCS.map((doc) => {
    const body = stripAnnotation(readFileSync(path.join(ROOT, doc), 'utf8'));
    const items = extractItems(body);
    const counts = Object.fromEntries(STATUSES.map((s) => [s, items.filter((i) => i.status === s).length]));
    return { doc, items, counts };
  });
  const totals = Object.fromEntries(STATUSES.map((s) => [s, docs.reduce((n, d) => n + d.counts[s], 0)]));
  const unclassified = docs.flatMap((d) => d.items.filter((i) => i.status === 'UNCLASSIFIED').map((i) => ({ doc: d.doc, ...i })));
  return {
    schema: 'atlas.eg2-legacy-doc-reconciliation.v1',
    generator: 'scripts/atlas/eg2-legacy-doc-reconciliation-v1.mjs',
    canonicalAuthority: false,
    liveFacts: LIVE_FACTS,
    totals,
    itemCount: docs.reduce((n, d) => n + d.items.length, 0),
    unclassified,
    docs,
  };
}

export function renderMarkdown(r) {
  const out = [
    '# EG2 legacy doc reconciliation (P1)',
    `**Generator**: \`${r.generator}\` | **Facts probed**: ${r.liveFacts.probedAt} | **canonicalAuthority**: false`,
    '',
    '## TL;DR',
    `${r.itemCount} items (open checklist lines and code references) from the 25 EG1-era docs, each mapped to an EG2 status. Unclassified: ${r.unclassified.length}. Nothing here changes a gate; open EG2 work stays in the owning OpenSpec tasks.`,
    '',
    '## Totals',
    '| Status | Items |',
    '|---|---|',
    ...STATUSES.map((s) => `| ${s} | ${r.totals[s]} |`),
    '',
    '## Open EG2 work carried from these docs',
    '| Doc | Item | Status | EG2 equivalent | Owner |',
    '|---|---|---|---|---|',
  ];
  for (const d of r.docs) {
    for (const i of d.items.filter((x) => ['EG2_REVALIDATION_REQUIRED', 'BLOCKED'].includes(x.status))) {
      out.push(`| \`${d.doc}\` | ${i.text.replace(/\|/g, '/')} | ${i.status} | ${i.eg2Equivalent} | \`${i.owner ?? '-'}\` |`);
    }
  }
  out.push('', '## Per-doc counts', `| Doc | ${STATUSES.join(' | ')} |`, `|---|${STATUSES.map(() => '---').join('|')}|`);
  for (const d of r.docs) out.push(`| \`${d.doc}\` | ${STATUSES.map((s) => d.counts[s]).join(' | ')} |`);
  out.push('', '## Live facts used', ...Object.entries(r.liveFacts).map(([k, v]) => `- \`${k}\`: ${typeof v === 'object' ? JSON.stringify(v) : v}`), '');
  return out.join('\n');
}

const OUT_JSON = 'docs/reports/eg2-legacy-doc-reconciliation-v1.json';
const OUT_MD = 'docs/reports/eg2-legacy-doc-reconciliation-v1.md';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = buildReport();
  const json = JSON.stringify(r, null, 2) + '\n';
  const md = renderMarkdown(r);
  if (process.argv.includes('--check')) {
    const stale = [[OUT_JSON, json], [OUT_MD, md]].filter(([p, s]) => !existsSync(path.join(ROOT, p)) || readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n') !== s);
    if (stale.length) { console.error(`STALE: ${stale.map(([p]) => p).join(', ')}`); process.exit(1); }
    console.log('eg2 reconciliation report up to date');
  } else {
    writeFileSync(path.join(ROOT, OUT_JSON), json);
    writeFileSync(path.join(ROOT, OUT_MD), md);
    console.log(JSON.stringify({ itemCount: r.itemCount, unclassified: r.unclassified.length, totals: r.totals }));
  }
}
