#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildPortfolioCensus, computeOpenSpecWorkspaceRevisionV1 } from './audit-openspec-evidence-fabric-v1.mjs';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCOPE_PREFIX = 'legal/openspec/changes/crime-scene-reconstruction/';

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sha256(value) {
  return `sha256:${crypto.createHash('sha256').update(value).digest('hex')}`;
}

export function buildLegalTaskEvidenceLineageV1({ census, root = ROOT, scopePrefix = SCOPE_PREFIX }) {
  if (census?.schema !== 'atlas.openspec-evidence-portfolio-census.v2') throw new Error('CENSUS_SCHEMA_UNSUPPORTED');
  if (!Array.isArray(census.tasks) || !Array.isArray(census.evidenceCards)) throw new Error('CENSUS_ROWS_MISSING');
  const { checksum, ...unsignedCensus } = census;
  // buildPortfolioCensus returns an in-memory observation without a checksum;
  // persisted/sealed census inputs are checked when they supply one.
  if (checksum && checksum !== sha256(canonicalJson(unsignedCensus))) throw new Error('CENSUS_CHECKSUM_MISMATCH');

  const workspaceRevision = census.source?.workspaceRevision ?? census.workspaceRevision;
  if (!/^sha256:[a-f0-9]{64}$/i.test(workspaceRevision ?? '')) throw new Error('WORKSPACE_REVISION_MISSING');
  if (computeOpenSpecWorkspaceRevisionV1(root) !== workspaceRevision) throw new Error('WORKSPACE_SNAPSHOT_STALE');

  const tasks = census.tasks.filter((task) => !task.archived
    && typeof task.tasksPath === 'string'
    && task.tasksPath.startsWith(scopePrefix)
    && task.tasksPath.endsWith('/tasks.md'));
  const cardsByRef = new Map();
  for (const card of census.evidenceCards) {
    const rows = cardsByRef.get(card.taskRef) ?? [];
    rows.push(card);
    cardsByRef.set(card.taskRef, rows);
  }

  const fileCache = new Map();
  const rows = tasks.map((task) => {
    const reasons = [];
    const expectedRef = `${task.tasksPath}#L${task.sourceLine}`;
    if (!Number.isInteger(task.sourceLine) || task.taskRef !== expectedRef) reasons.push('TASK_SOURCE_REF_MISMATCH');
    const absolutePath = path.resolve(root, task.tasksPath);
    const relativePath = path.relative(root, absolutePath);
    if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
      reasons.push('TASK_SOURCE_PATH_OUTSIDE_ROOT');
    }
    let sourceRevision = null;
    let sourceTaskHash = null;
    if (!reasons.includes('TASK_SOURCE_PATH_OUTSIDE_ROOT')) {
      let source = fileCache.get(task.tasksPath);
      if (!source) {
        if (!fs.existsSync(absolutePath)) reasons.push('TASK_SOURCE_FILE_MISSING');
        else {
          const bytes = fs.readFileSync(absolutePath);
          const lines = bytes.toString('utf8').split(/\r?\n/);
          source = { bytes, lines };
          fileCache.set(task.tasksPath, source);
          sourceRevision = sha256(bytes);
        }
      }
      if (source) {
        sourceRevision = sha256(source.bytes);
        if (Number.isInteger(task.sourceLine) && task.sourceLine > 0) {
          const sourceLine = source.lines[task.sourceLine - 1] ?? '';
          if (!sourceLine.trim()) reasons.push('TASK_SOURCE_LINE_MISSING');
          else if (!sourceLine.includes(String(task.taskText ?? '').trim())) reasons.push('TASK_SOURCE_TEXT_MISMATCH');
          sourceTaskHash = blockHash(taskBlock(source.lines, task.sourceLine - 1));
          if (sourceTaskHash !== task.taskHash) reasons.push('TASK_BLOCK_HASH_MISMATCH');
        }
      }
    }
    if (sourceRevision !== task.sourceFileRevision) reasons.push('TASK_FILE_REVISION_MISMATCH');
    const cards = cardsByRef.get(task.taskRef) ?? [];
    if (cards.length !== 1) reasons.push(cards.length === 0 ? 'EVIDENCE_CARD_MISSING' : 'EVIDENCE_CARD_DUPLICATE');
    const card = cards.length === 1 ? cards[0] : null;
    if (card) {
      if (card.sourceRef !== task.taskRef) reasons.push('CARD_SOURCE_REF_MISMATCH');
      if (card.sourceRevision !== sourceRevision) reasons.push('CARD_SOURCE_REVISION_MISMATCH');
      if (card.workspaceRevision !== workspaceRevision) reasons.push('CARD_WORKSPACE_REVISION_MISMATCH');
      if (card.taskId !== task.taskId) reasons.push('CARD_TASK_ID_MISMATCH');
    }
    return {
      scope: 'legal/openspec',
      taskId: task.taskId,
      taskRef: task.taskRef,
      canonicalTaskRef: task.canonicalTaskRef,
      taskHash: task.taskHash,
      sourceRevision,
      workspaceRevision,
      evidenceCardChecksum: card?.checksum ?? null,
      evidenceCardProofState: card?.proofState ?? null,
      evidenceIds: card?.evidenceIds ?? [],
      lineageStatus: reasons.length === 0 ? 'EXACT_SOURCE_CARD_LINEAGE' : 'BLOCKED',
      reasons: [...new Set(reasons)].sort(),
    };
  });

  const cardRowsInScope = census.evidenceCards.filter((card) => String(card.taskRef ?? '').startsWith(scopePrefix));
  const statusCounts = Object.fromEntries([...new Set(rows.map((row) => row.lineageStatus))].sort()
    .map((status) => [status, rows.filter((row) => row.lineageStatus === status).length]));
  const proofStateCounts = Object.fromEntries([...new Set(rows.map((row) => row.evidenceCardProofState ?? 'MISSING'))].sort()
    .map((state) => [state, rows.filter((row) => (row.evidenceCardProofState ?? 'MISSING') === state).length]));
  return {
    schema: 'atlas.legal-openspec-task-evidence-lineage.v1',
    authority: 'SOURCE_TO_EVIDENCE_CARD_LINEAGE_ONLY',
    scopePrefix,
    workspaceRevision,
    taskCount: rows.length,
    evidenceCardCount: cardRowsInScope.length,
    lineageStatusCounts: statusCounts,
    evidenceCardProofStateCounts: proofStateCounts,
    rows,
    canonicalAuthority: false,
    taskCompletionAuthority: false,
    databaseWritesPerformed: false,
  };
}

