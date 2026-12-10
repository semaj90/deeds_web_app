#!/usr/bin/env node

export const DEFAULT_SCAN_ROOTS = [
  'sveltekit-frontend',
  'scripts',
  'packages',
  'crates',
  'simd-bridge',
  'proto',
  'docs',
  'go',
  'python',
  'services',
];

export const DEFAULT_IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  '.svelte-kit',
  '.tmp',
  'dist',
  'build',
  'target',
  '__pycache__',
  '.pytest_cache',
  '.venv',
  '.venv-py313-backup',
  'deeds_labs',
  'granite-docling-258M',
  'logs',
  'coverage',
  'archived',
  '.opencode',
  '.claude',
  // Generated cache / internal-tooling dirs -- same category as .opencode/.claude
  // above but confirmed missing live 2026-08-26: a first --apply=10 pilot run
  // indexed 6MB .cache/d9-verifier/*.json cache dumps (split into 50 "semantic
  // chunks" each) and .agent/ workflow docs before any real source file, which
  // would have polluted the code-search vector index with generated noise at
  // full scale.
  '.cache',
  '.agent',
]);

const DEFAULT_IGNORE_PATHS = new Set([
  'sveltekit-frontend/memory/runs',
]);

const DEFAULT_IGNORE_INDEX_PATHS = new Set([
  'docs/graph',
  'memory/graphify/gds',
  'static/models',
  'sveltekit-frontend/uploads',
]);

// `.okf` is useful recommendation context, but contains downloaded docs and
// generated snapshots too. Admit only reviewed contracts and knowledge files;
// adding a file here is an explicit corpus-scope change that needs a fresh
// source inventory/revision.
const OKF_RETRIEVAL_ALLOWLIST = new Set([
  '.okf/index.md',
  '.okf/manifest.yaml',
  '.okf/architecture/parent-atlas-ingestion-agent-integrations-glossary-v1.md',
  '.okf/concepts/cluster-run-lineage-gap.yaml',
  '.okf/concepts/concept-edge-ledger-gap.yaml',
  '.okf/concepts/domain-lineage-gap.yaml',
  '.okf/concepts/representation-fragmentation-gap.yaml',
  '.okf/concepts/som-run-lineage-gap.yaml',
  '.okf/concepts/topology-schema-drift-gap.yaml',
  '.okf/corpora/keyword-corpus.schema.json',
  '.okf/corpora/keyword-corpus.yaml',
  '.okf/domains/atlas-domain-taxonomy.yaml',
  '.okf/domains/feature-intelligence.yaml',
  '.okf/domains/index.md',
  '.okf/domains/parent-atlas-execution.yaml',
  '.okf/domains/repository-capability-classification-v1.yaml',
  '.okf/domains/repository-capability-classification.md',
  '.okf/domains/structured-value.yaml',
  '.okf/indexes/code-capability-knowledge-v1.yaml',
  '.okf/indexes/code-exploration.yaml',
  '.okf/indexes/feature-intelligence.yaml',
  '.okf/indexes/parent-atlas-code-explore.yaml',
  '.okf/ontologies/atlas-codebase-semantic-terms-v1.obo',
  '.okf/ontologies/atlas-domain-and-language-terms-v1.obo',
  '.okf/ontologies/atlas-domain-taxonomy-v1.obo',
  '.okf/ontologies/proposals/atlas-codebase-semantic-terms-v1.proposal.obo',
  '.okf/pipelines/agentic-documentation-context-v1.yaml',
  '.okf/pipelines/all-routes-qa-feature-review-v1.json',
  '.okf/pipelines/ast-entity-prefill.yaml',
  '.okf/pipelines/atlas-adaptive-evidence-contracts-v1.yaml',
  '.okf/pipelines/feature-label-agentic-error-fixing-v1.yaml',
  '.okf/pipelines/hmm-api-recommendation-v1.yaml',
  '.okf/pipelines/retrieval-ranking-synthesis.md',
  '.okf/predicates/feature-relationships.yaml',
  '.okf/runbooks/okf-oak-domain-classification-cheatsheet.md',
  '.okf/schemas/agentic-documentation-context-v1.schema.json',
  '.okf/schemas/domain-taxonomy-v1.schema.json',
  '.okf/schemas/feature-relationships-v1.schema.json',
  '.okf/schemas/hmm-api-recommendation-procedure-v1.schema.json',
  '.okf/schemas/keyword-corpus.schema.json',
  '.okf/schemas/nary-fact-proposal-v1.schema.json',
  '.okf/schemas/okf-concept-gap-v1.schema.json',
  '.okf/systems/hyperrag.md',
  '.okf/systems/parent-atlas-compute-ownership.md',
  '.okf/tools/ml-ranking-sidecar.md',
]);

function containsPath(normalized, candidate) {
  return normalized === candidate
    || normalized.startsWith(`${candidate}/`)
    || normalized.includes(`/${candidate}/`)
    || normalized.endsWith(`/${candidate}`);
}

export function parseRoots(value) {
  return String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function shouldSkipDirectory(dir) {
  if (!dir) return false;
  const normalized = String(dir).replaceAll('\\', '/');
  if ([...DEFAULT_IGNORE_PATHS].some((ignoredPath) => normalized === ignoredPath || normalized.startsWith(`${ignoredPath}/`))) {
    return true;
  }
  if ([...DEFAULT_IGNORE_DIRS].some((name) => normalized === name || normalized.startsWith(`${name}/`) || normalized.includes(`/${name}/`))) {
    return true;
  }
  // Dot-prefixed directories are excluded unless shouldSkipIndexPath has
  // established that this exact `.okf` path is in, or leads to, the curated
  // retrieval allowlist. All other dot directories remain excluded.
  return normalized.split('/').some((segment) => segment.startsWith('.') && segment !== '.' && segment !== '..');
}

function isCuratedOkfPath(normalized) {
  if (OKF_RETRIEVAL_ALLOWLIST.has(normalized)) return true;
  const prefix = `${normalized.replace(/\/$/, '')}/`;
  for (const allowedPath of OKF_RETRIEVAL_ALLOWLIST) {
    if (allowedPath.startsWith(prefix)) return true;
  }
  return false;
}

function shouldSkipDirectoryForIndexPath(normalized, allowCuratedOkf) {
  if (!allowCuratedOkf) return shouldSkipDirectory(normalized);
  if (DEFAULT_IGNORE_PATHS.has(normalized)
    || [...DEFAULT_IGNORE_PATHS].some((ignoredPath) => normalized.startsWith(`${ignoredPath}/`))) return true;
  if ([...DEFAULT_IGNORE_DIRS].some((name) => normalized === name || normalized.startsWith(`${name}/`) || normalized.includes(`/${name}/`))) {
    return true;
  }
  return normalized.split('/').some((segment) => segment.startsWith('.')
    && segment !== '.'
    && segment !== '..'
    && segment !== '.okf');
}

export function shouldSkipIndexPath(dir, options = {}) {
  const normalized = String(dir ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  const isDocReport = containsPath(normalized, 'docs/reports');
  if (isDocReport && options.includeDocReports !== true) return true;
  if ([...DEFAULT_IGNORE_INDEX_PATHS].some((ignoredPath) => containsPath(normalized, ignoredPath))) return true;
  if (normalized === '.okf' || normalized.startsWith('.okf/')) {
    if (options.includeOkfRecommendations !== true) return true;
    return !isCuratedOkfPath(normalized) || shouldSkipDirectoryForIndexPath(normalized, true);
  }
  return shouldSkipDirectory(normalized);
}
