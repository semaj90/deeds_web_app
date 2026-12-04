#!/usr/bin/env node
/** Join current workboard-bound OpenSpec tasks to byte-verified local .okf evidence candidates. */
import { createHash } from 'node:crypto';
import { readFile, realpath, mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { searchOkfChunkPlanBatchV1 } from './search-okf-chunk-plan-v1.mjs';
import {
  buildContextManifestV2,
  computeOrderedSelectionChecksumV1,
  computeSelectedOrdinalSetChecksumV1,
  ContextManifestV2Schema,
} from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { chooseCandidateBucket } from '../../sveltekit-frontend/src/lib/server/atlas/graph/graph-runtime-contracts.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Map(process.argv.slice(2).filter((value) => value.startsWith('--')).map((value) => {
  const [key, ...rest] = value.slice(2).split('=');
  return [key, rest.join('=') || true];
}));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const prefixed = (value) => String(value ?? '').replace(/^sha256:/i, '').toLowerCase();
const inputPath = path.resolve(ROOT, String(args.get('tasks') ?? ''));
const planPath = path.resolve(ROOT, String(args.get('plan') ?? ''));
const workboardPath = path.resolve(ROOT, String(args.get('workboard') ?? 'docs/reports/openspec-workboard-v1.json'));
const outputPath = path.resolve(ROOT, String(args.get('out') ?? ''));
const limit = Number(args.get('limit') ?? 32);
const topK = Number(args.get('top-k') ?? 4);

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
  if (matches.length !== 1) return { status: matches.length ? 'WORKBOARD_TASK_ROW_AMBIGUOUS' : 'WORKBOARD_TASK_ROW_MISSING', packet };
  const task = matches[0];
  if (task.state !== 'OPEN' || task.taskKey !== packet.workboardTaskKey || task.stableKey !== packet.stableKey ||
      task.logicalTaskKey !== packet.logicalTaskKey || task.taskIdentity?.taskRevision !== packet.taskRevision ||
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
  if (!/^\s*[-*]\s+\[ \]\s+/.test(lineBytes.toString('utf8'))) throw new Error('TASK_SOURCE_LINE_NOT_OPEN_CHECKLIST');
  return { fileSha256: hash(bytes), lineSha256: hash(lineBytes) };
}

