#!/usr/bin/env node
/** Join current workboard-bound OpenSpec tasks to byte-verified local .okf evidence candidates. */
import { createHash } from 'node:crypto';
import { readFile, realpath, mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { searchOkfChunkPlanBatchV1 } from './search-okf-chunk-plan-v1.mjs';
import { exactTaxonomyMatchesV1, exactTopicMatchesV1, getSourceAnalysisCacheStatsV1, rankDocumentAnalysisRecommendationsV1, readCodeRecommendationV1, SOURCE_CODE_EXTENSIONS, taskTerms } from './task-okf-recommendations-v1.mjs';
import {
  buildContextManifestV2,
  computeOrderedSelectionChecksumV1,
  computeSelectedOrdinalSetChecksumV1,
  ContextManifestV2Schema,
} from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { chooseCandidateBucket } from '../../sveltekit-frontend/src/lib/server/atlas/graph/graph-runtime-contracts.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';
import { GapLedgerEntryV1Schema, MultiDocumentAceProposalV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/contracts/atlas-adaptive-evidence-contracts-v1.js';
import { classifyUnboundChecklistRowV1 } from './lib/openspec-task-proposal-v1.mjs';
import { classifyAdaptiveIntentV1, computeAdaptiveLaneWeightsV1 } from './adaptive-intent-retrieval-controller-v1.mts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Map(process.argv.slice(2).filter((value) => value.startsWith('--')).map((value) => {
  const [key, ...rest] = value.slice(2).split('=');
  return [key, rest.join('=') || true];
}));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const prefixed = (value) => String(value ?? '').replace(/^sha256:/i, '').toLowerCase();
const asSha256 = (value) => `sha256:${prefixed(value)}`;

async function readProposalExcerptV1(candidate, plan) {
  const source = (plan.sources ?? []).find((row) => row.sourceRef === candidate.sourceRef);
  if (!source?.relativePath) throw new Error('ACE_PROPOSAL_SOURCE_NOT_IN_PINNED_PLAN');
  const sourceRoot = path.resolve(ROOT, plan.scanRoot);
  const absolute = path.resolve(sourceRoot, source.relativePath);
  const relative = path.relative(sourceRoot, absolute);
  if (!relative || relative === '.' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('ACE_PROPOSAL_SOURCE_OUTSIDE_PLAN_ROOT');
  const [rootReal, sourceReal] = await Promise.all([realpath(sourceRoot), realpath(absolute)]);
  const realRelative = path.relative(rootReal, sourceReal);
  if (!realRelative || realRelative === '.' || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) throw new Error('ACE_PROPOSAL_SOURCE_SYMLINK_ESCAPE');
  const bytes = await readFile(sourceReal);
  if (hash(bytes) !== prefixed(candidate.sourceRevision)) throw new Error('ACE_PROPOSAL_SOURCE_REVISION_STALE');
  const { startByte, endByte } = candidate.byteSpan;
  if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte) || startByte < 0 || endByte <= startByte || endByte > bytes.length) throw new Error('ACE_PROPOSAL_SOURCE_SPAN_INVALID');
  const chunkBytes = bytes.subarray(startByte, endByte);
  if (hash(chunkBytes) !== prefixed(candidate.chunkChecksum)) throw new Error('ACE_PROPOSAL_CHUNK_CHECKSUM_MISMATCH');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(chunkBytes);
  const excerpt = text.slice(0, 4000);
  const excerptEndByte = startByte + Buffer.byteLength(excerpt, 'utf8');
  return { excerpt, byteSpan: { startByte, endByte: excerptEndByte }, sourceSha256: asSha256(candidate.sourceRevision) };
}
const inputPath = path.resolve(ROOT, String(args.get('tasks') ?? ''));
const planPath = path.resolve(ROOT, String(args.get('plan') ?? ''));
const workboardPath = path.resolve(ROOT, String(args.get('workboard') ?? 'docs/reports/openspec-workboard-v1.json'));
const outputPath = path.resolve(ROOT, String(args.get('out') ?? ''));
const expectedPlanSha256 = String(args.get('expected-plan-sha256') ?? '').replace(/^sha256:/i, '').toLowerCase();
const expectedWorkboardSha256 = String(args.get('expected-workboard-sha256') ?? '').replace(/^sha256:/i, '').toLowerCase();
const limit = Number(args.get('limit') ?? 32);
const offset = Number(args.get('offset') ?? 0);
const topK = Number(args.get('top-k') ?? 4);
const KEYWORD_CORPUS_PATH = '.okf/corpora/keyword-corpus.yaml';
const TAXONOMY_PATH = '.okf/domains/atlas-domain-taxonomy.yaml';
const CAPABILITY_PROFILE_PATH = '.okf/domains/repository-capability-classification-v1.yaml';