function gitHead() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`GIT_HEAD_UNAVAILABLE:${result.stderr.trim()}`);
  return result.stdout.trim();
}

function outputPath() {
  const arg = process.argv.slice(2).find((value) => value.startsWith('--output='));
  const defaultName = `.tmp/review/legal-openspec-task-evidence-lineage-${new Date().toISOString().replace(/[-:.TZ]/g, '')}-${process.pid}.json`;
  const requested = arg ? arg.slice('--output='.length) : defaultName;
  const absolute = path.resolve(ROOT, requested);
  const relative = path.relative(path.join(ROOT, '.tmp', 'review'), absolute);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('OUTPUT_MUST_BE_UNDER_TMP_REVIEW');
  }
  return absolute;
}

function main() {
  const head = gitHead();
  const census = buildPortfolioCensus(ROOT);
  if (census.source?.gitCommit !== head) throw new Error('CENSUS_HEAD_MISMATCH');
  const lineage = buildLegalTaskEvidenceLineageV1({ census, root: ROOT });
  const body = {
    ...lineage,
    workspaceHead: head,
    sourceFiles: [...new Set(lineage.rows.map((row) => row.taskRef.split('#L')[0]))].map((sourcePath) => ({
      sourcePath,
      sha256: lineage.rows.find((row) => row.taskRef.startsWith(`${sourcePath}#L`))?.sourceRevision ?? null,
    })),
    likely_cause: 'The general task-evidence join intentionally excludes legal/openspec; this scoped audit checks legal task source and evidence-card bindings without merging legal tasks into the root workboard.',
    evidence: ['current OpenSpec evidence census', 'current legal task files', 'exact taskRef, taskHash, sourceRevision, workspaceRevision and evidence-card checksum'],
    patch_targets: [],
    safe_next_command: 'Use the emitted row statuses to select a bounded owner/test review; do not load or promote evidence from this report.',
    smoke_command: 'node --test scripts/atlas/audit-legal-openspec-task-evidence-lineage-v1.test.mjs',
    report_path: path.relative(ROOT, outputPath()).replaceAll('\\', '/'),
  };
  const report = { ...body, checksum: sha256(canonicalJson(body)) };
  const out = outputPath();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  const readback = JSON.parse(fs.readFileSync(out, 'utf8'));
  const { checksum, ...readbackBody } = readback;
  if (checksum !== sha256(canonicalJson(readbackBody))) throw new Error('REPORT_CHECKSUM_READBACK_MISMATCH');
  if (gitHead() !== head) throw new Error('WORKSPACE_HEAD_CHANGED_DURING_AUDIT');
  process.stdout.write(`${JSON.stringify({
    status: 'LEGAL_TASK_EVIDENCE_LINEAGE_AUDITED',
    scopePrefix: report.scopePrefix,
    workspaceHead: report.workspaceHead,
    workspaceRevision: report.workspaceRevision,
    taskCount: report.taskCount,
    evidenceCardCount: report.evidenceCardCount,
    lineageStatusCounts: report.lineageStatusCounts,
    evidenceCardProofStateCounts: report.evidenceCardProofStateCounts,
    checksum: report.checksum,
    output: report.report_path,
    canonicalAuthority: false,
    taskCompletionAuthority: false,
    databaseWritesPerformed: false,
  }, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
