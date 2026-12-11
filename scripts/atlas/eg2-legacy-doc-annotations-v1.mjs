#!/usr/bin/env node
// Marks EG1-era embedding docs as LEGACY_REFERENCE and adds a generated "EG2 update" block:
// current EG2 facts + every body line that states EG1/Ollama embedding behaviour, quoted as superseded.
// Default: --check (read-only; exit 1 if any doc is missing or stale). --apply rewrites only the block.
// Frontmatter keys follow scripts/atlas/document-governance-frontmatter-v1.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BEGIN = '<!-- eg2-update:begin v1 -->';
export const END = '<!-- eg2-update:end -->';
export const EG1_TERMS = /embeddinggemma:latest|\bollama\b|\/api\/embed\b|:11434/i;
const ONNX_TASKS = 'openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md';

export const EG2_LEGACY_DOCS = [
  'docs/EMBEDDING-DIMENSION-CONSOLIDATION.md',
  'docs/EMBEDDING-MODEL-DIMENSION.md',
  'docs/EMBEDDINGGEMMA-VARIANTS-INVENTORY.md',
  'docs/EMBEDDINGGEMMA-VERIFICATION-GUIDE.md',
  'docs/EMBEDDINGGEMMA-COMPLETE-REFERENCE.md',
  'docs/EMBEDDINGGEMMA-DIMENSION-MATRIX.md',
  'docs/PHASE-110-INTEGRATION-PHASE-108D-DUAL-VECTORS.md',
  'docs/PHASE-110-REPRESENTATION-SPECIFICATION-UPDATE.md',
  'docs/PHASE-110-END-TO-END-IMPLEMENTATION.md',
  'docs/PHASE-110-MIGRATION-0152-REVISIONS-SUMMARY.md',
  'docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md',
  'docs/PHASE-106-FINAL-READINESS.md',
  'docs/PHASE-106-STAGE-4-COMPLETION.md',
  'docs/PHASE-106-STAGE-4-EXECUTION-IN-PROGRESS.md',
  'docs/PHASE-106-STAGE-4-QUICK-START.md',
  'docs/PGVECTOR-AUDIT-NEXT-STEPS.md',
  'docs/PGVECTOR-AUDIT-OPERATOR-RUNBOOK.md',
  'docs/PHASE-0-DDL-GATE.md',
  'docs/SESSION-138-FINAL-SUMMARY.md',
  'docs/audit/PGVECTOR-DIMENSION-DRIFT-AUDIT.md',
  'sveltekit-frontend/docs/VECTOR-SCHEMA-768D-CANONICAL.md',
  'sveltekit-frontend/docs/REPRESENTATION-CONSOLIDATION-AUDIT-COMPLETE-STEPS-1-5.md',
  'sveltekit-frontend/docs/REPRESENTATION-CONSOLIDATION-AUDIT-STEP2.md',
  'docs/EMBEDDING-SERVICE-ONNX-INTEGRATION-PLAN.md',
  'docs/next_steps/litert-conversion-pathway.md',
];
const CARRIED_TO_TASKS = new Set(['docs/EMBEDDING-SERVICE-ONNX-INTEGRATION-PLAN.md', 'docs/next_steps/litert-conversion-pathway.md']);

const FRONTMATTER = ['---', 'documentStatus: LEGACY_REFERENCE', 'topicIds: [embedding.eg2-migration]', '---'];

/** Split a doc into { body } with our frontmatter and block removed (body is what the block must cover). */
export function stripAnnotation(text) {
  let t = text.replace(/\r\n/g, '\n');
  const fm = FRONTMATTER.join('\n') + '\n';
  if (t.startsWith(fm)) t = t.slice(fm.length);
  const b = t.indexOf(BEGIN);
  const e = t.indexOf(END);
  if (b !== -1 && e > b) t = (t.slice(0, b) + t.slice(e + END.length)).replace(/^\n+/, '');
  return t;
}

export function supersededLines(body) {
  const out = [];
  let fence = false;
  for (const raw of body.split('\n')) {
    if (/^\s*```/.test(raw)) fence = !fence;
    if (!EG1_TERMS.test(raw)) continue;
    const line = raw.trim().replace(/\s+/g, ' ').replace(/`/g, "'").slice(0, 180);
    if (line && !out.includes(line)) out.push(line);
  }
  return out;
}

export function buildBlock(docPath, body) {
  const lines = supersededLines(body);
  return [
    BEGIN,
    '> **EG2 update (2026-12-10).** This document describes the EG1 embedding era and is kept as a legacy reference. Where it conflicts with the facts below, the facts below win.',
    '>',
    '> - **Target embedding:** EG2, `google/embeddinggemma-2`, 768-d, L2-normalized (operator decision 2026-12-06). Cutover gates are not yet passed.',
    '> - **EG1 (`embeddinggemma:latest` via Ollama `:11434`, `/api/embed`):** frozen legacy. No new callers. Still the only live embedding path until the EG2 cutover gates pass.',
    '> - **EG2 lanes:** `semantic_768_eg2_trt_rtx_v1` (RTX worker `:18094`) and `embeddinggemma2-q8-challenger` (CPU `:8094`), stored in `codebase_chunk_eg2_embeddings`. EG2 code never writes `content_embedding_768`.',
    "> - **Recipe:** document `title: {relative_path} | text: {content.trim()}`; code query `task: code retrieval | query: {text}`. 384-d is retired.",
    '> - **Authority:** `CLAUDE.md` sections "Embedding Rule: EG2 Is the Target" and "EG2 recovery, parity and RTX benchmark findings"; `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md`.',
    ...(CARRIED_TO_TASKS.has(docPath) ? [`> - **Open items moved:** to \`${ONNX_TASKS}\` (ONNX-CARRY-01..04, LITERT-01), re-scoped to EG2.`] : []),
    '>',
    lines.length
      ? `> **Superseded EG1 statements in this document (${lines.length}); read them as history, not current behaviour:**`
      : '> No EG1/Ollama statements found in the body; the dimension/representation content is read against the facts above.',
    ...lines.map((l) => `> - ${l}`),
    END,
  ].join('\n');
}

export function annotate(docPath, text) {
  const body = stripAnnotation(text);
  return [...FRONTMATTER, '', buildBlock(docPath, body), '', body].join('\n');
}

/** Returns problems for one doc's current text (empty array = up to date). */
export function verifyDoc(docPath, text) {
  const problems = [];
  const t = text.replace(/\r\n/g, '\n');
  if (!t.startsWith(FRONTMATTER.join('\n') + '\n')) problems.push('MISSING_LEGACY_FRONTMATTER');
  if (!t.includes(BEGIN) || !t.includes(END)) problems.push('MISSING_EG2_UPDATE_BLOCK');
  else if (annotate(docPath, t) !== t) problems.push('EG2_UPDATE_BLOCK_STALE');
  return problems;
}

function main() {
  const apply = process.argv.includes('--apply');
  let bad = 0;
  for (const p of EG2_LEGACY_DOCS) {
    const abs = path.join(ROOT, p);
    const text = readFileSync(abs, 'utf8');
    const problems = verifyDoc(p, text);
    if (!problems.length) continue;
    if (apply) {
      writeFileSync(abs, annotate(p, text));
      console.log(`updated ${p} (${supersededLines(stripAnnotation(text)).length} superseded lines)`);
    } else {
      bad++;
      console.log(`${problems.join(',')} ${p}`);
    }
  }
  console.log(apply ? 'apply done' : `${EG2_LEGACY_DOCS.length - bad}/${EG2_LEGACY_DOCS.length} docs up to date`);
  if (!apply && bad) process.exit(1);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
