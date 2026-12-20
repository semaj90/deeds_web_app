#!/usr/bin/env node
/*
 * organize-openspec-tasks-v1.mjs
 *
 * Organize the OpenSpec NDJSON task export into a structured taxonomy aligned
 * to the .okf schema:
 *   1. kmeans + E-means clustering over the 9-domain vocabulary signature of
 *      each task line (deterministic CPU work; canonical_authority: false).
 *   2. Domain concept/entity extraction from the `text` field (lexical +
 *      surface-form heuristics, optionally grounded by the :8095 NLP sidecar).
 *   3. Emit an enriched NDJSON export (one row per task line) and a .okf
 *      taxonomy manifest (clusters, domains, concepts, entities).
 *
 * Postgres remains the single source of truth; this file is a curated knowledge
 * export, never a canonical store. No writes to any database or projection.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { stringify } from 'yaml';
import { parse } from 'yaml';
import { clusterDomainSignaturesV1, domainAssignmentScoresV1 } from './lib/openspec-domain-clustering-v1.mjs';
import { readOpenSpecTaskBlockV1 } from './lib/openspec-task-source-block-v1.mjs';
import Ajv2020 from '../../sveltekit-frontend/node_modules/ajv/dist/2020.js';

const root = process.cwd();
const exportPath = path.join(root, 'docs/reports/openspec-all-tasks-export-v1.ndjson');
const outputDir = path.resolve(root, process.argv.find(arg => arg.startsWith('--output-dir='))?.slice(13) ?? '.tmp/review/openspec-taxonomy-v2');
const scratchRoot = path.resolve(root, '.tmp/review');
if (!outputDir.startsWith(scratchRoot + path.sep)) throw new Error('OUTPUT_MUST_BE_IN_REVIEW_SCRATCH');
const enrichedPath = path.join(outputDir, 'openspec-tasks-organized-enriched-v1.ndjson');
const manifestPath = path.join(outputDir, 'openspec-task-taxonomy-v1.yaml');
const reportPath = path.join(outputDir, 'organize-openspec-tasks-v1.json');

const VERBOSE = process.argv.includes('--verbose');
const useSidecar = false;

function log(...a) { if (VERBOSE) console.log(...a); }

// --- vocabulary -----------------------------------------------------------------
// The 9-domain vocabulary present in proposedDomains maps 1:1 onto the .okf
// domain taxonomy (atlas-domain-taxonomy.yaml). Child groups are nested:
//   database.postgresql -> database ; frontend.sveltekit -> frontend
const DOMAIN_VOCAB = [
  'api', 'cache', 'compiler', 'database.postgresql', 'frontend.sveltekit',
  'gpu', 'graph', 'machine-learning', 'retrieval',
];

// Surface-form entity lexicon (keywords that appear in task text). Each entry
// is a {term, kind} pair where kind is one of: function, class, method,
// variable, interface, type, enum, module, protocol, tool, model, algorithm.
const ENTITY_LEXICON = [
  { term: 'tree-sitter', kind: 'tool' },
  { term: 'ast-grep', kind: 'tool' },
  { term: 'qdrant', kind: 'tool' },
  { term: 'pgvector', kind: 'model' },
  { term: 'pgvector', kind: 'model' },
  { term: 'redis', kind: 'tool' },
  { term: 'valkey', kind: 'tool' },
  { term: 'bitfrost', kind: 'tool' },
  { term: 'kmeans', kind: 'algorithm' },
  { term: 'kmeans', kind: 'algorithm' },
  { term: 'emeans', kind: 'algorithm' },
  { term: 'autodiff', kind: 'model' },
  { term: 'autoencoder', kind: 'model' },
  { term: 'som', kind: 'algorithm' },
  { term: 'somalattice', kind: 'algorithm' },
  { term: 'pagerank', kind: 'algorithm' },
  { term: 'networkx', kind: 'tool' },
  { term: 'neo4j', kind: 'tool' },
  { term: 'cugraph', kind: 'tool' },
  { term: 'cuda', kind: 'tool' },
  { term: 'libtorch', kind: 'tool' },
  { term: 'torch', kind: 'model' },
  { term: 'tensor', kind: 'variable' },
  { term: 'embedding', kind: 'model' },
  { term: 'function', kind: 'function' },
  { term: 'class', kind: 'class' },
  { term: 'interface', kind: 'interface' },
  { term: 'enum', kind: 'enum' },
  { term: 'type', kind: 'type' },
  { term: 'variable', kind: 'variable' },
  { term: 'protocol', kind: 'protocol' },
  { term: 'grpc', kind: 'protocol' },
  { term: 'http', kind: 'protocol' },
  { term: 'json', kind: 'protocol' },
  { term: 'rpc', kind: 'protocol' },
  { term: 'module', kind: 'module' },
  { term: 'route', kind: 'module' },
  { term: 'hook', kind: 'module' },
  { term: 'drizzle', kind: 'tool' },
  { term: 'schema', kind: 'type' },
  { term: 'migration', kind: 'module' },
  { term: 'classifier', kind: 'model' },
  { term: 'reranker', kind: 'model' },
  { term: 'retriever', kind: 'model' },
  { term: 'index', kind: 'tool' },
  { term: 'worker', kind: 'module' },
  { term: 'sidecar', kind: 'tool' },
  { term: 'langextract', kind: 'tool' },
  { term: 'langchain', kind: 'tool' },
];

// Lexical signals that indicate a task is a command/verification rather than a
// design or analysis task. Used to set the `kind` field on enriched rows.
const COMMAND_SIGNALS = [
  'rg ', 'git ', 'npm ', 'node ', 'docker ', 'curl ', 'pytest ', 'npm run ',
  'grep ', 'find ', 'ls ', 'sed ', 'awk ', 'cat ', 'diff ', 'make ', 'cargo ',
  'go run ', 'python ', 'wsl ', 'wslx ', 'taskkill ', 'kubectl ', 'trivy ',
];

// Lexical signals that indicate a task is prose/design/analysis.
const PROSE_SIGNALS = [
  '**', 'design', 'review', 'reconcile', 'propose', 'spec', 'contract', 'audit',
  'verify', 'confirm', 'rebuild', 'wire', 'integrate', 'synthesize', 'classify',
  'embed', 'cluster', 'rank', 'fuse', 'mirror', 'project', 'promote', 'gate',
];

// --- corpus ---------------------------------------------------------------------
function loadCorpus(rawPath) {
  const raw = fs.readFileSync(rawPath, 'utf8');
  const lines = raw.split('\n').filter(l => l.trim());
  const rows = lines.map(l => JSON.parse(l));
  if (rows.length === 0) throw new Error('empty export');
  return rows;
}

function buildSignatureMatrix(rows) {
  // One-hot 9-domain signature per row -> rank-2 [N x 9] matrix for clustering.
  const matrix = rows.map(() => new Array(DOMAIN_VOCAB.length).fill(0));
  rows.forEach((r, i) => {
    for (const d of r.proposedDomains) {
      const idx = DOMAIN_VOCAB.indexOf(d);
      if (idx < 0) throw new Error(`UNKNOWN_DOMAIN:${r.taskId}:${d}`);
      matrix[i][idx] = 1;
    }
  });
  return matrix;
}

// --- entity extraction ----------------------------------------------------------
function extractEntities(text) {
  const found = new Map(); // term -> {term, kind, count}
  for (const { term, kind } of ENTITY_LEXICON) {
    const re = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
    const count = (text.match(re) || []).length;
    if (count > 0) found.set(term, { term, kind, count });
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

// Lexical proposals only; offsets are relative to the verified original task block.
function taskKnowledgeMentions(text) {
  const patterns = [
    ...ENTITY_LEXICON.map(({ term, kind }) => ({ kind, pattern: new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi') })),
    { kind: 'language', pattern: /\b(?:TypeScript|JavaScript|Python|Rust|Golang|Svelte|SQL|C\+\+)\b/gi },
    { kind: 'symbol-mention', pattern: /\b[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?=\s*\()/g },
    { kind: 'constraint', pattern: /\b(?:must|never|do not|required|only)\b[^\r\n.!?]*/gi },
    { kind: 'capability', pattern: /\b(?:retrieval|classification|indexing|reranking|validation|embedding|authorization)\b/gi },
  ];
  const seen = new Set(), mentions = [];
  for (const { kind, pattern } of patterns) for (const match of text.matchAll(pattern)) {
    const startByte = Buffer.byteLength(text.slice(0, match.index));
    const endByte = startByte + Buffer.byteLength(match[0]);
    const key = JSON.stringify([kind, startByte, endByte]);
    if (seen.has(key)) continue;
    seen.add(key);
    mentions.push({ text: match[0], kind, startByte, endByte, authority: 'LEXICAL_PROPOSAL' });
  }
  return mentions.sort((a, b) => a.startByte - b.startByte || a.kind.localeCompare(b.kind));
}

