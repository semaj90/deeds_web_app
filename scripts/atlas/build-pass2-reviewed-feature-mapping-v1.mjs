#!/usr/bin/env node
/**
 * Build a source-byte-verified, proposal-only Pass 2 feature-mapping candidate
 * from an existing OpenSpec/.okf proposal batch run. No IDs or labels are minted.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FEATURE_LABEL_REGISTRY_PATH, rankFeatureLabelCandidatesV1, readFeatureLabelRegistryV1 } from './lib/pass2-feature-label-candidates-v1.mjs';

const ROOT = process.cwd();
const DEFAULT_BATCH_DIR = '.tmp/atlas/openspec-okf-proposal-batches-v2-current-workboard-w4';
const DEFAULT_REPORT = '.tmp/atlas/pass2-reviewed-feature-mapping-v1.json';
const DEFAULT_STATUS = '.tmp/atlas/pass2-6-owner-execution-status-v1.json';
const NLP_URL = (process.env.NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095').replace(/\/$/, '');

function arg(name, fallback = null) {
  const prefix = `--${name}=`;
  const match = process.argv.slice(2).find((value) => value.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

function hasFlag(name) {
  return process.argv.slice(2).includes(`--${name}`);
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function normalizeSha(value) {
  return String(value ?? '').replace(/^sha256:/i, '').toLowerCase();
}

function repoPath(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath.trim() || path.isAbsolute(relativePath)) return null;
  const absolute = path.resolve(ROOT, relativePath);
  const rel = path.relative(ROOT, absolute);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  return absolute;
}

const fileCache = new Map();
function readRepoFile(relativePath) {
  const absolute = repoPath(relativePath);
  if (!absolute || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return null;
  if (!fileCache.has(absolute)) {
    const bytes = fs.readFileSync(absolute);
    fileCache.set(absolute, { bytes, sha256: sha256(bytes) });
  }
  return fileCache.get(absolute);
}

function exactSpan(bytes, start, end, expectedSha = null) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > bytes.length) return false;
  const span = bytes.subarray(start, end);
  if (!Buffer.from(span.toString('utf8'), 'utf8').equals(span)) return false;
  return expectedSha === null || sha256(span) === normalizeSha(expectedSha);
}

function verifyTaskSource(proposal) {
  const source = proposal.taskSource;
  if (!source?.sourceRef || !source.fileSha256 || !source.lineSha256) return { ok: false, reason: 'TASK_SOURCE_BINDING_MISSING' };
  const file = readRepoFile(source.sourceRef);
  if (!file) return { ok: false, reason: 'TASK_SOURCE_FILE_UNAVAILABLE' };
  if (file.sha256 !== normalizeSha(source.fileSha256)) return { ok: false, reason: 'TASK_SOURCE_FILE_HASH_MISMATCH' };
  if (!exactSpan(file.bytes, source.utf8ByteStart, source.utf8ByteEnd, source.lineSha256)) {
    return { ok: false, reason: 'TASK_SOURCE_LINE_SPAN_OR_HASH_MISMATCH' };
  }
  return { ok: true, fileSha256: file.sha256 };
}

function verifyDeclarationSource(proposal, recommendation) {
  const sourceRef = recommendation.sourceRef;
  const file = readRepoFile(sourceRef);
  if (!file) return { ok: false, reason: 'DECLARATION_SOURCE_FILE_UNAVAILABLE' };
  if (file.sha256 !== normalizeSha(recommendation.fileSha256)) return { ok: false, reason: 'DECLARATION_SOURCE_FILE_HASH_MISMATCH' };

  const symbol = recommendation.symbolRef;
  const symbolName = recommendation.symbol_name ?? symbol?.symbol_name ?? symbol?.name ?? null;
  const declarationName = typeof symbolName === 'string' ? symbolName.split('.').at(-1) : null;
  const start = symbol?.byte_start ?? recommendation.byte_start;
  const end = symbol?.byte_end ?? recommendation.byte_end;
  if (!symbolName || !declarationName || !exactSpan(file.bytes, start, end)) return { ok: false, reason: 'DECLARATION_SYMBOL_SPAN_INVALID' };
  const span = file.bytes.subarray(start, end);
  if (!span.includes(Buffer.from(declarationName, 'utf8'))) return { ok: false, reason: 'DECLARATION_NAME_NOT_IN_SPAN' };

  return {
    ok: true,
    fileSha256: file.sha256,
    symbolSpanSha256: sha256(span),
    symbolName,
    declarationName,
    nodeKind: recommendation.node_kind ?? symbol?.node_kind ?? null,
    isExported: Boolean(symbol?.is_exported),
    byteStart: start,
    byteEnd: end,
    symbolId: null,
    symbolIdDisposition: 'UNRESOLVED_NO_CANONICAL_SYMBOL_REGISTRY_READBACK',
  };
}

function oakSearchTerms(declaration) {
  const raw = [declaration.symbolName, ...(declaration.relatedOkfTopicIds ?? [])].filter(Boolean).join(' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  const stop = new Set(['parent', 'atlas', 'v1', 'v2', 'schema', 'type', 'interface']);
  return [...new Set(raw.split(/[^A-Za-z0-9:]+/).filter((value) => value.length >= 3 && !stop.has(value.toLowerCase())))]
    .slice(0, 16);
}

async function queryOak(terms) {
  if (!terms.length) return { status: 'NO_SEARCH_TERMS', hints: [], matches: [], ontologyRevision: null, producerRevision: null };
  try {
    const res = await fetch(`${NLP_URL}/ontology/oaklib/search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ terms, maxCandidatesPerTerm: 2 }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { status: `HTTP_${res.status}`, hints: [], matches: [], ontologyRevision: null, producerRevision: null };
    const data = await res.json();
    const bundle = data.candidateBundle;
    if (data.schema !== 'atlas.oaklib-label-search-response.v1'
        || data.status !== 'PROPOSAL_ONLY'
        || data.canonicalAuthority !== false
        || data.writesPerformed !== false
        || bundle?.schema !== 'atlas.oaklib-candidate-bundle.v1'
        || bundle.canonicalAuthority !== false
        || bundle.ontologyRevision !== data.ontologyRevision
        || bundle.producerRevision !== data.producerRevision
        || !Array.isArray(data.matches)) {
      return { status: 'INVALID_RESPONSE', hints: [], matches: [], ontologyRevision: null, producerRevision: null };
    }
    const matches = data.matches.filter((row) => typeof row?.searchText === 'string' && Array.isArray(row.externalIds))
      .map((row) => ({
        searchText: row.searchText,
        externalIds: [...new Set(row.externalIds.filter((value) => typeof value === 'string'))].slice(0, 2),
      }));
    const hints = [...new Set(matches.flatMap((row) => row.externalIds))].slice(0, 16);
    return {
      status: 'AVAILABLE_PROPOSAL_ONLY',
      hints,
      matches,
      ontologyRevision: data.ontologyRevision,
      producerRevision: data.producerRevision,
    };
  } catch {
    return { status: 'UNAVAILABLE', hints: [], matches: [], ontologyRevision: null, producerRevision: null };
  }
}

async function mapLimit(values, limit, mapper) {
  const results = new Array(values.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= values.length) return;
      results[index] = await mapper(values[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

const batchDirArg = arg('batch-dir', DEFAULT_BATCH_DIR);
const manifestArg = arg('manifest', path.join(batchDirArg, 'batch-manifest.json'));
const reportPath = arg('out', DEFAULT_REPORT);
const statusPath = arg('status-out', DEFAULT_STATUS);
const maxDeclarations = Number.parseInt(arg('limit-declarations', '0'), 10);
const oakLimit = Number.parseInt(arg('oak-limit', '25'), 10);
if (!Number.isInteger(maxDeclarations) || maxDeclarations < 0 || !Number.isInteger(oakLimit) || oakLimit < 0) {
  throw new Error('INVALID_LIMIT_ARGUMENT');
}

const manifestAbsolute = repoPath(manifestArg);
if (!manifestAbsolute) throw new Error('BATCH_MANIFEST_PATH_OUTSIDE_REPOSITORY');
const manifestBytes = fs.readFileSync(manifestAbsolute);
const manifest = JSON.parse(manifestBytes.toString('utf8'));
if (manifest.schema !== 'atlas.openspec-okf-proposal-batch-run.v2' || manifest.status !== 'COMPLETE_FOR_BOUND_OPEN_TASK_TUPLES') {
  throw new Error('BATCH_MANIFEST_NOT_COMPLETE_V2');
}

const batchDirAbsolute = repoPath(batchDirArg);
if (!batchDirAbsolute) throw new Error('BATCH_DIRECTORY_OUTSIDE_REPOSITORY');
const featureLabelRegistryAbsolute = repoPath(FEATURE_LABEL_REGISTRY_PATH);
if (!featureLabelRegistryAbsolute) throw new Error('FEATURE_LABEL_REGISTRY_PATH_INVALID');
const featureLabelRegistry = readFeatureLabelRegistryV1(featureLabelRegistryAbsolute);
const declarations = [];
const reviewQueue = [];
const inputArtifacts = [];
let proposalsScanned = 0;
let moduleRecommendationsScanned = 0;
let explicitDeclarationCandidates = 0;
let parserBackedDeclarationCandidates = 0;
let nonParserSymbolCandidates = 0;
let rejectedBatchArtifacts = 0;

for (const batch of [...manifest.batches].sort((a, b) => a.index - b.index)) {
  const recPath = path.join(batchDirAbsolute, path.basename(batch.recommendationPath));
  if (!fs.existsSync(recPath)) {
    rejectedBatchArtifacts += 1;
    reviewQueue.push({ reason: 'BATCH_RECOMMENDATION_ARTIFACT_MISSING', batchIndex: batch.index, sourcePath: batch.recommendationPath });
    continue;
  }
  const recBytes = fs.readFileSync(recPath);
  const actualDigest = sha256(recBytes);
  if (actualDigest !== normalizeSha(batch.recommendationSha256)) {
    rejectedBatchArtifacts += 1;
    reviewQueue.push({ reason: 'BATCH_RECOMMENDATION_HASH_MISMATCH', batchIndex: batch.index, sourcePath: batch.recommendationPath });
    continue;
  }
  const doc = JSON.parse(recBytes.toString('utf8'));
  if (normalizeSha(doc.currentWorkboardSha256) !== normalizeSha(manifest.workboardSha256)
      || normalizeSha(doc.inputPlanSha256) !== normalizeSha(manifest.inputPlanSha256)) {
    rejectedBatchArtifacts += 1;
    reviewQueue.push({ reason: 'BATCH_REVISION_FENCE_MISMATCH', batchIndex: batch.index, sourcePath: batch.recommendationPath });
    continue;
  }
  inputArtifacts.push({ batchIndex: batch.index, sourcePath: batch.recommendationPath, sha256: `sha256:${actualDigest}` });

  for (const proposal of doc.proposals ?? []) {
    proposalsScanned += 1;
    const taskReadback = verifyTaskSource(proposal);
    const taskId = proposal.taskRef?.taskId ?? null;
    const taskStatus = proposal.taskSource?.sourceCheckboxState ?? proposal.taskRef?.sourceCheckboxState ?? 'UNKNOWN';
    if (!taskReadback.ok || !taskId || !['OPEN', 'IN_PROGRESS'].includes(taskStatus)) {
      reviewQueue.push({
        reason: taskReadback.ok ? 'TASK_ID_MISSING_OR_NOT_OPEN' : taskReadback.reason,
        taskId,
        taskStatus,
        sourceRef: proposal.taskSource?.sourceRef ?? null,
        lineNumber: proposal.taskSource?.lineNumber ?? null,
        sourceFileSha256: proposal.taskSource?.fileSha256 ?? null,
      });
      continue;
    }

    for (const recommendation of proposal.moduleRecommendations ?? []) {
      moduleRecommendationsScanned += 1;
      if (!recommendation.symbolRef) continue;
      explicitDeclarationCandidates += 1;
      if (recommendation.resolutionProvenance !== 'parser_ast') {
        nonParserSymbolCandidates += 1;
        reviewQueue.push({
          reason: 'DECLARATION_NOT_PARSER_BACKED',
          taskId,
          taskSourceRef: proposal.taskSource.sourceRef,
          taskLineNumber: proposal.taskSource.lineNumber,
          sourceRef: recommendation.sourceRef ?? null,
          symbolName: recommendation.symbol_name ?? recommendation.symbolRef?.symbol_name ?? null,
          resolutionProvenance: recommendation.resolutionProvenance ?? null,
          fileSha256: recommendation.fileSha256 ?? null,
        });
        continue;
      }
      parserBackedDeclarationCandidates += 1;
      const declarationReadback = verifyDeclarationSource(proposal, recommendation);
      if (!declarationReadback.ok) {
        reviewQueue.push({
          reason: declarationReadback.reason,
          taskId,
          taskSourceRef: proposal.taskSource.sourceRef,
          taskLineNumber: proposal.taskSource.lineNumber,
          sourceRef: recommendation.sourceRef ?? null,
          symbolName: recommendation.symbol_name ?? recommendation.symbolRef?.symbol_name ?? null,
          sourceFileSha256: recommendation.fileSha256 ?? null,
        });
        continue;
      }

      declarations.push({
        taskId,
        taskStatus,
        taskRevision: proposal.taskRef.taskRevision,
        workspaceRevision: manifest.workspaceRevision ?? null,
        sourceManifestDigest: manifest.inputPlanSha256,
        taskSourceRef: proposal.taskSource.sourceRef,
        taskSourceFileSha256: `sha256:${taskReadback.fileSha256}`,
        taskLineSha256: proposal.taskSource.lineSha256,
        taskLineByteSpan: { startByte: proposal.taskSource.utf8ByteStart, endByte: proposal.taskSource.utf8ByteEnd },
        sourceRef: recommendation.sourceRef,
        sourceContentSha256: `sha256:${declarationReadback.fileSha256}`,
        resolutionProvenance: recommendation.resolutionProvenance,
        symbolHitQuality: recommendation.symbolHitQuality ?? null,
        symbolId: declarationReadback.symbolId,
        symbolIdDisposition: declarationReadback.symbolIdDisposition,
        symbolName: declarationReadback.symbolName,
        declarationName: declarationReadback.declarationName,
        nodeKind: declarationReadback.nodeKind,
        isExported: declarationReadback.isExported,
        symbolByteSpan: { startByte: declarationReadback.byteStart, endByte: declarationReadback.byteEnd },
        symbolSpanSha256: `sha256:${declarationReadback.symbolSpanSha256}`,
        helperId: null,
        candidateFeatureIds: [],
        candidateFeatureLabels: rankFeatureLabelCandidatesV1({
          entries: featureLabelRegistry.entries,
          symbolName: declarationReadback.symbolName,
          relatedOkfTopicIds: recommendation.relatedOkfTopicIds ?? [],
          limit: 3,
        }),
        featureLabelProposal: null,
        reviewStatus: 'REVIEW_REQUIRED',
        reviewReceiptId: null,
        ontologyTermIds: [],
        oakCurieHints: [],
        relatedOkfTopicIds: recommendation.relatedOkfTopicIds ?? [],
        lexicalRankSharePercent: recommendation.rankSharePercent ?? null,
        scoreSemantics: recommendation.scoreSemantics ?? null,
        batchIndex: batch.index,
      });
    }
  }
}

declarations.sort((a, b) => a.batchIndex - b.batchIndex
  || a.taskId.localeCompare(b.taskId)
  || a.sourceRef.localeCompare(b.sourceRef)
  || a.symbolByteSpan.startByte - b.symbolByteSpan.startByte
  || a.symbolName.localeCompare(b.symbolName));

if (maxDeclarations > 0 && declarations.length > maxDeclarations) declarations.length = maxDeclarations;
if (hasFlag('probe-8095')) {
  const selected = declarations.slice(0, oakLimit);
  await mapLimit(selected, 4, async (declaration) => {
    const oakSearch = await queryOak(oakSearchTerms(declaration));
    declaration.oakSearch = oakSearch;
    declaration.oakCurieHints = oakSearch.hints;
    // OAK results remain suggestions and never become ontologyTermIds automatically.
  });
}

const report = {
  schema: 'atlas.pass2-reviewed-feature-mapping.v1',
  generatedAt: new Date().toISOString(),
  authority: 'PROPOSAL_ONLY',
  canonicalAuthority: false,
  writesPerformed: false,
  batchRun: {
    runId: manifest.runId,
    manifestSha256: `sha256:${sha256(manifestBytes)}`,
    workboardSha256: manifest.workboardSha256,
    inputPlanSha256: manifest.inputPlanSha256,
    workspaceRevision: manifest.workspaceRevision ?? null,
    workspaceAuthority: manifest.workspaceAuthority ?? false,
  },
  batchesExpected: manifest.batches.length,
  batchArtifactsVerified: inputArtifacts.length,
  rejectedBatchArtifacts,
  inputArtifacts,
  featureLabelRegistry: {
    sourceRef: FEATURE_LABEL_REGISTRY_PATH,
    sha256: `sha256:${sha256(featureLabelRegistry.bytes)}`,
    entryCount: featureLabelRegistry.entries.length,
    namespace: 'SHARED_FEATURE_LABEL_CLASSIFIER_KEYS_NOT_CANONICAL_FEATURE_TAXONOMY_OR_FEATURE_ID',
    candidatePolicy: 'Exact normalized alias-token overlap against symbol names and related .okf topic IDs; suggestions only.',
  },
  proposalsScanned,
  moduleRecommendationsScanned,
  explicitDeclarationCandidates,
  parserBackedDeclarationCandidates,
  nonParserSymbolCandidates,
  declarationSelection: {
    limitRequested: maxDeclarations || null,
    selectedCount: declarations.length,
    selectionOrder: 'batchIndex, taskId, sourceRef, byteStart, symbolName',
    note: maxDeclarations > 0 ? 'Bounded deterministic prefix; not evidence that all explicit declarations were reviewed.' : 'All source-verified explicit declarations.',
  },
  sourceByteVerifiedDeclarations: declarations.length,
  parserBackedSourceByteVerifiedDeclarations: declarations.filter((row) => row.resolutionProvenance === 'parser_ast').length,
  canonicalSymbolIdsResolved: declarations.filter((row) => row.symbolId !== null).length,
  symbolRegistryReadback: {
    performed: false,
    status: 'BLOCKED_NO_ADMITTED_WORKSPACE_OR_SOURCE_REVISION_BOUND_REGISTRY_KEY',
    ownerRef: 'scripts/atlas/adapt-tree-bound-symbol-registry-to-materializer-v1.mjs',
  },
  registeredFeatureIdsResolved: 0,
  featureIdRegistryReadback: {
    performed: false,
    status: 'NOT_ATTEMPTED_NO_TASK_BOUND_FEATURE_REGISTRY_CONTRACT',
    ownerRefs: ['feature-label-semantic-derivation', 'sveltekit-frontend/src/lib/server/atlas/feature-matrix-schema.ts'],
  },
  featureLabelCandidateCount: declarations.filter((row) => row.candidateFeatureLabels.length > 0).length,
  reviewedMappings: 0,
  featureLabelProposalNullCount: declarations.filter((row) => row.featureLabelProposal === null).length,
  reviewQueueCount: reviewQueue.length,
  reviewQueue,
  featureMappingReviewQueue: declarations.map((row) => ({
    reason: 'FEATURE_LABEL_MAPPING_REQUIRES_HUMAN_REVIEW',
    taskId: row.taskId,
    workspaceRevision: row.workspaceRevision,
    sourceManifestDigest: row.sourceManifestDigest,
    taskLineSha256: row.taskLineSha256,
    sourceRef: row.sourceRef,
    sourceContentSha256: row.sourceContentSha256,
    resolutionProvenance: row.resolutionProvenance,
    symbolHitQuality: row.symbolHitQuality,
    symbolId: row.symbolId,
    symbolName: row.symbolName,
    nodeKind: row.nodeKind,
    byteStart: row.symbolByteSpan.startByte,
    byteEnd: row.symbolByteSpan.endByte,
    candidateFeatureLabels: row.candidateFeatureLabels,
    candidateFeatureIds: row.candidateFeatureIds,
    ontologyTermIds: row.ontologyTermIds,
    oakSearchStatus: row.oakSearch?.status ?? 'NOT_QUERIED',
    oakCurieHints: row.oakCurieHints,
    featureLabelProposal: null,
    reviewStatus: row.reviewStatus,
    reviewReceiptId: row.reviewReceiptId,
  })),
  featureMappingReviewQueueCount: declarations.length,
  declarations,
  status: rejectedBatchArtifacts === 0 ? 'SOURCE_VERIFIED_MAPPING_CANDIDATES_REVIEW_REQUIRED' : 'PARTIAL_BATCH_INPUT_REVIEW_REQUIRED',
  limitations: [
    'Local AST symbol spans are byte-verified but have no canonical atlas_symbol_registry readback; symbolId remains null.',
    'The existing symbol-registry adapter requires a sourceRevision-bound canonical key. This batch has no admitted workspaceRevision, so a file-local symbol name is not used to query or mint canonical identity.',
    'OAK search results, when requested, are hints only and are not copied into ontologyTermIds.',
    'Candidate feature labels are exact alias-token suggestions from the existing registry; they do not resolve feature_id or constitute reviewed mappings.',
    'The shared 12-key classifier label registry is distinct from the 21-key product feature taxonomy; no vocabulary conversion is assumed.',
    'Proposal output does not qualify for ACE cache admission or task dispatch.',
  ],
};

const status = {
  schema: 'atlas.pass2-6-owner-execution-status.v1',
  generatedAt: report.generatedAt,
  authority: 'PROPOSAL_ONLY',
  canonicalAuthority: false,
  writesPerformed: false,
  sourceOfTruth: 'Current proposal batch manifest and source-byte readback only; downstream owner statuses are not recomputed here.',
  passes: {
    pass2_reviewed_feature_mapping: {
      status: report.status,
      declarations: report.sourceByteVerifiedDeclarations,
      canonicalSymbolIdsResolved: report.canonicalSymbolIdsResolved,
      registeredFeatureIdsResolved: 0,
      reviewedMappings: 0,
      featureMappingReviewQueueCount: report.featureMappingReviewQueueCount,
      reportPath,
    },
    pass3_numerical_retrieval: { status: 'NOT_RECOMPUTED_BY_THIS_RUN' },
    pass4_ace_v3_admission: { status: 'BLOCKED_NO_ADMITTED_FEATURE_SNAPSHOT_OR_TOKENIZER_BOUND_PROMPT_PLAN' },
    pass5_agentic_completion: { status: 'NOT_RECOMPUTED_BY_THIS_RUN' },
    pass6_learning_observability: { status: 'NOT_RECOMPUTED_BY_THIS_RUN; HUMAN_REVIEWED_OUTCOMES_REQUIRED' },
  },
};

for (const outputPath of [reportPath, statusPath]) {
  const absolute = repoPath(outputPath);
  if (!absolute) throw new Error(`OUTPUT_PATH_OUTSIDE_REPOSITORY:${outputPath}`);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
}
fs.writeFileSync(repoPath(reportPath), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
fs.writeFileSync(repoPath(statusPath), `${JSON.stringify(status, null, 2)}\n`, 'utf8');

console.log(JSON.stringify({
  reportPath,
  statusPath,
  status: report.status,
  batchArtifactsVerified: report.batchArtifactsVerified,
  proposalsScanned,
  explicitDeclarationCandidates,
  parserBackedDeclarationCandidates,
  nonParserSymbolCandidates,
  sourceByteVerifiedDeclarations: declarations.length,
  canonicalSymbolIdsResolved: report.canonicalSymbolIdsResolved,
  registeredFeatureIdsResolved: 0,
  reviewQueueCount: reviewQueue.length,
}, null, 2));