async function main() {
  if (!inputPath.startsWith(path.join(ROOT, '.tmp', 'atlas') + path.sep) ||
      !planPath.startsWith(path.join(ROOT, '.tmp', 'atlas') + path.sep) || !Number.isSafeInteger(limit) || limit < 1 || limit > 128 ||
      !Number.isSafeInteger(topK) || topK < 1 || topK > 4) throw new Error('INPUT_OR_BATCH_BOUNDS_INVALID');
  if (args.has('workboard') && !workboardPath.startsWith(path.join(ROOT, '.tmp', 'atlas') + path.sep)) {
    throw new Error('WORKBOARD_OVERRIDE_MUST_BE_BELOW_ATLAS_SCRATCH');
  }
  requireScratch(outputPath);
  const [taskBytes, planBytes, workboardBytes] = await Promise.all([
    readFile(inputPath), readFile(planPath), readFile(workboardPath),
  ]);
  const [searchOwnerBytes, acePlaybookBytes, taskEvidenceOwnerBytes] = await Promise.all([
    readFile(path.join(ROOT, 'scripts/atlas/search-okf-chunk-plan-v1.mjs')),
    readFile(path.join(ROOT, '.okf/pipelines/agentic-documentation-context-v1.yaml')),
    readFile(fileURLToPath(import.meta.url)),
  ]);
  const tasks = JSON.parse(taskBytes.toString('utf8'));
  const plan = JSON.parse(planBytes.toString('utf8'));
  const workboard = JSON.parse(workboardBytes.toString('utf8'));
  if (tasks.schema !== 'atlas.openspec-dag-kag-proposal-bundle.v1' || tasks.canonicalAuthority !== false ||
      tasks.canonicalWritesPerformed !== false || tasks.sourceAuthorityVerified !== false) throw new Error('TASK_PROPOSAL_BUNDLE_SCHEMA_OR_AUTHORITY_INVALID');
  if (workboard.schema !== 'atlas.openspec.workboard.v1' || !Array.isArray(workboard.taskInventory) || !workboard.sourceFileHashes) {
    throw new Error('CURRENT_WORKBOARD_INVALID');
  }
  const workboardSha256 = hash(workboardBytes);
  if (tasks.workboardSnapshotSha256 !== workboardSha256) throw new Error('TASK_BUNDLE_WORKBOARD_SNAPSHOT_STALE');

  const reviewQueue = [];
  const eligible = [];
  for (const packet of tasks.packets ?? []) {
    if (eligible.length >= limit) break;
    const binding = verifyTaskSource(packet, { workboard });
    if (binding.status !== 'TASK_ROW_BOUND') {
      reviewQueue.push({ reason: binding.status, workboardTaskKey: packet.workboardTaskKey ?? null, sourcePath: packet.sourcePath, lineNumber: packet.lineNumber });
      continue;
    }
    try {
      binding.taskSourceReadback = await readTaskSource(binding);
      eligible.push(binding);
    } catch (error) {
      reviewQueue.push({ reason: error instanceof Error ? error.message : 'TASK_SOURCE_READBACK_FAILED', workboardTaskKey: packet.workboardTaskKey, sourcePath: packet.sourcePath, lineNumber: packet.lineNumber });
    }
  }
  if (eligible.length === 0) throw new Error('NO_CURRENT_CANONICAL_TASK_IDENTITIES_IN_BATCH');

  const queries = eligible.map(({ packet }) => packet.summary);
  const searches = await searchOkfChunkPlanBatchV1(plan, queries, { root: ROOT, topK: 100 });
  const featureRevision = `sha256:${hash(searchOwnerBytes)}`;
  const acePlaybookRevision = `sha256:${hash(acePlaybookBytes)}`;
  const producerRevision = `sha256:${hash(taskEvidenceOwnerBytes)}`;
  const proposals = eligible.map((binding, index) => {
    const search = searches[index];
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
    return {
      schema: 'atlas.openspec-task-okf-evidence-proposal.v1',
      taskRef: {
        taskId: binding.packet.logicalTaskKey,
        workboardTaskKey: binding.packet.workboardTaskKey,
        stableKey: binding.packet.stableKey,
        taskRevision: binding.packet.taskRevision,
        taskIdentityBasis: binding.packet.taskIdentityBasis,
      },
      taskSource: {
        sourceRef: binding.packet.sourcePath,
        lineNumber: binding.packet.lineNumber,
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
      contextManifestV2,
      contextManifestStatus: contextManifestV2 ? 'BUILT_BY_EXISTING_OWNER_PROPOSAL_ONLY' : 'NOT_BUILT_NO_EVIDENCE_CANDIDATES',
      promptPlanStatus: 'NOT_BUILT_TOKENIZER_NOT_INVOKED',
      aceStatus: 'NOT_INJECTED_NO_ACE_PACKET_OR_REDIS_WRITE',
      acceptedLabel: null,
      authority: 'PROPOSAL_ONLY',
      canonicalAuthority: false,
      dispatchAuthorized: false,
      completionAllowed: false,
    };
  });
  const report = {
    schema: 'atlas.openspec-task-okf-evidence-proposal-batch.v1',
    generatedAt: new Date().toISOString(),
    status: 'PROPOSAL_ONLY_CURRENT_TASK_AND_OKF_BYTE_BINDINGS_VERIFIED',
    inputTasksSha256: `sha256:${hash(taskBytes)}`,
    currentWorkboardSha256: `sha256:${workboardSha256}`,
    inputPlanSha256: `sha256:${hash(planBytes)}`,
    sourceManifestRevision: plan.sourceManifestRevision,
    producerRevision,
    workspaceRevision: tasks.workspaceRevision,
    workspaceAdmissionStatus: tasks.workspaceAdmissionStatus,
    workspaceAuthority: false,
    candidateTaskCount: proposals.length,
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
    reviewQueueCount: reviewQueue.length, meanEvidenceCandidates: Number((proposals.reduce((sum, p) => sum + p.candidateCount, 0) / proposals.length).toFixed(2)),
    workspaceAdmissionStatus: report.workspaceAdmissionStatus, authority: report.authority, canonicalWrites: 0 }, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
