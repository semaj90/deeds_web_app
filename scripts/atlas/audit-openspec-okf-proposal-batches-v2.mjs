#!/usr/bin/env node
/** Independently audit a completed proposal-batch run against its workboard and byte sources. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WFU_ID } from './lib/wfu-metadata.mjs';
import { resolveWorkboardTaskBindingV1 } from './lib/openspec-task-proposal-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Map(process.argv.slice(2).filter((value) => value.startsWith('--')).map((value) => {
  const [key, ...rest] = value.slice(2).split('=');
  return [key, rest.join('=') || true];
}));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const digest = (bytes) => `sha256:${sha256(bytes)}`;
const runDir = path.resolve(ROOT, String(args.get('run-dir') ?? ''));
const scratchRoot = path.resolve(ROOT, '.tmp/atlas');
const sourceCache = new Map();
const failures = [];
const gapContractExpectations = {
  MISSING_CANONICAL_SOURCE: [{ chunk: 0, eg2: 0 }, 'QUEUE_SOURCE_INGESTION'],
  SOURCE_CONTENT_CHANGED: [{ chunk: 0, eg2: 0 }, 'INVALIDATE_AND_RECHUNK_DELTA'],
  MISSING_EG2_REPRESENTATION: [{ chunk: 1, eg2: 0 }, 'QUEUE_EG2_BACKFILL'],
  UNRESOLVED_CANONICAL_SYMBOL: [{ canonical: 0 }, 'KEEP_ADVISORY'],
  MISSING_FEATURE_ID: [{ canonical: 0 }, 'KEEP_ADVISORY'],
  SEMANTIC_LANE_NOT_QUERIED: [{ eg2: 0 }, 'REQUIRE_EG2_OWNER_READBACK'],
  GRAPH_LANE_NOT_QUERIED: [{ graph: 0 }, 'REQUIRE_GRAPH_OWNER_READBACK'],
  FEATURE_MAPPING_NOT_REVIEWED: [{ canonical: 0 }, 'KEEP_ADVISORY'],
  ADVISORY_PENDING_REVIEW: [{ promoted: 0 }, 'REQUIRE_REVIEW_RECEIPT'],
  TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW: [{ promoted: 0 }, 'REQUIRE_REVIEW_RECEIPT'],
};

function inside(parent, candidate) {
  const rel = path.relative(parent, candidate);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function rel(candidate) {
  return path.relative(ROOT, candidate).replaceAll('\\', '/');
}

function fail(code, detail) {
  failures.push({ code, ...(detail ?? {}) });
}

function hasPrivateReasoningKey(value) {
  if (Array.isArray(value)) return value.some(hasPrivateReasoningKey);
  if (!value || typeof value !== 'object') return false;
  for (const [key, child] of Object.entries(value)) {
    if (/^(chainOfThought|hiddenThoughts|reasoningTrace|kv_cache|tensor)$/i.test(key)) return true;
    if (hasPrivateReasoningKey(child)) return true;
  }
  return false;
}

async function readSource(relativePath) {
  const normalized = String(relativePath).replaceAll('\\', '/');
  const absolute = path.resolve(ROOT, normalized);
  if (!inside(ROOT, absolute)) throw new Error('SOURCE_PATH_OUTSIDE_REPOSITORY');
  if (!sourceCache.has(normalized)) {
    const bytes = await readFile(absolute);
    sourceCache.set(normalized, { bytes, sha256: digest(bytes) });
  }
  return sourceCache.get(normalized);
}

function resolveRunArtifact(relativePath, runDir) {
  const rootCandidate = path.resolve(ROOT, relativePath);
  if (inside(runDir, rootCandidate)) return rootCandidate;
  const runCandidate = path.resolve(runDir, relativePath);
  if (inside(runDir, runCandidate)) return runCandidate;
  throw new Error('BATCH_ARTIFACT_OUTSIDE_RUN_DIRECTORY');
}

async function main() {
  if (!inside(scratchRoot, runDir)) throw new Error('RUN_DIRECTORY_MUST_BE_ATLAS_SCRATCH');
  const manifestPath = path.join(runDir, 'batch-manifest.json');
  const manifestBytes = await readFile(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  let deterministicManifestParity = null;
  if (args.has('parity-run-dir')) {
    const parityRunDir = path.resolve(ROOT, String(args.get('parity-run-dir')));
    if (!inside(scratchRoot, parityRunDir) || !inside(scratchRoot, runDir) || parityRunDir === runDir) {
      throw new Error('PARITY_RUN_DIRECTORY_INVALID');
    }
    const parityBytes = await readFile(path.join(parityRunDir, 'batch-manifest.json'));
    const parityManifest = JSON.parse(parityBytes.toString('utf8'));
    const equal = manifest.schema === parityManifest.schema && manifestBytes.equals(parityBytes);
    deterministicManifestParity = {
      status: equal ? 'DETERMINISTIC_MANIFESTS_BYTE_IDENTICAL' : 'DETERMINISTIC_MANIFEST_MISMATCH',
      runManifestSha256: digest(manifestBytes),
      parityManifestSha256: digest(parityBytes),
      byteIdentical: equal,
    };
    if (!equal) fail('DETERMINISTIC_MANIFEST_MISMATCH', deterministicManifestParity);
  }
  if (manifest.schema !== 'atlas.openspec-okf-proposal-batch-run.v2' || manifest.status !== 'COMPLETE_FOR_BOUND_OPEN_TASK_TUPLES' || manifest.hasMoreTasks !== false) {
    throw new Error('BATCH_RUN_NOT_COMPLETE');
  }
  const workboardPath = path.resolve(ROOT, manifest.workboardPath);
  const planPath = path.resolve(ROOT, manifest.inputPlanPath);
  if (!inside(scratchRoot, workboardPath) || !inside(scratchRoot, planPath)) throw new Error('BATCH_INPUT_NOT_IN_ATLAS_SCRATCH');
  const [workboardBytes, planBytes] = await Promise.all([readFile(workboardPath), readFile(planPath)]);
  const workboard = JSON.parse(workboardBytes.toString('utf8'));
  const plan = JSON.parse(planBytes.toString('utf8'));
  let globalTaskBundle = null;
  let globalTaskBundleSha256 = null;
  if (manifest.globalTaskBundlePath) {
    const globalTaskPath = resolveRunArtifact(manifest.globalTaskBundlePath, runDir);
    if (!inside(runDir, globalTaskPath)) throw new Error('GLOBAL_TASK_BUNDLE_OUTSIDE_RUN_DIRECTORY');
    const globalTaskBytes = await readFile(globalTaskPath);
    globalTaskBundleSha256 = digest(globalTaskBytes);
    globalTaskBundle = JSON.parse(globalTaskBytes.toString('utf8'));
    if (globalTaskBundleSha256 !== manifest.globalTaskBundleSha256 ||
        globalTaskBundle.schema !== 'atlas.openspec-dag-kag-proposal-bundle.v1' ||
        globalTaskBundle.workboardSnapshotSha256 !== sha256(workboardBytes) ||
        globalTaskBundle.batch?.offset !== manifest.startOffset ||
        globalTaskBundle.batch?.selectedTaskCount !== globalTaskBundle.packetCount ||
        !Array.isArray(globalTaskBundle.packets)) {
      throw new Error('GLOBAL_TASK_BUNDLE_BINDING_INVALID');
    }
  }
  if (workboard.schema !== 'atlas.openspec.workboard.v1' || !Array.isArray(workboard.taskInventory) ||
      digest(workboardBytes) !== manifest.workboardSha256) throw new Error('WORKBOARD_BINDING_INVALID');
  if (plan.schema !== 'atlas.okf-chunk-plan.v1' || digest(planBytes) !== manifest.inputPlanSha256 || plan.canonicalAuthority !== false) {
    throw new Error('OKF_PLAN_BINDING_INVALID');
  }
  const openRows = workboard.taskInventory.filter((row) => row.state === 'OPEN');
  if (openRows.length !== manifest.workboardOpenRows) fail('WORKBOARD_OPEN_COUNT_MISMATCH', { actual: openRows.length, recorded: manifest.workboardOpenRows });
  const workboardRowsBySourceLine = new Map(openRows.map((row) => [`${row.source}#${row.line}`, row]));
  const packetRows = new Map();
  const taskFiles = new Map();
  const chunks = new Map((plan.chunks ?? []).map((row) => [row.chunkId, row]));
  const chunkSources = new Map((plan.sources ?? []).map((row) => [row.sourceRef, row]));
  const taskIdentities = new Set();
  const taskIdentityReviewRows = [];
  const aceContextReviewRows = [];
  const reviewReasons = new Map();
  const checkboxMarkers = new Map();
  const batchRecords = [];
  let proposalCount = 0;
  let gapLedgerEntryCount = 0;
  let aceProposalBundleCount = 0;
  let byteVerifiedAceExcerptCount = 0;
  let recommendationReviewCount = 0;
  let evidenceCandidateCount = 0;
  let moduleRecommendationCount = 0;
  let symbolRecommendationCount = 0;
  const matchKindCounts = new Map();
  const resolutionProvenanceCounts = new Map();
  const moduleLanguageCounts = new Map();
  let canonicalSymbolVersionCount = 0;
  let overlappingChunkJoinCount = 0;
  let contextManifestCount = 0;
  let topicMatchCount = 0;
  let taxonomyMatchCount = 0;
  let allFeatureLabelsAbstained = true;
  let canonicalWrites = 0;
  let modelCalls = 0;
  let dispatches = 0;
  let noPrivateThoughtData = true;
  const verifiedChunks = new Set();
  const verifiedModules = new Set();

  for (const batch of manifest.batches) {
    const taskPath = resolveRunArtifact(batch.taskBundlePath, runDir);
    const recommendationPath = resolveRunArtifact(batch.recommendationPath, runDir);
    if (!inside(runDir, taskPath) || !inside(runDir, recommendationPath)) throw new Error('BATCH_OUTPUT_PATH_OUTSIDE_RUN_DIRECTORY');
    const [taskBytes, recommendationBytes] = await Promise.all([readFile(taskPath), readFile(recommendationPath)]);
    if (digest(taskBytes) !== batch.taskBundleSha256 || digest(recommendationBytes) !== batch.recommendationSha256) {
      fail('BATCH_OUTPUT_DIGEST_MISMATCH', { index: batch.index, offset: batch.offset });
      continue;
    }
    const taskBundle = JSON.parse(taskBytes.toString('utf8'));
    const report = JSON.parse(recommendationBytes.toString('utf8'));
    if (taskBundle.workboardSnapshotSha256 !== sha256(workboardBytes) || taskBundle.batch?.offset !== batch.offset ||
        taskBundle.packetCount !== batch.selectedTaskCount || report.inputTasksSha256 !== digest(taskBytes) ||
        report.currentWorkboardSha256 !== digest(workboardBytes) || report.inputPlanSha256 !== digest(planBytes) ||
        report.canonicalAuthority !== false || report.canonicalWrites !== 0 || report.dispatches !== 0 || report.datastoreWrites !== 0) {
      fail('BATCH_LINEAGE_OR_AUTHORITY_INVALID', { index: batch.index, offset: batch.offset });
    }
    if (globalTaskBundle) {
      const packetOffset = batch.offset - manifest.startOffset;
      const expectedPackets = globalTaskBundle.packets.slice(packetOffset, packetOffset + batch.selectedTaskCount);
      const actualPackets = taskBundle.packets ?? [];
      if (taskBundle.parentCohortSha256 !== globalTaskBundleSha256 || packetOffset < 0 ||
          expectedPackets.length !== actualPackets.length ||
          expectedPackets.some((packet, index) => packet.packetSha256 !== actualPackets[index]?.packetSha256 ||
            packet.kmeansClusterId !== actualPackets[index]?.kmeansClusterId)) {
        fail('BATCH_NOT_A_SLICE_OF_GLOBAL_KMEANS_COHORT', { index: batch.index, offset: batch.offset });
      }
    }
    canonicalWrites += Number(report.canonicalWrites ?? 0);
    modelCalls += Number(report.modelCalls ?? 0);
    dispatches += Number(report.dispatches ?? 0);
    proposalCount += Number(report.candidateTaskCount ?? 0);
    recommendationReviewCount += Number(report.reviewQueueCount ?? 0);
    const taskBySourceLine = new Map();
    for (const packet of taskBundle.packets ?? []) {
      const key = `${packet.sourcePath}#${packet.lineNumber}`;
      if (taskBySourceLine.has(key)) fail('DUPLICATE_TASK_SOURCE_LINE_PACKET', { key });
      taskBySourceLine.set(key, packet);
      packetRows.set(key, packet);
      const boardRow = workboardRowsBySourceLine.get(key);
      if (!boardRow) fail('TASK_PACKET_NOT_IN_CURRENT_WORKBOARD', { key, taskId: packet.logicalTaskKey ?? null });
      else if (packet.workboardTaskKey !== boardRow.taskKey || packet.stableKey !== boardRow.stableKey ||
          packet.logicalTaskKey !== boardRow.logicalTaskKey || packet.taskRevision !== boardRow.taskIdentity?.taskRevision ||
          packet.sourceCheckboxState !== boardRow.sourceCheckboxState) {
        fail('TASK_PACKET_WORKBOARD_IDENTITY_MISMATCH', { key, taskId: packet.logicalTaskKey ?? null });
      }
      if (packet.logicalTaskKey) {
        if (taskIdentities.has(packet.logicalTaskKey)) fail('DUPLICATE_CANONICAL_TASK_ID', { taskId: packet.logicalTaskKey });
        taskIdentities.add(packet.logicalTaskKey);
      }
      checkboxMarkers.set(packet.checkboxMarker, (checkboxMarkers.get(packet.checkboxMarker) ?? 0) + 1);
      try {
        const taskBytesActual = await readSource(packet.sourcePath);
        if (taskBytesActual.sha256 !== boardRow?.sourceFileRevision && taskBytesActual.sha256 !== workboard.sourceFileHashes?.[packet.sourcePath]) {
          fail('CURRENT_TASK_FILE_HASH_MISMATCH', { sourcePath: packet.sourcePath });
        }
        const span = packet.sourceSpan;
        const line = taskBytesActual.bytes.subarray(span.utf8ByteStart, span.utf8ByteEnd);
        const lineText = line.toString('utf8');
        const markerMatch = /^\s*[-*]\s+\[([ xX~!])\]\s+/.exec(lineText);
        const marker = markerMatch?.[1]?.toLowerCase();
        const taskTitle = markerMatch ? lineText.slice(markerMatch[0].length).replace(/\r?\n$/, '').trim() : '';
        const explicitIdMatch = WFU_ID.exec(taskTitle);
        if (digest(taskBytesActual.bytes) !== `sha256:${String(span.fileSha256).replace(/^sha256:/, '')}` ||
            digest(line) !== `sha256:${String(span.lineSha256).replace(/^sha256:/, '')}` || marker !== packet.checkboxMarker) {
          fail('TASK_SOURCE_SPAN_READBACK_MISMATCH', { key, sourcePath: packet.sourcePath });
        }
        if (!packet.logicalTaskKey || packet.canonicalTaskIdentityAvailable !== true) {
          taskIdentityReviewRows.push({
            workboardTaskKey: packet.workboardTaskKey ?? null,
            stableKey: packet.stableKey ?? null,
            logicalTaskKey: packet.logicalTaskKey ?? null,
            taskRevision: packet.taskRevision ?? null,
            changeId: packet.changeId ?? null,
            identityBasis: packet.taskIdentityBasis ?? boardRow?.taskIdentity?.basis ?? null,
            canonicalTaskIdentityAvailable: packet.canonicalTaskIdentityAvailable === true,
            sourceRef: packet.sourcePath,
            lineNumber: packet.lineNumber,
            fileSha256: taskBytesActual.sha256,
            lineSha256: digest(line),
            sourceText: lineText.trim(),
            explicitTaskIdHint: explicitIdMatch?.[1] ?? null,
            hintIsCanonical: false,
            decision: 'HUMAN_REVIEW_REQUIRED_NO_ID_PROMOTED',
          });
        }
      } catch (error) {
        fail('TASK_SOURCE_READ_FAILED', { key, reason: error instanceof Error ? error.message : 'UNKNOWN' });
      }
    }
    for (const proposal of report.proposals ?? []) {
      const key = `${proposal.taskSource?.sourceRef}#${proposal.taskSource?.lineNumber}`;
      const packet = taskBySourceLine.get(key);
      const boardRow = workboardRowsBySourceLine.get(key);
      if (!packet || !boardRow || proposal.taskRef?.taskId !== boardRow.logicalTaskKey ||
          proposal.taskRef?.taskRevision !== boardRow.taskIdentity?.taskRevision ||
          proposal.taskSource?.fileSha256 !== workboard.sourceFileHashes?.[proposal.taskSource?.sourceRef] ||
          proposal.taskSource?.readback !== 'CURRENT_OPEN_CHECKLIST_LINE_BYTE_VERIFIED') {
        fail('RECOMMENDATION_TASK_BINDING_INVALID', { key, taskId: proposal.taskRef?.taskId ?? null });
      }
      if (proposal.featureLabelProposal !== null) allFeatureLabelsAbstained = false;
      if (proposal.authority !== 'PROPOSAL_ONLY' || proposal.canonicalAuthority !== false || proposal.dispatchAuthorized !== false || proposal.completionAllowed !== false) {
        fail('RECOMMENDATION_AUTHORITY_BOUNDARY_INVALID', { key });
      }
      const aceProposal = proposal.multiDocumentAceProposal;
      if (!aceProposal || aceProposal.schema !== 'atlas.multi-document-ace-proposal.v1' || aceProposal.authority !== 'PROPOSAL_ONLY' ||
          aceProposal.canonicalAuthority !== false || (aceProposal.canonicalEvidence ?? []).length !== 0 ||
          aceProposal.contextManifestV2IdentityChecksum !== (proposal.contextManifestV2?.identityChecksum ?? null) ||
          aceProposal.revisionFence?.workboardSha256 !== digest(workboardBytes) || aceProposal.revisionFence?.okfPlanSha256 !== digest(planBytes) ||
          aceProposal.revisionFence?.sourceManifestSha256 !== plan.sourceManifestRevision || aceProposal.queryContext?.taskRef !== proposal.taskRef?.taskId) {
        fail('MULTI_DOCUMENT_ACE_PROPOSAL_FENCE_OR_AUTHORITY_INVALID', { key });
      } else {
        aceProposalBundleCount += 1;
        const weights = aceProposal.queryContext?.laneWeights;
        const weightSum = weights ? Object.values(weights).reduce((sum, value) => sum + Number(value), 0) : 0;
        const routingInvalid = aceProposal.queryContext?.routingStatus === 'READY'
          ? !weights || !Number.isFinite(weightSum) || Math.abs(weightSum - 1) > 1e-6 || weights.eg2 !== 0 || weights.ppr !== 0
          : aceProposal.queryContext?.routingStatus !== 'ABSTAIN_NO_AVAILABLE_LANES' || weights !== null;
        if (routingInvalid) {
          fail('MULTI_DOCUMENT_ACE_LANE_WEIGHTS_INVALID', { key, weightSum });
        }
        for (const evidence of aceProposal.advisoryEvidence ?? []) {
          if (evidence.canonicalAuthority !== false || evidence.featureLabelProposal !== null || evidence.tokenCount !== null || evidence.tokenizationStatus !== 'NOT_RUN') {
            fail('MULTI_DOCUMENT_ACE_ADVISORY_FIELDS_INVALID', { key, sourceRef: evidence.sourceRef });
            continue;
          }
          const planSource = (plan.sources ?? []).find((row) => row.sourceRef === evidence.sourceRef);
          if (!planSource || !evidence.byteSpan || !evidence.sourceSha256) {
            fail('MULTI_DOCUMENT_ACE_SOURCE_BINDING_MISSING', { key, sourceRef: evidence.sourceRef });
            continue;
          }
          try {
            const sourcePath = path.posix.join(String(plan.scanRoot).replaceAll('\\', '/'), String(planSource.relativePath).replaceAll('\\', '/'));
            const sourceRead = await readSource(sourcePath);
            const start = evidence.byteSpan.startByte;
            const end = evidence.byteSpan.endByte;
            const excerptBytes = sourceRead.bytes.subarray(start, end);
            if (sourceRead.sha256 !== evidence.sourceSha256 || start < 0 || end <= start || end > sourceRead.bytes.length ||
                excerptBytes.toString('utf8') !== evidence.contentExcerpt || Buffer.from(evidence.contentExcerpt, 'utf8').length !== excerptBytes.length) {
              fail('MULTI_DOCUMENT_ACE_EXCERPT_BYTE_READBACK_MISMATCH', { key, sourceRef: evidence.sourceRef });
            } else byteVerifiedAceExcerptCount += 1;
          } catch (error) {
            fail('MULTI_DOCUMENT_ACE_SOURCE_READ_FAILED', { key, sourceRef: evidence.sourceRef, reason: error instanceof Error ? error.message : 'UNKNOWN' });
          }
        }
      }
      for (const gap of proposal.gapLedger ?? []) {
        gapLedgerEntryCount += 1;
        const expected = gapContractExpectations[gap.gapCode];
        if (gap.schema !== 'atlas.gap-ledger-entry.v1' || !expected || gap.taskRef !== proposal.taskRef?.taskId ||
            gap.canonicalFeatureId !== null || gap.resolvedByReceiptId !== null || gap.permittedAction !== expected[1] ||
            Object.entries(expected[0]).some(([lane, value]) => gap.availabilityMask?.[lane] !== value)) {
          fail('GAP_LEDGER_ENTRY_CONTRACT_INVALID', { key, gapCode: gap.gapCode ?? null, sourceRef: gap.sourceRef ?? null });
        }
      }
      evidenceCandidateCount += proposal.evidenceCandidates?.length ?? 0;
      const moduleRecommendations = proposal.moduleRecommendations ?? [];
      moduleRecommendationCount += moduleRecommendations.length;
      symbolRecommendationCount += moduleRecommendations.filter((row) => Boolean(row.symbol_id ?? row.symbolRef?.symbol_id ?? row.symbolRef?.name)).length;
      if (moduleRecommendations.length > 4) {
        fail('DOCUMENT_ANALYSIS_RECOMMENDATION_COUNT_EXCEEDS_TOP_FOUR', { taskId: proposal.taskRef?.taskId ?? null, count: moduleRecommendations.length });
      }
      if (moduleRecommendations.length > 0) {
        let scoreShareTotal = 0;
        let previousRankScore = Number.POSITIVE_INFINITY;
        let previousSymbolTier = Number.POSITIVE_INFINITY;
        for (let index = 0; index < moduleRecommendations.length; index += 1) {
          const row = moduleRecommendations[index];
          const score = Number(row.rankScore);
          const share = Number(row.rankSharePercent);
          const signals = row.rankSignals;
          const parserSymbol = row.resolutionProvenance === 'parser_ast' && Boolean(row.symbolRef);
          const expectedTier = parserSymbol ? (row.symbolRef.is_exported ? 3 : 2) : 1;
          if (row.rank !== index + 1 || row.ranker !== 'DOCUMENT_ANALYSIS_SYMBOL_AWARE_PROPOSAL_PASS_V1' ||
              row.scoreSemantics !== 'RELATIVE_DOCUMENT_ANALYSIS_SCORE_SHARE_NOT_CALIBRATED_RELEVANCE_PROBABILITY' ||
              !Number.isFinite(score) || score <= 0 || score > previousRankScore ||
              !Number.isFinite(share) || share < 0 || share > 100 ||
              !signals || signals.symbolTier !== expectedTier ||
              !Number.isFinite(Number(signals.lexicalCoverage)) || Number(signals.lexicalCoverage) < 0 || Number(signals.lexicalCoverage) > 1 ||
              !Number.isSafeInteger(signals.matchedTermCount) || signals.matchedTermCount < 0 ||
              !Number.isSafeInteger(signals.queryTermCount) || signals.queryTermCount < 0 ||
              signals.symbolTier > previousSymbolTier) {
            fail('DOCUMENT_ANALYSIS_RANK_CONTRACT_INVALID', { taskId: proposal.taskRef?.taskId ?? null, rank: row.rank ?? null });
          }
          scoreShareTotal += share;
          previousRankScore = score;
          previousSymbolTier = signals?.symbolTier ?? previousSymbolTier;
        }
        if (Math.abs(scoreShareTotal - 100) > 0.03) {
          fail('DOCUMENT_ANALYSIS_RANK_SHARES_NOT_NORMALIZED', { taskId: proposal.taskRef?.taskId ?? null, total: scoreShareTotal });
        }
      }
      topicMatchCount += proposal.okfTopicProposals?.length ?? 0;
      taxonomyMatchCount += proposal.taxonomyMatches?.length ?? 0;
      if (proposal.contextManifestV2) contextManifestCount += 1;
      else aceContextReviewRows.push({
        taskId: proposal.taskRef?.taskId ?? null,
        taskRevision: proposal.taskRef?.taskRevision ?? null,
        sourceRef: proposal.taskSource?.sourceRef ?? null,
        lineNumber: proposal.taskSource?.lineNumber ?? null,
        evidenceCandidateCount: proposal.evidenceCandidates?.length ?? 0,
        moduleRecommendationCount: proposal.moduleRecommendations?.length ?? 0,
        status: proposal.contextManifestStatus ?? 'UNKNOWN',
        decision: 'NO_ACE_CONTEXT_ADMISSION',
      });
      allFeatureLabelsAbstained = allFeatureLabelsAbstained && proposal.featureLabelProposal === null;
      noPrivateThoughtData = noPrivateThoughtData && !hasPrivateReasoningKey(proposal);

      for (const evidence of proposal.evidenceCandidates ?? []) {
        const chunk = chunks.get(evidence.chunkId);
        const source = chunkSources.get(evidence.sourceRef);
        if (!chunk || !source || chunk.sourceRef !== evidence.sourceRef || chunk.sourceRevision !== evidence.sourceRevision ||
            chunk.chunkChecksum !== evidence.chunkChecksum || chunk.startByte !== evidence.byteSpan?.startByte || chunk.endByte !== evidence.byteSpan?.endByte) {
          fail('OKF_CANDIDATE_PLAN_JOIN_MISMATCH', { taskId: proposal.taskRef?.taskId ?? null, chunkId: evidence.chunkId });
          continue;
        }
        if (verifiedChunks.has(chunk.chunkId)) continue;
        try {
          const bytes = await readSource(path.posix.join(plan.scanRoot.replaceAll('\\', '/'), source.relativePath.replaceAll('\\', '/')));
          const fragment = bytes.bytes.subarray(chunk.startByte, chunk.endByte);
          if (bytes.sha256 !== chunk.sourceRevision || digest(fragment) !== chunk.chunkChecksum) {
            fail('OKF_CANDIDATE_CURRENT_BYTE_READBACK_MISMATCH', { chunkId: chunk.chunkId, sourceRef: chunk.sourceRef });
          }
          verifiedChunks.add(chunk.chunkId);
        } catch (error) {
          fail('OKF_CANDIDATE_SOURCE_READ_FAILED', { chunkId: chunk.chunkId, reason: error instanceof Error ? error.message : 'UNKNOWN' });
        }
      }
      for (const module of proposal.moduleRecommendations ?? []) {
        const mk = module.matchKind ?? 'unresolved';
        const prov = module.resolutionProvenance ?? 'unresolved';
        const ext = path.extname(module.sourceRef ?? '').toLowerCase() || '(none)';
        matchKindCounts.set(mk, (matchKindCounts.get(mk) ?? 0) + 1);
        resolutionProvenanceCounts.set(prov, (resolutionProvenanceCounts.get(prov) ?? 0) + 1);
        moduleLanguageCounts.set(ext, (moduleLanguageCounts.get(ext) ?? 0) + 1);
        if (module.canonicalSymbolVersionId) {
          if (prov !== 'parser_ast') {
            fail('HEURISTIC_SYMBOL_PROMOTED_TO_CANONICAL_VERSION_ID', { sourceRef: module.sourceRef, lineNumber: module.lineNumber, prov });
          }
          canonicalSymbolVersionCount += 1;
        }
        if ((module.overlappingChunkIds?.length ?? 0) > 0) overlappingChunkJoinCount += 1;
        const cacheKey = `${module.sourceRef}#${module.lineNumber}#${module.lineSha256}`;
        try {
          const source = await readSource(module.sourceRef);
          if (source.sha256 !== module.fileSha256) {
            fail('MODULE_SOURCE_FILE_HASH_MISMATCH', { sourceRef: module.sourceRef, lineNumber: module.lineNumber });
            continue;
          }
          const symbolId = module.symbol_id ?? module.symbolRef?.symbol_id ?? null;
          if (module.symbolRef) {
            const start = Number(module.symbolRef.byte_start);
            const end = Number(module.symbolRef.byte_end);
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > source.bytes.length ||
                module.declarationByteSpan?.[0] !== start || module.declarationByteSpan?.[1] !== end) {
              fail('MODULE_SYMBOL_SPAN_INVALID', { sourceRef: module.sourceRef, symbolName: module.symbolRef.symbol_name ?? null });
            } else {
              try {
                const spanText = new TextDecoder('utf-8', { fatal: true }).decode(source.bytes.subarray(start, end));
                const symbolLeaf = String(module.symbolRef.symbol_name ?? '').split('.').at(-1);
                if (!symbolLeaf || !spanText.includes(symbolLeaf)) {
                  fail('MODULE_SYMBOL_NAME_NOT_IN_VERIFIED_SPAN', { sourceRef: module.sourceRef, symbolName: module.symbolRef.symbol_name ?? null });
                }
              } catch { fail('MODULE_SYMBOL_SPAN_NOT_UTF8', { sourceRef: module.sourceRef, symbolName: module.symbolRef.symbol_name ?? null }); }
            }
          }
          if (symbolId !== null) {
            const start = Number(module.byte_start ?? module.symbolRef?.byte_start);
            const end = Number(module.byte_end ?? module.symbolRef?.byte_end);
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > source.bytes.length ||
                module.resolutionProvenance !== 'parser_ast' ||
                module.declarationByteSpan?.[0] !== start || module.declarationByteSpan?.[1] !== end ||
                module.symbol_name !== (module.symbolRef?.symbol_name ?? null)) {
              fail('MODULE_SYMBOL_IDENTITY_SPAN_INVALID', { sourceRef: module.sourceRef, symbolId });
            } else {
              try { new TextDecoder('utf-8', { fatal: true }).decode(source.bytes.subarray(start, end)); }
              catch { fail('MODULE_SYMBOL_SPAN_NOT_UTF8', { sourceRef: module.sourceRef, symbolId }); }
            }
          }
          if (verifiedModules.has(cacheKey)) continue;
          const lines = source.bytes.toString('utf8').split(/(?<=\n)/);
          const line = Buffer.from(lines[module.lineNumber - 1] ?? '', 'utf8');
          if (digest(line) !== module.lineSha256 || line.length !== module.byteSpan?.endByte - module.byteSpan?.startByte) {
            fail('MODULE_SOURCE_LINE_SPAN_MISMATCH', { sourceRef: module.sourceRef, lineNumber: module.lineNumber });
            continue;
          }
          verifiedModules.add(cacheKey);
        } catch (error) {
          fail('MODULE_SOURCE_READ_FAILED', { sourceRef: module.sourceRef, reason: error instanceof Error ? error.message : 'UNKNOWN' });
        }
      }
    }
    for (const row of report.reviewQueue ?? []) {
      reviewReasons.set(row.reason, (reviewReasons.get(row.reason) ?? 0) + 1);
      noPrivateThoughtData = noPrivateThoughtData && !hasPrivateReasoningKey(row);
    }
    batchRecords.push({ index: batch.index, offset: batch.offset, taskPackets: taskBundle.packetCount,
      proposals: report.candidateTaskCount, reviewRows: report.reviewQueueCount, taskBundleSha256: batch.taskBundleSha256,
      recommendationsSha256: batch.recommendationSha256 });
  }

  const taskFileLines = new Map();
  const declaredTaskIdGroups = new Map();
  for (const row of workboard.taskInventory) {
    try {
      const source = await readSource(row.source);
      if (source.sha256 !== workboard.sourceFileHashes?.[row.source]) {
        fail('WORKBOARD_TASK_SOURCE_FILE_HASH_MISMATCH', { sourceRef: row.source });
        continue;
      }
      if (!taskFileLines.has(row.source)) {
        const lineBytes = [];
        let start = 0;
        while (start < source.bytes.length) {
          const newline = source.bytes.indexOf(0x0a, start);
          const end = newline < 0 ? source.bytes.length : newline + 1;
          lineBytes.push(source.bytes.subarray(start, end));
          start = end;
        }
        taskFileLines.set(row.source, lineBytes);
      }
      const bytes = taskFileLines.get(row.source)[row.line - 1];
      if (!bytes) {
        fail('WORKBOARD_TASK_SOURCE_LINE_MISSING', { sourceRef: row.source, lineNumber: row.line });
        continue;
      }
      const text = bytes.toString('utf8');
      const markerMatch = /^\s*[-*]\s+\[([ xX~!])\]\s+/.exec(text);
      if (!markerMatch) {
        fail('WORKBOARD_TASK_SOURCE_LINE_NOT_CHECKLIST', { sourceRef: row.source, lineNumber: row.line });
        continue;
      }
      const title = text.slice(markerMatch[0].length).replace(/\r?\n$/, '').trim();
      const declaredId = WFU_ID.exec(title)?.[1];
      if (!declaredId) continue;
      const key = `${row.change}:${declaredId}`;
      const occurrences = declaredTaskIdGroups.get(key) ?? [];
      occurrences.push({
        declaredId,
        changeId: row.change,
        taskKey: row.taskKey,
        stableKey: row.stableKey,
        logicalTaskKey: row.logicalTaskKey,
        taskRevision: row.taskIdentity?.taskRevision ?? null,
        identityBasis: row.taskIdentity?.basis ?? null,
        state: row.state,
        sourceCheckboxState: row.sourceCheckboxState,
        sourceRef: row.source,
        lineNumber: row.line,
        sectionSlug: row.sectionSlug ?? null,
        fileSha256: source.sha256,
        lineSha256: digest(bytes),
        sourceText: text.trim(),
      });
      declaredTaskIdGroups.set(key, occurrences);
    } catch (error) {
      fail('WORKBOARD_TASK_SOURCE_READ_FAILED', {
        sourceRef: row.source,
        lineNumber: row.line,
        reason: error instanceof Error ? error.message : 'UNKNOWN',
      });
    }
  }
  const ambiguousDeclaredIdGroups = [];
  for (const review of taskIdentityReviewRows) {
    if (!review.explicitTaskIdHint) continue;
    const key = `${review.changeId}:${review.explicitTaskIdHint}`;
    const occurrences = declaredTaskIdGroups.get(key) ?? [];
    if (!occurrences.length) {
      fail('AMBIGUOUS_TASK_ID_HAS_NO_CURRENT_SOURCE_OCCURRENCES', { key });
      continue;
    }
    if (!ambiguousDeclaredIdGroups.some((group) => group.key === key)) {
      ambiguousDeclaredIdGroups.push({
        key,
        declaredId: review.explicitTaskIdHint,
        changeId: review.changeId,
        occurrenceCount: occurrences.length,
        sectionCount: new Set(occurrences.map((item) => item.sectionSlug).filter(Boolean)).size,
        occurrences,
        resolution: 'HUMAN_REVIEW_REQUIRED_EXISTING_IDENTITY_OWNER_MARKS_AMBIGUOUS',
      });
    }
  }

  const missingOpenRows = openRows.filter((row) => !packetRows.has(`${row.source}#${row.line}`));
  const taskIdentityReviewBasisCounts = Object.fromEntries(taskIdentityReviewRows.reduce((counts, row) => {
    const basis = row.identityBasis ?? 'UNKNOWN';
    counts.set(basis, (counts.get(basis) ?? 0) + 1);
    return counts;
  }, new Map()));
  const explicitTaskIdHintCounts = taskIdentityReviewRows.reduce((counts, row) => {
    if (row.explicitTaskIdHint) {
      const changeId = path.posix.basename(path.posix.dirname(row.sourceRef));
      const key = `${changeId}:${row.explicitTaskIdHint}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, new Map());
  const sourceBindingReviewQueue = manifest.workboardBindingReviewQueue ?? [];
  const sourceBindingReviewReasons = manifest.workboardBindingReviewReasons ?? {};
  if (manifest.boundTaskTupleCount !== packetRows.size) fail('MANIFEST_TASK_PACKET_TOTAL_MISMATCH', { recorded: manifest.boundTaskTupleCount, actual: packetRows.size });
  if (manifest.workboardBindingReviewCount !== sourceBindingReviewQueue.length) fail('SOURCE_BINDING_REVIEW_COUNT_MISMATCH');
  for (const review of sourceBindingReviewQueue) {
    if (!String(review.reason ?? '').startsWith('WORKBOARD_') &&
        review.reason !== 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW') continue;
    const sourceRef = String(review.sourcePath ?? review.filePath ?? '');
    const lineNumber = Number(review.lineNumber);
    try {
      const source = await readSource(sourceRef);
      const expectedFileSha256 = String(review.fileSha256 ?? '').replace(/^sha256:/, '').toLowerCase();
      const start = Number(review.utf8ByteStart);
      const end = Number(review.utf8ByteEnd);
      const lineBytes = Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start && end <= source.bytes.length
        ? source.bytes.subarray(start, end)
        : null;
      const lineSha256 = String(review.lineSha256 ?? '').replace(/^sha256:/, '').toLowerCase();
      if (!lineBytes || source.sha256.slice('sha256:'.length) !== expectedFileSha256 ||
          (lineSha256 && sha256(lineBytes) !== lineSha256)) {
        fail('SOURCE_BINDING_REVIEW_BYTE_BINDING_INVALID', { sourceRef, lineNumber });
        continue;
      }
      const text = lineBytes.toString('utf8');
      const marker = /^\s*[-*]\s+\[([ xX~!])\]\s+/.exec(text)?.[1]?.toLowerCase() ?? null;
      const expected = resolveWorkboardTaskBindingV1({
        workboard,
        sourcePath: sourceRef,
        lineNumber,
        fileSha256: expectedFileSha256,
        checkboxMarker: marker,
      });
      if (expected.status !== review.reason) {
        fail('SOURCE_BINDING_REVIEW_CLASSIFICATION_MISMATCH', {
          sourceRef,
          lineNumber,
          recorded: review.reason,
          recomputed: expected.status,
          checkboxMarker: marker,
        });
      }
    } catch {
      fail('SOURCE_BINDING_REVIEW_SOURCE_UNREADABLE', { sourceRef, lineNumber });
    }
  }
  if (missingOpenRows.length > 0) fail('CURRENT_WORKBOARD_OPEN_ROWS_UNCOVERED', { count: missingOpenRows.length, first: missingOpenRows.slice(0, 30).map((row) => ({ taskKey: row.taskKey, source: row.source, line: row.line })) });
  if (canonicalWrites !== 0 || modelCalls !== 0 || dispatches !== 0) fail('NONZERO_SIDE_EFFECT_OR_MODEL_CALL_COUNT', { canonicalWrites, modelCalls, dispatches });
  if (!allFeatureLabelsAbstained) fail('UNREVIEWED_FEATURE_LABEL_WAS_ASSIGNED');
  if (!noPrivateThoughtData) fail('PRIVATE_REASONING_FIELD_FOUND');

  const audit = {
    schema: 'atlas.openspec-okf-proposal-batch-audit.v2',
    generatedAt: new Date().toISOString(),
    status: failures.length ? 'AUDIT_FAILED' : 'PASS_READ_ONLY_PROPOSAL_BATCH_AUDIT',
    runManifestPath: rel(manifestPath),
    runManifestSha256: digest(manifestBytes),
    workboardPath: manifest.workboardPath,
    workboardSha256: digest(workboardBytes),
    workboardOpenRows: openRows.length,
    boundTaskTupleCount: packetRows.size,
    missingOpenWorkboardRows: missingOpenRows.length,
    sourceBindingReviewCount: sourceBindingReviewQueue.length,
    sourceBindingReviewReasons,
    proposalCount,
    recommendationReviewCount,
    taskIdentityUniqueCount: taskIdentities.size,
    taskIdentityReviewCount: taskIdentityReviewRows.length,
    taskIdentityReviewBasisCounts,
    explicitTaskIdHintCount: taskIdentityReviewRows.filter((row) => row.explicitTaskIdHint).length,
    uniqueExplicitTaskIdHintCountWithinChange: [...explicitTaskIdHintCounts.values()].filter((count) => count === 1).length,
    repeatedExplicitTaskIdHintCountWithinChange: [...explicitTaskIdHintCounts.values()].filter((count) => count > 1).length,
    taskIdentityReviewRows,
    globalKmeansCohortVerified: Boolean(globalTaskBundle),
    deterministicManifestParity,
    globalTaskBundleSha256,
    ambiguousDeclaredIdGroupCount: ambiguousDeclaredIdGroups.length,
    ambiguousDeclaredIdGroups,
    aceContextReviewCount: aceContextReviewRows.length,
    aceContextReviewRows,
    checkboxMarkers: Object.fromEntries(checkboxMarkers),
    evidenceCandidateCount,
    gapLedgerEntryCount,
    multiDocumentAceProposalBundleCount: aceProposalBundleCount,
    byteVerifiedAceExcerptCount,
    uniqueEvidenceChunksByteVerified: verifiedChunks.size,
    moduleRecommendationCount,
    moduleSymbolRecommendationCount: symbolRecommendationCount,
    moduleMatchKindCounts: Object.fromEntries(matchKindCounts),
    moduleResolutionProvenanceCounts: Object.fromEntries(resolutionProvenanceCounts),
    moduleLanguageCounts: Object.fromEntries(moduleLanguageCounts),
    canonicalSymbolVersionCount,
    overlappingChunkJoinCount,
    uniqueModuleCitationLinesByteVerified: verifiedModules.size,
    contextManifestV2Count: contextManifestCount,
    okfTopicMatchCount: topicMatchCount,
    exactTaxonomyMatchCount: taxonomyMatchCount,
    featureLabelsAbstained: allFeatureLabelsAbstained,
    privateThoughtDataAbsent: noPrivateThoughtData,
    canonicalWrites,
    modelCalls,
    dispatches,
    recommendationReviewReasons: Object.fromEntries(reviewReasons),
    batches: batchRecords,
    failures,
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    writesPerformed: false,
  };
  const requestedAuditPath = String(args.get('audit-path') ?? 'batch-audit.json');
  const auditPath = path.resolve(runDir, requestedAuditPath);
  if (!inside(runDir, auditPath)) throw new Error('AUDIT_PATH_MUST_BE_WITHIN_RUN_DIRECTORY');
  await mkdir(runDir, { recursive: true });
  await writeFile(auditPath, `${JSON.stringify(audit, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ status: audit.status, workboardOpenRows: audit.workboardOpenRows,
    boundTaskTupleCount: audit.boundTaskTupleCount, missingOpenWorkboardRows: audit.missingOpenWorkboardRows,
    proposalCount, recommendationReviewCount, sourceBindingReviewCount: sourceBindingReviewQueue.length,
    uniqueEvidenceChunksByteVerified: verifiedChunks.size, uniqueModuleCitationLinesByteVerified: verifiedModules.size,
    failures: failures.length, auditPath: rel(auditPath) }, null, 2));
  if (failures.length) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