function requireScratch(pathValue) {
  const scratch = path.resolve(ROOT, '.tmp/atlas');
  const relative = path.relative(scratch, pathValue);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('OUTPUT_MUST_BE_BELOW_ATLAS_SCRATCH');
  }
}

function verifyTaskSource(packet, workboard) {
  const sourcePath = String(packet.sourcePath ?? '');
  const absolute = path.resolve(ROOT, sourcePath);
  const relative = path.relative(ROOT, absolute);
  if (!sourcePath.startsWith('openspec/changes/') || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return { status: 'TASK_SOURCE_PATH_OUTSIDE_OPENSPEC', packet };
  }
  const sourceDigest = workboard.workboard.sourceFileHashes?.[sourcePath];
  if (prefixed(sourceDigest) !== prefixed(packet.sourceSpan?.fileSha256)) {
    return { status: 'WORKBOARD_SOURCE_HASH_MISMATCH', packet };
  }
  const matches = workboard.workboard.taskInventory.filter((row) => row.source === sourcePath && row.line === packet.lineNumber);
  if (matches.length !== 1) {
    const status = classifyUnboundChecklistRowV1({ checkboxMarker: packet.checkboxMarker, matchingWorkboardRows: matches.length });
    return status === 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW'
      ? { status, packet, absolute }
      : { status, packet };
  }
  const task = matches[0];
  if (task.state !== 'OPEN' || task.taskKey !== packet.workboardTaskKey || task.stableKey !== packet.stableKey ||
      task.logicalTaskKey !== packet.logicalTaskKey || task.taskIdentity?.taskRevision !== packet.taskRevision ||
      task.sourceCheckboxState !== packet.sourceCheckboxState ||
      packet.canonicalTaskIdentityAvailable !== true || String(packet.taskIdentityBasis).includes('AMBIGUOUS')) {
    return { status: 'CURRENT_TASK_IDENTITY_MISMATCH_OR_NOT_OPEN', packet };
  }
  return { status: 'TASK_ROW_BOUND', packet, task, absolute };
}