function classifyTaskKind(text) {
  const t = text.trim();
  if (COMMAND_SIGNALS.some(s => t.includes(s))) return 'command';
  if (PROSE_SIGNALS.some(s => t.includes(s))) return 'prose';
  return 'mixed';
}

// --- enrich ---------------------------------------------------------------------
function enrichRow(row, emLabel, emCos, sidecar) {
  const domainSig = row.proposedDomains.slice();
  const entities = extractEntities(row.text);
  const kind = classifyTaskKind(row.text);
  const enriched = {
    ...row,
    // derived organization fields (proposed, non-canonical)
    cluster_id: `em:${String(emLabel).padStart(2, '0')}`,
    cluster_kind: 'emeans-domain-signature',
    cluster_cosine: emCos,
    taxonomy_alignment: { authority: 'PROPOSAL_ONLY', domain_recipe: 'domain-active-basis-v2',
      semantic: null, structural: null, semantic_available: false, structural_available: false },
    proposed_domains: domainSig,
    task_kind: kind,
    entities: entities.map(e => ({ term: e.term, kind: e.kind, count: e.count })),
    sidecar_entities: sidecar?.entities ?? null,
    sidecar_success: sidecar?.success ?? null,
  };
  return enriched;
}

async function main() {
  if (process.argv.includes('--sidecar')) throw new Error('SIDECAR_CANARY_REQUIRES_SEPARATE_AUTHORIZATION');
  const t0 = Date.now();
  const rows = loadCorpus(exportPath);
  log(`loaded ${rows.length} rows`);

  // 1. clustering over the 9-domain signature
  const matrix = buildSignatureMatrix(rows);
  const clustering = clusterDomainSignaturesV1(matrix);
  const { kmeans: km, emeans: em } = clustering;
  const emCos = em.cosines;
  const basisLabels = matrix.map(row => row.some(Boolean) ? row.indexOf(1) + 1 : 0);
  const basisScores = domainAssignmentScoresV1(matrix, basisLabels, clustering.basis);
  const sourceFiles = new Map();
  const sourceBlocks = rows.map(row => {
    if (!sourceFiles.has(row.sourceRef)) {
      const target = path.resolve(root, row.sourceRef);
      if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error('TASK_SOURCE_OUTSIDE_ROOT');
      try { sourceFiles.set(row.sourceRef, fs.readFileSync(target)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; sourceFiles.set(row.sourceRef, null); }
    }
    const bytes = sourceFiles.get(row.sourceRef);
    return bytes ? readOpenSpecTaskBlockV1(bytes, row) : { status: 'SOURCE_UNAVAILABLE' };
  });

  // 2. enrich every row
  const enriched = rows.map((r, i) => ({ ...enrichRow({ ...r, text: sourceBlocks[i].text ?? r.text }, em.labels[i], emCos[i], null),
    kmeans_cluster_id: `km:${String(km.labels[i]).padStart(2, '0')}`,
    kmeans_cosine: km.cosines[i],
    domain_scores: { revision: 'final-centroid-cosine-v1',
      fixed_basis: { clusterId: basisLabels[i], assignedCentroidCosine: basisScores[i].rawCosine }, emeans: em.assignmentScores[i], kmeans: km.assignmentScores[i],
      availability: matrix[i].some(Boolean) ? 'MEASURED' : 'UNCLASSIFIED' },
    source_block: sourceBlocks[i], original_text: r.text,
    nlp_mentions: sourceBlocks[i].text ? taskKnowledgeMentions(sourceBlocks[i].text) : [],
    mention_offsets: 'UTF8_BYTES_RELATIVE_TO_BLOCK',
    knowledge_lanes: { domain9: { status: matrix[i].some(Boolean) ? 'PROPOSAL_ONLY' : 'UNCLASSIFIED' },
      eg2: { status: 'NOT_MATERIALIZED' }, structural: { status: 'NOT_MATERIALIZED' } } }));

  // 3. emit enriched NDJSON (stable order by line)
  // Preserve the input ordinal order; line numbers repeat across changes.
  if (new Set(enriched.map(row => row.taskId)).size !== rows.length ||
    enriched.some(row => !row.taskId || !Number.isFinite(row.cluster_cosine))) throw new Error('ORGANIZED_TASK_IDENTITY_INVALID');
  const ndjson = enriched.map(row => JSON.stringify(row)).join('\n') + '\n';
  log(`wrote enriched ${enriched.length} rows -> ${path.relative(root, enrichedPath)}`);

  // 4. build the .okf taxonomy manifest
  const clusters = buildClusterManifest(em, km, rows, enriched);
  const domains = buildDomainManifest(rows, enriched);
  const concepts = buildConceptManifest(em, km, rows, enriched);
  const ajv = new Ajv2020({ strict: false });
  const conceptValidator = ajv.compile(JSON.parse(fs.readFileSync(path.join(root, '.okf/schemas/okf-concept-gap-v1.schema.json'), 'utf8')));
  if (!concepts.every(c => conceptValidator(c))) throw new Error('OKF_CONCEPT_SCHEMA_INVALID');
  const entities = buildEntityManifest(rows, enriched);

  const manifest = {
    schema: 'atlas.openspec-task-taxonomy.v1',
    version: 1,
    canonical_authority: false,
    writes_performed: false,
    source: {
      export: path.relative(root, exportPath),
      rows: rows.length,
      status_distribution: countBy(rows, 'status'),
      scope: rows[0].scope,
    },
    method: {
      clustering: 'emeans-domain-signature',
      k: DOMAIN_VOCAB.length,
      recipe: clustering.recipe,
      feature_space: { type: 'multi-hot-domain-signature', dimension: DOMAIN_VOCAB.length, vocabulary: DOMAIN_VOCAB },
      determinism: 'cpu-deterministic',
    },
    clusters,
    domains,
    concepts,
    entities,
  };
  // Strip Set/other JS-specific values before emitting portable YAML.
  const yaml = stringify(JSON.parse(JSON.stringify(manifest)), { defaultStringType: 'QUOTE_DOUBLE' });
  if (parse(yaml).source.rows !== rows.length || ndjson.trimEnd().split('\n').map(JSON.parse).length !== rows.length)
    throw new Error('ORGANIZED_OUTPUT_VALIDATION_FAILED');
  const sample = [];
  for (const [stratum, limit, matches] of [
    ['unclassified', 64, r => r.proposedDomains.length === 0],
    ['single', 32, r => r.proposedDomains.length === 1],
    ['multi', 32, r => r.proposedDomains.length > 1],
  ]) {
    const ranked = rows.filter(matches).map(row => ({ row,
      order: createHash('sha256').update(`openspec-nlp-canary-v1:${row.taskId}`).digest('hex') }))
      .sort((a, b) => a.order.localeCompare(b.order) || a.row.taskId.localeCompare(b.row.taskId));
    if (ranked.length < limit) throw new Error(`CANARY_STRATUM_INSUFFICIENT:${stratum}`);
    sample.push(...ranked.slice(0, limit).map(({ row }) => ({ taskId: row.taskId, taskRevision: row.taskRevision,
      sourceRef: row.sourceRef, sourceSha256: row.sourceSha256, proposedDomains: row.proposedDomains,
      text: sourceBlocks[rows.indexOf(row)].text ?? null, sourceBlock: sourceBlocks[rows.indexOf(row)],
      mentions: sourceBlocks[rows.indexOf(row)].text ? taskKnowledgeMentions(sourceBlocks[rows.indexOf(row)].text) : [],
      mentionOffsets: 'UTF8_BYTES_RELATIVE_TO_BLOCK', sidecarRequestContract: '/classify:ClassificationRequestV1',
      stratum, qualification: sourceBlocks[rows.indexOf(row)].status === 'SOURCE_BYTES_VERIFIED' ? 'PROPOSAL_ONLY' : 'BLOCKED_SOURCE', sidecarInvoked: false })));
  }
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(enrichedPath, ndjson);
  fs.writeFileSync(manifestPath, yaml);
  fs.writeFileSync(path.join(outputDir, 'nlp-canary-input-v1.ndjson'), sample.map(row => JSON.stringify(row)).join('\n') + '\n');
  log(`wrote taxonomy manifest -> ${path.relative(root, manifestPath)}`);

  // 5. report
  const report = {
    schema: 'atlas.organize-openspec-tasks.v1',
    canonical_authority: false,
    writes_performed: false,
    duration_ms: null, // Runtime timing is excluded from reproducible payloads.
    rows: rows.length,
    clusters: clusters.length,
    sidecar_used: useSidecar,
    clustering: { recipe: clustering.recipe, vocabulary: DOMAIN_VOCAB, active: clustering.activeOrdinals.length,
      unclassified: clustering.unclassifiedOrdinals.length, score_shape: em.scoreShape,
      basis: clustering.basis, kmeans_centers: km.centers, emeans_centers: em.centers,
      centroid_norms: em.centroidNorms, objective_history: em.history,
      iterations: em.iterations, converged: em.converged, membership_counts: em.membershipCounts,
      input_sha256: createHash('sha256').update(fs.readFileSync(exportPath)).digest('hex'),
      output_sha256: createHash('sha256').update(ndjson).digest('hex') },
    outputs: {
      enriched_ndjson: path.basename(enrichedPath),
      taxonomy_manifest: path.basename(manifestPath),
      report: path.basename(reportPath),
    },
    summary: {
      clusters_by_size: clusters.map(c => ({ id: c.id, label: c.label, size: c.size })),
      domain_sizes: domains.map(d => ({ id: d.id, label: d.label, size: d.size })),
    },
  };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  log(`wrote report -> ${path.relative(root, reportPath)}`);
  log(`done in ${report.duration_ms} ms`);
}

function countBy(rows, key) {
  const o = {};
  for (const r of rows) o[r[key]] = (o[r[key]] || 0) + 1;
  return o;
}

function buildClusterManifest(em, km, rows, enriched) {
  if (!enriched) return [];
  // Line numbers repeat across changes; task IDs identify members.
  const byCluster = {};
  enriched.forEach((r) => {
    const c = byCluster[r.cluster_id] ||= {
      id: r.cluster_id, label: '', members: [], membersLines: [], domains: new Set(), status: { DONE: 0, OPEN: 0 },
    };
    c.members.push(r.taskId);
    for (const d of r.proposedDomains) c.domains.add(d);
    c.status[r.status] = (c.status[r.status] || 0) + 1;
  });
  const clusterList = Object.values(byCluster).sort((a, b) => b.members.length - a.members.length);
  const clusters = clusterList.map(c => {
    const rowById = new Map(rows.map(r => [r.taskId, r]));
    const member_lines = c.members.map(id => rowById.get(id).line);
    const member_changes = [...new Set(c.members.map(l => rowById.get(l)?.change ?? ''))];
    return {
      id: c.id,
      label: c.id === 'em:00' ? 'unclassified' : DOMAIN_VOCAB[Number(c.id.split(':')[1]) - 1] + ' (initial basis)',
      size: c.members.length,
      member_lines,
      member_task_ids: c.members,
      member_changes,
      dominant_domains: [...c.domains].sort((a, b) => {
        const ca = countIn(c.members, rows, rowById, a), cb = countIn(c.members, rows, rowById, b);
        return cb - ca;
      }).slice(0, 5),
      status: c.status,
      kmeans_size: km.labels.filter(l => l === Number(c.id.split(':')[1])).length,
    };
  });
  return clusters;
}

function countIn(memberLines, rows, rowById, domain) {
  return memberLines.filter(l => rowById.get(l)?.proposedDomains?.includes(domain)).length;
}

function buildDomainManifest(rows, enriched) {
  const byDomain = {};
  for (const d of DOMAIN_VOCAB) byDomain[d] = { id: d, label: d, size: 0, lines: [], changes: new Set() };
  // Look rows up by line id (enriched is sorted by line, not by file order).
  const rowById = new Map(rows.map(r => [r.taskId, r]));
  enriched.forEach((r) => {
    for (const d of r.proposed_domains) {
      const o = byDomain[d];
      o.size++;
      o.lines.push(r.taskId);
      o.changes.add(r.change);
    }
  });
  return DOMAIN_VOCAB.map(d => {
    const o = byDomain[d];
    return {
      id: d,
      label: d,
      size: o.size,
      size_done: o.lines.filter(l => rowById.get(l)?.status === 'DONE').length,
      size_open: o.lines.filter(l => rowById.get(l)?.status === 'OPEN').length,
      task_ids: o.lines,
      changes: [...o.changes],
    };
  });
}

function buildConceptManifest(em, km, rows, enriched) {
  // A concept = a (cluster x dominant-domain) pairing that is non-trivial,
  // i.e. a recurring task theme. Emit one concept per cluster.
  const clusterList = Array.isArray(enriched) ? buildClusterManifest(em, km, rows, enriched) : [];
  const concepts = [];
  for (const c of clusterList) {
    if (!c || c.id === 'em:00' || c.size < 3) continue;
    concepts.push({
      schema: 'atlas.okf-concept-gap.v1',
      gap_id: `openspec-domain-${c.id}`,
      concept_id: `${c.id}`,
      title: `task cluster ${c.id} (${c.size} lines)`,
      summary: `Recurring OpenSpec task lines cluster by ${c.dominant_domains.join(', ')}.`,
      status: 'NOT_PROVEN',
      owner: 'parent-atlas-okf',
      evidence: c.member_task_ids.slice(0, 10).map(id => ({ ref: `task:${id}` })),
      discovered_at: 'snapshot:' + createHash('sha256').update(JSON.stringify(c.member_task_ids)).digest('hex'),
    });
  }
  return concepts;
}

function buildEntityManifest(rows, enriched) {
  const tally = new Map();
  for (const r of enriched) for (const e of r.entities) {
    const key = `${e.term}:${e.kind}`;
    tally.set(key, (tally.get(key) || 0) + e.count);
  }
  return [...tally.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 100)
    .map(([key, total]) => {
      const [term, kind] = key.split(':');
      return { term, kind, total_occurrences: total };
    });
}

main().catch(e => { console.error(e); process.exit(1); });