async function readTaskSource(binding) {
  const actual = await realpath(binding.absolute);
  const realRoot = await realpath(path.join(ROOT, 'openspec/changes'));
  const rel = path.relative(realRoot, actual);
  if (!rel || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('TASK_SOURCE_REALPATH_OUTSIDE_OPENSPEC');
  const bytes = await readFile(actual);
  const span = binding.packet.sourceSpan;
  if (hash(bytes) !== prefixed(span.fileSha256)) throw new Error('TASK_SOURCE_FILE_HASH_STALE');
  if (!Number.isSafeInteger(span.utf8ByteStart) || !Number.isSafeInteger(span.utf8ByteEnd) ||
      span.utf8ByteStart < 0 || span.utf8ByteEnd <= span.utf8ByteStart || span.utf8ByteEnd > bytes.length) {
    throw new Error('TASK_SOURCE_SPAN_INVALID');
  }
  const lineBytes = bytes.subarray(span.utf8ByteStart, span.utf8ByteEnd);
  new TextDecoder('utf-8', { fatal: true }).decode(lineBytes);
  if (hash(lineBytes) !== prefixed(span.lineSha256)) throw new Error('TASK_SOURCE_LINE_HASH_STALE');
  const marker = /^\s*[-*]\s+\[([ xX~!])\]\s+/.exec(lineBytes.toString('utf8'))?.[1]?.toLowerCase();
  if (!marker || marker !== String(binding.packet.checkboxMarker ?? '').toLowerCase()) throw new Error('TASK_SOURCE_CHECKBOX_MARKER_MISMATCH');
  if (![' ', '~', '!'].includes(marker)) throw new Error('TASK_SOURCE_LINE_NOT_OPEN_CHECKLIST');
  return { fileSha256: hash(bytes), lineSha256: hash(lineBytes), checkboxMarker: marker };
}

async function main() {
  if (!inputPath.startsWith(path.join(ROOT, '.tmp', 'atlas') + path.sep) ||
      !planPath.startsWith(path.join(ROOT, '.tmp', 'atlas') + path.sep) || !Number.isSafeInteger(limit) || limit < 1 || limit > 128 ||
      !Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isSafeInteger(topK) || topK < 1 || topK > 4) throw new Error('INPUT_OR_BATCH_BOUNDS_INVALID');
  if (args.has('workboard') && !workboardPath.startsWith(path.join(ROOT, '.tmp', 'atlas') + path.sep)) {
    throw new Error('WORKBOARD_OVERRIDE_MUST_BE_BELOW_ATLAS_SCRATCH');
  }
  requireScratch(outputPath);
  const [taskBytes, planBytes, workboardBytes] = await Promise.all([
    readFile(inputPath), readFile(planPath), readFile(workboardPath),
  ]);
  const [searchOwnerBytes, acePlaybookBytes, taskEvidenceOwnerBytes, recommendationOwnerBytes, keywordCorpusBytes, taxonomyBytes, capabilityProfileBytes, featureLabelPolicyBytes] = await Promise.all([
    readFile(path.join(ROOT, 'scripts/atlas/search-okf-chunk-plan-v1.mjs')),
    readFile(path.join(ROOT, '.okf/pipelines/agentic-documentation-context-v1.yaml')),
    readFile(fileURLToPath(import.meta.url)),
    readFile(path.join(ROOT, 'scripts/atlas/task-okf-recommendations-v1.mjs')),
    readFile(path.join(ROOT, KEYWORD_CORPUS_PATH)),
    readFile(path.join(ROOT, TAXONOMY_PATH)),
    readFile(path.join(ROOT, CAPABILITY_PROFILE_PATH)),
    readFile(path.join(ROOT, '.okf/pipelines/feature-label-agentic-error-fixing-v1.yaml')),
  ]);
  const keywordCorpus = parseYaml(keywordCorpusBytes.toString('utf8'));
  const taxonomy = parseYaml(taxonomyBytes.toString('utf8'));
  const capabilityProfile = parseYaml(capabilityProfileBytes.toString('utf8'));
  const featureLabelPolicy = parseYaml(featureLabelPolicyBytes.toString('utf8'));
  const tasks = JSON.parse(taskBytes.toString('utf8'));
  const plan = JSON.parse(planBytes.toString('utf8'));
  const workboard = JSON.parse(workboardBytes.toString('utf8'));
  if (tasks.schema !== 'atlas.openspec-dag-kag-proposal-bundle.v1' || tasks.canonicalAuthority !== false ||
      tasks.canonicalWritesPerformed !== false || tasks.sourceAuthorityVerified !== false) throw new Error('TASK_PROPOSAL_BUNDLE_SCHEMA_OR_AUTHORITY_INVALID');
  if (workboard.schema !== 'atlas.openspec.workboard.v1' || !Array.isArray(workboard.taskInventory) || !workboard.sourceFileHashes) {
    throw new Error('CURRENT_WORKBOARD_INVALID');
  }
  if (keywordCorpus.schema !== 'atlas.parent-atlas-agentic-retrieval-corpus.v1' || keywordCorpus.canonical_authority !== false ||
      keywordCorpus.indexing?.searchable !== false || !Array.isArray(keywordCorpus.entries)) throw new Error('OKF_KEYWORD_CORPUS_SCHEMA_OR_AUTHORITY_INVALID');
  if (taxonomy.domain_id !== 'atlas.domain-taxonomy' || taxonomy.canonical_authority?.canonical !== false ||
      taxonomy.matching_policy !== 'exact_group_id_only; no fuzzy or case-insensitive matching; unresolved values stay unresolved' || !Array.isArray(taxonomy.groups)) {
    throw new Error('OKF_DOMAIN_TAXONOMY_SCHEMA_OR_MATCH_POLICY_INVALID');
  }
  if (capabilityProfile.output_contract?.schema !== 'atlas.repository-capability-proposal.v1' ||
      capabilityProfile.output_contract?.canonical_feature_label_write !== false ||
      capabilityProfile.output_contract?.feature_label_owner !== 'feature-label-semantic-derivation') throw new Error('OKF_FEATURE_LABEL_OWNER_CONTRACT_INVALID');
  if (featureLabelPolicy.authority?.canonical_authority !== false || featureLabelPolicy.feature_label_and_task_proposals?.task_link_policy?.prohibit_nearest_title_or_semantic_guess !== true) {
    throw new Error('OKF_FEATURE_LABEL_TASK_LINK_POLICY_INVALID');
  }
  if (new Set(keywordCorpus.entries.map((entry) => entry.id)).size !== keywordCorpus.entries.length ||
      new Set(taxonomy.groups.map((group) => group.group_id)).size !== taxonomy.groups.length) throw new Error('OKF_TOPIC_OR_TAXONOMY_ID_DUPLICATE');
  const workboardSha256 = hash(workboardBytes);
  if (expectedPlanSha256 && expectedPlanSha256 !== hash(planBytes)) throw new Error('EXPECTED_PLAN_SHA256_MISMATCH');
  if (expectedWorkboardSha256 && expectedWorkboardSha256 !== workboardSha256) throw new Error('EXPECTED_WORKBOARD_SHA256_MISMATCH');
  if (tasks.workboardSnapshotSha256 !== workboardSha256) throw new Error('TASK_BUNDLE_WORKBOARD_SNAPSHOT_STALE');

  const reviewQueue = [];
  const eligible = [];
  const taskPackets = Array.isArray(tasks.packets) ? tasks.packets : [];
  const batchPackets = taskPackets.slice(offset, offset + limit);
  for (const packet of batchPackets) {
    if (eligible.length >= limit) break;
    const binding = verifyTaskSource(packet, { workboard });
    if (binding.status === 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW') {
      try {
        const readback = await readTaskSource(binding);
        reviewQueue.push({
          reason: 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW',
          taskId: null,
          workboardTaskKey: null,
          sourcePath: packet.sourcePath,
          lineNumber: packet.lineNumber,
          checkboxMarker: '!',
          sourceFileSha256: `sha256:${readback.fileSha256}`,
          lineSha256: `sha256:${readback.lineSha256}`,
          sourceReadback: 'CURRENT_TASK_BYTES_AND_MARKER_VERIFIED',
        });
      } catch (error) {
        reviewQueue.push({ reason: error instanceof Error ? error.message : 'TASK_SOURCE_READBACK_FAILED', taskId: null, sourcePath: packet.sourcePath, lineNumber: packet.lineNumber });
      }
      continue;
    }
    if (binding.status !== 'TASK_ROW_BOUND') {
      reviewQueue.push({ reason: binding.status, workboardTaskKey: packet.workboardTaskKey ?? null, sourcePath: packet.sourcePath, lineNumber: packet.lineNumber });
      continue;
    }
    try {
      binding.taskSourceReadback = await readTaskSource(binding);
      if (binding.packet.checkboxMarker === '!') {
        reviewQueue.push({
          reason: 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW',
          taskId: binding.packet.logicalTaskKey,
          workboardTaskKey: binding.packet.workboardTaskKey,
          stableKey: binding.packet.stableKey,
          taskRevision: binding.packet.taskRevision,
          sourcePath: binding.packet.sourcePath,
          lineNumber: binding.packet.lineNumber,
          checkboxMarker: '!',
          sourceFileSha256: `sha256:${binding.taskSourceReadback.fileSha256}`,
          lineSha256: `sha256:${binding.taskSourceReadback.lineSha256}`,
          sourceReadback: 'CURRENT_TASK_BYTES_AND_MARKER_VERIFIED',
        });
        continue;
      }
      eligible.push(binding);
    } catch (error) {
      reviewQueue.push({ reason: error instanceof Error ? error.message : 'TASK_SOURCE_READBACK_FAILED', workboardTaskKey: packet.workboardTaskKey, sourcePath: packet.sourcePath, lineNumber: packet.lineNumber });
    }
  }
  const queries = eligible.map(({ packet }) => packet.summary);
  const searches = eligible.length > 0
    ? await searchOkfChunkPlanBatchV1(plan, queries, { root: ROOT, topK: 100 })
    : [];
  const featureRevision = `sha256:${hash(Buffer.concat([searchOwnerBytes, keywordCorpusBytes, taxonomyBytes, capabilityProfileBytes, featureLabelPolicyBytes]))}`;
  const acePlaybookRevision = `sha256:${hash(acePlaybookBytes)}`;
  const producerRevision = `sha256:${hash(Buffer.concat([taskEvidenceOwnerBytes, recommendationOwnerBytes]))}`;
  const chunksBySourceRef = new Map();
  for (const chunk of plan.chunks ?? []) {
    const normRef = String(chunk.sourceRef ?? '').replace(/^workspace:/, '');
    if (!normRef) continue;
    const list = chunksBySourceRef.get(normRef) ?? [];
    list.push(chunk);
    chunksBySourceRef.set(normRef, list);
  }
  const proposals = await Promise.all(eligible.map(async (binding, index) => {
    const search = searches[index];
    const queryText = `${binding.packet.summary}\n${binding.packet.taskSourceTitle ?? ''}`;
    const adaptiveIntent = classifyAdaptiveIntentV1(queryText);
    const lexicalLaneAvailable = search.candidates.some((row) => Number.isFinite(row.lexicalScore) && row.lexicalScore > 0);
    const contextualWeights = computeAdaptiveLaneWeightsV1({
      intentClass: adaptiveIntent.intentClass,
      availableLanes: {
        lexical_bm25: lexicalLaneAvailable,
        eg2_semantic: false,
        ast_cst_lsp: false,
        okf_docs: false,
        graph_ppr: false,
        engram_history: false,
      },
    });
    const routingStatus = lexicalLaneAvailable ? 'READY' : 'ABSTAIN_NO_AVAILABLE_LANES';
    const laneWeights = lexicalLaneAvailable ? {
      lexical: contextualWeights.lexical_bm25,
      eg2: contextualWeights.eg2_semantic,
      ast: contextualWeights.ast_cst_lsp,
      okf: contextualWeights.okf_docs,
      ppr: contextualWeights.graph_ppr,
      engram: contextualWeights.engram_history,
    } : null;
    const intentState = {
      CODE_IMPLEMENTATION: 'IMPLEMENTATION_REQUEST',
      RESEARCH_API_DOCS: 'RESEARCH',
      CONTEXT_RECOVERY: 'CONTEXT_RECOVERY',
      GRAPH_NUMERICAL_ANALYSIS: 'STRUCTURAL_ANALYSIS',
      VERIFICATION_FIX_ERRORS: 'VERIFICATION',
    }[adaptiveIntent.intentClass];
    const okfTopicProposals = exactTopicMatchesV1(queryText, keywordCorpus.entries);
    const taxonomyMatches = exactTaxonomyMatchesV1(queryText, taxonomy.groups);
    const queryTerms = taskTerms(queryText);
    const topicIds = okfTopicProposals.map((row) => row.topicId);
    const codeRefs = [...new Set([
      ...(binding.packet.sourceLocatorRefs ?? []),
      ...okfTopicProposals.flatMap((topic) => topic.sourceRefs),
    ])].filter((sourceRef) => SOURCE_CODE_EXTENSIONS.has(path.extname(String(sourceRef).replace(/^workspace:/, '')).toLowerCase())).slice(0, 48);
    const codeFiles = codeRefs.length ? await Promise.all(codeRefs.map((sourceRef) => readCodeRecommendationV1(ROOT, sourceRef, queryTerms, topicIds))) : [];
    const moduleRows = codeFiles.filter(Boolean).flatMap((file) => file.hits.map((hit) => ({ ...hit, sourceRef: file.sourceRef, fileSha256: file.fileSha256 })));
    const uniqueModuleRows = [...moduleRows.reduce((byOwner, row) => {
      const key = `${row.sourceRef}\0${row.symbolRef?.name ?? 'module'}`;
      if (!byOwner.has(key)) byOwner.set(key, row);
      return byOwner;
    }, new Map()).values()];
    const documentAnalysisRanked = rankDocumentAnalysisRecommendationsV1(uniqueModuleRows, queryTerms, topK);
    const moduleRecommendations = documentAnalysisRanked.map((row, rank) => {
      const span = row.declarationByteSpan;
      const candidateChunks = span ? (chunksBySourceRef.get(row.sourceRef) ?? []) : [];
      const overlappingChunkIds = span
        ? candidateChunks
            .filter((chunk) => chunk.sourceRevision === row.fileSha256 && span[0] < chunk.endByte && chunk.startByte < span[1])
            .map((chunk) => chunk.chunkId)
        : [];
      return {
        rank: rank + 1,
        rankSharePercent: row.documentAnalysisScoreSharePercent,
        rankScore: row.documentAnalysisRankScore,
        scoreSemantics: row.scoreSemantics,
        ranker: 'DOCUMENT_ANALYSIS_SYMBOL_AWARE_PROPOSAL_PASS_V1',
        rankSignals: row.documentAnalysisSignals,
        symbol_id: row.symbolRef?.symbol_id ?? null,
        symbol_name: row.symbolRef?.symbol_name ?? null,
        node_kind: row.symbolRef?.node_kind ?? null,
        byte_start: row.symbolRef?.byte_start ?? null,
        byte_end: row.symbolRef?.byte_end ?? null,
        symbolHitQuality: row.resolutionProvenance === 'parser_ast' && row.symbolRef
          ? row.symbolRef.is_exported ? 'EXPORTED_AST_SYMBOL' : 'INTERNAL_AST_SYMBOL'
          : 'NON_SYMBOL_LEXICAL_HIT',
        ...row,
        overlappingChunkIds,
      };
    });
    const byContentDigest = new Map();
    for (const candidate of search.candidates) {
      const prior = byContentDigest.get(candidate.chunkChecksum);
      if (!prior) byContentDigest.set(candidate.chunkChecksum, { candidate, alternatives: [] });
      else prior.alternatives.push({ sourceRef: candidate.sourceRef, sourceRevision: candidate.sourceRevision, chunkId: candidate.chunkId, byteSpan: candidate.byteSpan });
    }
    const candidates = [...byContentDigest.values()].slice(0, topK);
    const scoreSum = candidates.reduce((sum, row) => sum + row.candidate.lexicalScore, 0);
    const selected = candidates.map(({ candidate }, ordinal) => ({ ordinal, ...candidate }));
    const evidenceRefs = selected.map((row) => `${row.sourceRef}#${row.chunkChecksum}`);
    const selectedNodeKeys = selected.map((row) => row.chunkId);
    let contextManifestV2 = null;
    if (selected.length > 0) {
      const ordinalMapChecksum = canonicalSha256V1({
        schema: 'atlas.okf-task-evidence-ordinal-map.v1',
        sourceManifestRevision: search.sourceManifestRevision,
        taskId: binding.packet.logicalTaskKey,
        taskRevision: binding.packet.taskRevision,
        rows: selected.map(({ ordinal, chunkId, sourceRef, sourceRevision, chunkChecksum, byteSpan }) => ({
          ordinal, chunkId, sourceRef, sourceRevision, chunkChecksum, byteSpan,
        })),
      });
      const snapshotId = canonicalSha256V1({
        schema: 'atlas.okf-task-evidence-snapshot.v1',
        sourceManifestRevision: search.sourceManifestRevision,
        taskId: binding.packet.logicalTaskKey,
        taskRevision: binding.packet.taskRevision,
        ordinalMapChecksum,
      });
      const sourceRevisionSet = canonicalSha256V1({
        schema: 'atlas.ace-context-source-revision-set.v1',
        revisions: [...new Set(selected.map((row) => row.sourceRevision))].sort(),
      });
      const selectedOrdinals = selected.map((row) => row.ordinal);
      const taskBinding = {
        schema: 'atlas.documentation-task-binding.v1',
        logicalTaskKey: binding.packet.logicalTaskKey,
        taskRevision: binding.packet.taskRevision,
        sourceRef: binding.packet.sourcePath,
        sourceFileSha256: `sha256:${binding.taskSourceReadback.fileSha256}`,
        workboardSnapshotSha256: `sha256:${workboardSha256}`,
      };
      contextManifestV2 = ContextManifestV2Schema.parse(buildContextManifestV2({
        schema: 'atlas.context-manifest.v1',
        requestId: `proposal:${binding.packet.logicalTaskKey}:${snapshotId.slice(0, 16)}`,
        snapshotId,
        graphRevision: null,
        query: binding.packet.summary,
        candidateBucket: chooseCandidateBucket(selected.length),
        candidateCount: selected.length,
        tokenBudget: 2048,
        selectedNodeKeys,
        evidenceRefs,
        producerRevision,
      }, {
        ordinalMapChecksum,
        selectedOrdinalSetChecksum: computeSelectedOrdinalSetChecksumV1({ snapshotId, ordinalMapChecksum, selectedOrdinals }),
        orderedSelectionChecksum: computeOrderedSelectionChecksumV1({ ordinals: selectedOrdinals, selectedNodeKeys, evidenceRefs }),
        evidenceRevisions: {
          sourceRevision: sourceRevisionSet,
          representationRevision: null,
          featureRevision,
          ontologyRevision: null,
          modelRevision: null,
          promptTemplateRevision: null,
        },
        retrievalPolicyRevision: featureRevision,
        acePlaybookRevision,
        taskBinding,
      }));
    }
    const advisoryEvidence = await Promise.all(selected.map(async (candidate) => {
      const excerpt = await readProposalExcerptV1(candidate, plan);
      return {
        sourceRef: candidate.sourceRef,
        sourceSha256: excerpt.sourceSha256,
        byteSpan: excerpt.byteSpan,
        contentExcerpt: excerpt.excerpt,
        tokenCount: null,
        tokenizationStatus: 'NOT_RUN',
        topicCandidates: topicIds,
        classifier12Candidates: [],
        productTaxonomy21Candidates: taxonomyMatches.map((row) => row.groupId ?? row.group_id).filter(Boolean),
        featureRegistry189Candidates: [],
        featureLabelProposal: null,
        canonicalAuthority: false,
      };
    }));
    const gapLedger = [];
    const addGap = (sourceRef, observedContentSha256, gapCode, availabilityMask) => gapLedger.push(GapLedgerEntryV1Schema.parse({
      schema: 'atlas.gap-ledger-entry.v1',
      gapCode,
      repoId: null,
      sourceRef,
      expectedContentSha256: null,
      observedContentSha256,
      taskRef: binding.packet.logicalTaskKey,
      canonicalFeatureId: null,
      availabilityMask,
      permittedAction: {
        SEMANTIC_LANE_NOT_QUERIED: 'REQUIRE_EG2_OWNER_READBACK',
        GRAPH_LANE_NOT_QUERIED: 'REQUIRE_GRAPH_OWNER_READBACK',
        FEATURE_MAPPING_NOT_REVIEWED: 'KEEP_ADVISORY',
        UNRESOLVED_CANONICAL_SYMBOL: 'KEEP_ADVISORY',
        MISSING_FEATURE_ID: 'KEEP_ADVISORY',
      }[gapCode],
      resolvedByReceiptId: null,
    }));
    for (const candidate of selected) {
      const sourceSha256 = asSha256(candidate.sourceRevision);
      addGap(candidate.sourceRef, sourceSha256, 'SEMANTIC_LANE_NOT_QUERIED', { eg2: 0 });
      addGap(candidate.sourceRef, sourceSha256, 'GRAPH_LANE_NOT_QUERIED', { graph: 0 });
      addGap(candidate.sourceRef, sourceSha256, 'FEATURE_MAPPING_NOT_REVIEWED', { canonical: 0 });
    }
    for (const module of moduleRecommendations) {
      if (!module.symbol_id) addGap(module.sourceRef, asSha256(module.fileSha256), 'UNRESOLVED_CANONICAL_SYMBOL', { canonical: 0 });
      addGap(module.sourceRef, asSha256(module.fileSha256), 'MISSING_FEATURE_ID', { canonical: 0 });
    }
    const multiDocumentAceProposal = MultiDocumentAceProposalV1Schema.parse({
      schema: 'atlas.multi-document-ace-proposal.v1',
      revisionFence: {
        workboardSha256: `sha256:${workboardSha256}`,
        okfPlanSha256: `sha256:${hash(planBytes)}`,
        pg18GenerationId: null,
        sourceManifestSha256: asSha256(search.sourceManifestRevision),
      },
      queryContext: {
        taskRef: binding.packet.logicalTaskKey,
        intentState,
        routingStatus,
        laneWeights,
        activeConstraints: ['proposal_only', 'no_canonical_feature_promotion', 'eg2_not_queried', 'graph_not_queried', 'tokenizer_not_run'],
      },
      canonicalEvidence: [],
      advisoryEvidence,
      episodicPriors: [],
      authority: 'PROPOSAL_ONLY',
      canonicalAuthority: false,
      contextManifestV2IdentityChecksum: contextManifestV2?.identityChecksum ?? null,
    });
    return {
      schema: 'atlas.openspec-task-okf-evidence-proposal.v1',
      taskRef: {
        taskId: binding.packet.logicalTaskKey,
        workboardTaskKey: binding.packet.workboardTaskKey,
        stableKey: binding.packet.stableKey,
        taskRevision: binding.packet.taskRevision,
        taskIdentityBasis: binding.packet.taskIdentityBasis,
        sourceCheckboxState: binding.packet.sourceCheckboxState,
        taskMarkerDisposition: binding.packet.taskMarkerDisposition,
      },
      taskSource: {
        sourceRef: binding.packet.sourcePath,
        lineNumber: binding.packet.lineNumber,
        checkboxMarker: binding.taskSourceReadback.checkboxMarker,
        sourceCheckboxState: binding.packet.sourceCheckboxState,
        utf8ByteStart: binding.packet.sourceSpan.utf8ByteStart,
        utf8ByteEnd: binding.packet.sourceSpan.utf8ByteEnd,
        fileSha256: `sha256:${binding.taskSourceReadback.fileSha256}`,
        lineSha256: `sha256:${binding.taskSourceReadback.lineSha256}`,
        readback: 'CURRENT_OPEN_CHECKLIST_LINE_BYTE_VERIFIED',
      },
      sourceManifestRevision: search.sourceManifestRevision,
      rankingOwner: 'LOCAL_OKF_BM25_DIAGNOSTIC_NOT_SEARCHRUNTIME',
      scoreAlgorithm: search.scoreAlgorithm,
      scoreSemantics: 'RELATIVE_BM25_SCORE_SHARE_NOT_RELEVANCE_PROBABILITY',
      candidateCount: candidates.length,
      evidenceCandidates: candidates.map(({ candidate, alternatives }, rank) => ({
        lexicalRank: rank + 1,
        rankPercent: scoreSum > 0 ? Number((candidate.lexicalScore / scoreSum * 100).toFixed(2)) : 0,
        sourceRef: candidate.sourceRef,
        sourceRevision: candidate.sourceRevision,
        chunkId: candidate.chunkId,
        chunkChecksum: candidate.chunkChecksum,
        byteSpan: candidate.byteSpan,
        matchedTerms: candidate.matchedTerms,
        exactContentAlternatesFromTop100: alternatives,
        citationReadbackRequired: true,
      })),
      okfTopicProposals: okfTopicProposals.map((topic) => ({
        ...topic,
        authority: 'REFERENCE_ONLY_ADVISORY',
        canonicalFeatureLabel: false,
        sourceRefStatus: 'OKF_DECLARED_REFERENCE_LOCATORS_NOT_BYTE_VERIFIED_BY_THIS_FIELD',
      })),
      taxonomyMatches: taxonomyMatches.length ? taxonomyMatches : [],
      taxonomyMatchStatus: taxonomyMatches.length ? 'EXACT_GROUP_ID_LITERAL_MATCH' : 'UNRESOLVED_NO_EXACT_GROUP_ID_LITERAL',
      featureLabelProposal: null,
      featureLabelAbstentionReason: 'NO_REVIEWED_FEATURE_LABEL_CROSSWALK; .okf TOPICS AND TAXONOMY GROUPS ARE NOT FEATURE LABELS',
      moduleRecommendations,
      moduleRecommendationStatus: moduleRecommendations.length ? 'CURRENT_LOCAL_SOURCE_BYTES_AND_EXACT_LINES_HASHED_NOT_ADMITTED' : 'NO_BYTE_VERIFIED_CODE_MODULE_MATCH',
      contextManifestV2,
      gapLedger,
      multiDocumentAceProposal,
      contextManifestStatus: contextManifestV2 ? 'BUILT_BY_EXISTING_OWNER_PROPOSAL_ONLY' : 'NOT_BUILT_NO_EVIDENCE_CANDIDATES',
      promptPlanStatus: 'NOT_BUILT_TOKENIZER_NOT_INVOKED',
      aceStatus: 'NOT_INJECTED_NO_ACE_PACKET_OR_REDIS_WRITE',
      acceptedLabel: null,
      authority: 'PROPOSAL_ONLY',
      canonicalAuthority: false,
      dispatchAuthorized: false,
      completionAllowed: false,
    };
  }));
  const report = {
    schema: 'atlas.openspec-task-okf-evidence-proposal-batch.v1',
    generatedAt: args.has('deterministic') ? '1970-01-01T00:00:00.000Z' : new Date().toISOString(),
    status: eligible.length > 0
      ? 'PROPOSAL_ONLY_CURRENT_TASK_AND_OKF_BYTE_BINDINGS_VERIFIED'
      : 'REVIEW_ONLY_NO_CURRENT_TASK_IDENTITIES_QUALIFIED',
    inputTasksSha256: `sha256:${hash(taskBytes)}`,
    currentWorkboardSha256: `sha256:${workboardSha256}`,
    inputPlanSha256: `sha256:${hash(planBytes)}`,
    batch: {
      offset,
      limit,
      inputPacketCount: taskPackets.length,
      selectedPacketCount: batchPackets.length,
      nextOffset: offset + batchPackets.length,
      hasMorePackets: offset + batchPackets.length < taskPackets.length,
    },
    okfInputs: {
      keywordCorpus: { path: KEYWORD_CORPUS_PATH, sha256: `sha256:${hash(keywordCorpusBytes)}`, authority: 'REFERENCE_ONLY' },
      domainTaxonomy: { path: TAXONOMY_PATH, sha256: `sha256:${hash(taxonomyBytes)}`, matchingPolicy: taxonomy.matching_policy, authority: 'REFERENCE_SNAPSHOT_ONLY' },
      capabilityProfile: { path: CAPABILITY_PROFILE_PATH, sha256: `sha256:${hash(capabilityProfileBytes)}` },
      featureLabelPolicy: { path: '.okf/pipelines/feature-label-agentic-error-fixing-v1.yaml', sha256: `sha256:${hash(featureLabelPolicyBytes)}` },
    },
    sourceManifestRevision: plan.sourceManifestRevision,
    producerRevision,
    workspaceRevision: tasks.workspaceRevision,
    workspaceAdmissionStatus: tasks.workspaceAdmissionStatus,
    workspaceAuthority: false,
    candidateTaskCount: proposals.length,
    sourceAnalysisCache: getSourceAnalysisCacheStatsV1(),
    reviewQueueCount: reviewQueue.length,
    reviewQueue: reviewQueue.slice(0, 1000),
    proposals,
    acePacketsCreated: 0,
    modelCalls: 0,
    dispatches: 0,
    datastoreWrites: 0,
    canonicalWrites: 0,
    canonicalAuthority: false,
  };
  await mkdir(path.dirname(outputPath), { recursive: true });
  try { await access(outputPath); throw new Error('OUTPUT_ALREADY_EXISTS'); }
  catch (error) { if (error?.code !== 'ENOENT') throw error; }
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ output: path.relative(ROOT, outputPath).replaceAll('\\', '/'), candidateTaskCount: proposals.length,
    batch: report.batch, reviewQueueCount: reviewQueue.length, meanEvidenceCandidates: proposals.length
      ? Number((proposals.reduce((sum, p) => sum + p.candidateCount, 0) / proposals.length).toFixed(2))
      : null,
    workspaceAdmissionStatus: report.workspaceAdmissionStatus, authority: report.authority, canonicalWrites: 0 }, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
