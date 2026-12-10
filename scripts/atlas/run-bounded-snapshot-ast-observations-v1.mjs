#!/usr/bin/env node

/**
 * Bounded, read-only AST observation pass over an admitted immutable snapshot.
 * It writes review artifacts under .tmp only; it is not a Graphify execution,
 * canonical symbol writer, or source/workspace admission operation.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import path, { isAbsolute, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Map(process.argv.slice(2).filter((arg) => arg.startsWith('--')).map((arg) => {
  const [key, ...rest] = arg.slice(2).split('=');
  return [key, rest.length ? rest.join('=') : 'true'];
}));
const arg = (name, fallback) => args.get(name) ?? fallback;
const execute = args.get('execute') === 'true';
const admissionPath = path.resolve(ROOT, arg('admission', 'docs/reports/workspace-revision-tournament-admission-v1.json'));
const planPath = path.resolve(ROOT, arg('plan', '.tmp/review/graphify-source-selection-admitted-20261209.json'));
const reportPath = path.resolve(ROOT, arg('report', `.tmp/review/snapshot-ast-observations-${Date.now()}.json`));
const jsonlPath = path.resolve(ROOT, arg('jsonl', reportPath.replace(/\.json$/, '.jsonl')));
const limit = Number(arg('limit', '33052'));
const concurrency = Number(arg('concurrency', '2'));
const sidecarUrl = (process.env.ATLAS_NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095').replace(/\/+$/, '');
const AUTH = 'AUTHORIZE_ADMITTED_SNAPSHOT_AST_OBSERVATION_RUN_V1';
const SHA256 = /^[a-f0-9]{64}$/;
const languageByExt = new Map(Object.entries({
  '.c': 'c', '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.h': 'cpp', '.hh': 'cpp', '.hpp': 'cpp',
  '.cs': 'csharp', '.css': 'css', '.go': 'go', '.html': 'html', '.java': 'java', '.js': 'javascript',
  '.jsx': 'javascript', '.json': 'json', '.kt': 'kotlin', '.md': 'markdown', '.mjs': 'javascript',
  '.mts': 'typescript', '.php': 'php', '.proto': 'proto', '.py': 'python', '.rs': 'rust', '.svelte': 'svelte',
  '.sh': 'bash', '.sql': 'sql', '.ts': 'typescript', '.tsx': 'tsx', '.yaml': 'yaml', '.yml': 'yaml',
}));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const normalize = (value) => String(value ?? '').replaceAll('\\', '/').replace(/^\/+/, '');
const identity = (row) => `${row.repositoryId}:${normalize(row.repositoryRelativePath ?? row.sourceRef)}`;
const under = (root, candidate) => {
  const rel = path.relative(root, candidate);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
const scratchRoot = path.resolve(ROOT, '.tmp');
const underScratch = (candidate) => {
  const rel = relative(scratchRoot, candidate);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !isAbsolute(rel);
};

function validateResponse(response, request, sourceBytes) {
  const sourceRef = response.source_ref ?? response.sourceRef ?? null;
  const sourceRevision = response.source_revision ?? response.sourceRevision ?? null;
  const workspaceRevision = response.workspace_revision ?? response.workspaceRevision ?? null;
  const filePath = normalize(response.file_path ?? response.filePath);
  if (response.schema !== 'atlas.ast.evidence.v1'
    || sourceRef !== request.sourceRef
    || sourceRevision !== request.sourceRevision
    || workspaceRevision !== request.workspaceRevision
    || filePath !== request.filePath) {
    throw new Error(`AST_RESPONSE_IDENTITY_MISMATCH:${JSON.stringify({
      schemaMatch: response.schema === 'atlas.ast.evidence.v1',
      sourceRefMatch: sourceRef === request.sourceRef,
      sourceRevisionMatch: sourceRevision === request.sourceRevision,
      workspaceRevisionMatch: workspaceRevision === request.workspaceRevision,
      filePathMatch: filePath === request.filePath,
      responseKeys: Object.keys(response).sort(),
    })}`);
  }
  if (response.scan_completeness !== 'COMPLETE' || response.error_tag != null
    || !Array.isArray(response.diagnostics) || response.diagnostics.length !== 0
    || !Array.isArray(response.chunks)) {
    throw new Error('AST_SCAN_NOT_COMPLETE');
  }
  for (const [index, chunk] of response.chunks.entries()) {
    const start = chunk.start_byte ?? chunk.byteStart;
    const end = chunk.end_byte ?? chunk.byteEnd;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > sourceBytes.length) {
      throw new Error(`AST_SPAN_OUT_OF_BOUNDS:${index}`);
    }
    new TextDecoder('utf-8', { fatal: true }).decode(sourceBytes.subarray(start, end));
  }
  return response.chunks.map((chunk) => ({
    nodeType: chunk.node_type ?? chunk.nodeType ?? null,
    kind: chunk.kind ?? null,
    name: chunk.name ?? null,
    startByte: chunk.start_byte ?? chunk.byteStart,
    endByte: chunk.end_byte ?? chunk.byteEnd,
    startLine: chunk.start_line ?? chunk.startLine ?? null,
    endLine: chunk.end_line ?? chunk.endLine ?? null,
  }));
}

async function main() {
  if (!underScratch(reportPath) || !underScratch(jsonlPath)) throw new Error('REPORT_PATHS_MUST_REMAIN_UNDER_REPOSITORY_TMP');
  if (!Number.isInteger(limit) || limit < 1 || limit > 33052) throw new Error('LIMIT_MUST_BE_1_TO_33052');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error('CONCURRENCY_MUST_BE_1_TO_4');
  if (execute && process.env.ATLAS_AUTHORIZE_SNAPSHOT_AST_OBSERVATION_RUN !== AUTH) {
    throw new Error(`ATLAS_AUTHORIZE_SNAPSHOT_AST_OBSERVATION_RUN=${AUTH} is required`);
  }

  const admission = JSON.parse(await readFile(admissionPath, 'utf8'));
  const plan = JSON.parse(await readFile(planPath, 'utf8'));
  if (admission.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED' || admission.authority !== true
    || !admission.workspaceRevision || !admission.snapshotRevision || !admission.sourceSelectionChecksum
    || plan.status !== 'SOURCE_SELECTION_PLAN_READY_NOT_ADMITTED'
    || plan.snapshotRevision !== admission.snapshotRevision
    || plan.sourceSelectionChecksum !== admission.sourceSelectionChecksum
    || plan.sourceCount !== admission.sourceCount || !Array.isArray(plan.bindings)
    || plan.bindings.length !== admission.sourceCount) {
    throw new Error('ADMITTED_SNAPSHOT_SELECTION_CONTRACT_MISMATCH');
  }
  if (limit > admission.sourceCount) throw new Error(`RUN_SCOPE_EXCEEDS_ADMISSION:admitted=${admission.sourceCount}:limit=${limit}`);
  const snapshotPath = path.resolve(ROOT, 'docs/reports/workspace-source-snapshots', `${admission.snapshotRevision.replace(/^sha256:/, '')}.json`);
  const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
  if (snapshot.snapshotRevision !== admission.snapshotRevision || !Array.isArray(snapshot.sources)
    || snapshot.sources.length !== admission.snapshotSourceCount) throw new Error('SNAPSHOT_MANIFEST_MISMATCH');
  const materializedRoot = path.resolve(ROOT, '.tmp/workspace-source-snapshots', admission.snapshotRevision.replace(/^sha256:/, ''));
  if (!existsSync(materializedRoot)) throw new Error('MATERIALIZED_SNAPSHOT_MISSING');

  const byIdentity = new Map(snapshot.sources.map((row) => [identity(row), row]));
  const selected = [];
  for (const binding of plan.bindings.slice(0, limit)) {
    const row = byIdentity.get(identity(binding));
    if (!row || normalize(row.sourceRef) !== normalize(binding.sourceRef)
      || row.sourceRevision !== binding.codeSourceRevision || row.contentDigest !== binding.contentHash
      || Number(row.byteLength) !== Number(binding.byteLength)) throw new Error(`SNAPSHOT_SELECTION_MISMATCH:${identity(binding)}`);
    const sourcePath = path.resolve(materializedRoot, normalize(row.sourceRef));
    if (!under(materializedRoot, sourcePath) || !existsSync(sourcePath)) throw new Error(`SNAPSHOT_SOURCE_MISSING:${row.sourceRef}`);
    const bytes = await readFile(sourcePath);
    if (digest(bytes) !== row.contentDigest || bytes.length !== Number(row.byteLength)) throw new Error(`SNAPSHOT_SOURCE_DIGEST_MISMATCH:${row.sourceRef}`);
    const language = languageByExt.get(path.extname(row.repositoryRelativePath ?? row.sourceRef).toLowerCase()) ?? null;
    selected.push({ row, sourcePath, language });
  }

  const supported = selected.filter((item) => item.language);
  const oversized = supported.filter((item) => Number(item.row.byteLength) > 1_000_000);
  const eligible = supported.filter((item) => Number(item.row.byteLength) > 0 && Number(item.row.byteLength) <= 1_000_000);
  const eligibleBySelectionIndex = new Map(eligible.map((item, index) => [selected.indexOf(item), { ...item, eligibleIndex: index }]));
  const base = {
    schema: 'atlas.snapshot-ast-observation-run.v1',
    mode: execute ? 'READ_ONLY_EXECUTION' : 'DRY_RUN',
    generatedAt: new Date().toISOString(),
    workspaceRevision: admission.workspaceRevision,
    snapshotRevision: admission.snapshotRevision,
    sourceSelectionChecksum: admission.sourceSelectionChecksum,
    selectedSourceCount: selected.length,
    admittedSourceCount: admission.sourceCount,
    supportedLanguageCount: supported.length,
    unsupportedLanguageCount: selected.length - supported.length,
    oversizedCount: oversized.length,
    eligibleCount: eligible.length,
    concurrency,
    sidecarUrl,
    graphifyExecutionAuthorized: admission.graphifyExecutionAuthorized === true,
    projectionWritesAuthorized: admission.projectionWritesAuthorized === true,
    canonicalAuthority: false,
    trainingEligible: false,
    writesPerformed: false,
    datastoreWritesPerformed: false,
    limitation: 'This runner records AST observations to .tmp only; it does not execute Graphify or persist canonical symbols/relations.',
  };

  if (!execute) {
    const report = { ...base, status: 'SNAPSHOT_AST_RUN_PREFLIGHT_READY', requestsSent: 0 };
    await mkdir(path.dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    console.log(JSON.stringify({ status: report.status, selectedSourceCount: selected.length, eligibleCount: eligible.length, unsupportedLanguageCount: base.unsupportedLanguageCount, oversizedCount: oversized.length, writesPerformed: false, reportPath }, null, 2));
    return;
  }

  const health = await fetch(`${sidecarUrl}/health`, { signal: AbortSignal.timeout(5000) });
  if (!health.ok || (await health.json()).status !== 'ok') throw new Error('AST_SIDECAR_NOT_READY');
  if (!eligible.length) throw new Error('NO_ELIGIBLE_AST_SOURCES');
  const canary = eligible[0];
  const canaryBytes = await readFile(canary.sourcePath);
  if (digest(canaryBytes) !== canary.row.contentDigest || canaryBytes.length !== Number(canary.row.byteLength)) throw new Error('CANARY_SOURCE_DIGEST_MISMATCH');
  const canaryRequest = { source: new TextDecoder('utf-8', { fatal: true }).decode(canaryBytes), language: canary.language,
    filePath: normalize(canary.row.repositoryRelativePath), sourceRef: normalize(canary.row.sourceRef),
    sourceRevision: canary.row.sourceRevision, workspaceRevision: admission.workspaceRevision };
  const canaryHttp = await fetch(`${sidecarUrl}/ast/chunk`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(canaryRequest), signal: AbortSignal.timeout(30_000) });
  if (!canaryHttp.ok) throw new Error(`AST_CANARY_HTTP_FAILED:${canaryHttp.status}`);
  const canaryResponse = await canaryHttp.json();
  const canaryChunks = validateResponse(canaryResponse, canaryRequest, canaryBytes);

  // Full execution is intentionally enabled only after a one-source identity and byte-span canary passes.
  await mkdir(path.dirname(jsonlPath), { recursive: true });
  const writer = createWriteStream(jsonlPath, { flags: 'wx', encoding: 'utf8' });
  const outputHash = createHash('sha256');
  const pending = new Map();
  let nextWrite = 0;
  let observedCount = 0;
  let blockedCount = 0;
  const writeRecord = async (index, record) => {
    const line = `${JSON.stringify({ schema: 'atlas.snapshot-ast-observation.v1', ...record })}\n`;
    pending.set(index, line);
    while (pending.has(nextWrite)) {
      const readyLine = pending.get(nextWrite);
      pending.delete(nextWrite++);
      outputHash.update(readyLine);
      if (!writer.write(readyLine)) await once(writer, 'drain');
    }
  };
  for (let index = 0; index < selected.length; index += 1) {
    if (eligibleBySelectionIndex.has(index)) continue;
    const item = selected[index];
    const reason = !item.language ? 'UNSUPPORTED_AST_LANGUAGE' : Number(item.row.byteLength) > 1_000_000 ? 'SOURCE_EXCEEDS_1MB_AST_LIMIT' : 'EMPTY_SOURCE';
    blockedCount += 1;
    await writeRecord(index, { sourceRef: normalize(item.row.sourceRef), sourceRevision: item.row.sourceRevision,
      workspaceRevision: admission.workspaceRevision, status: 'AST_OBSERVATION_SKIPPED', reason, chunks: [] });
  }
  let cursor = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const eligibleIndex = cursor++;
      if (eligibleIndex >= eligible.length) return;
      const item = eligible[eligibleIndex];
      const selectionIndex = selected.indexOf(item);
      if (item === canary) {
        observedCount += 1;
        await writeRecord(selectionIndex, { sourceRef: canaryRequest.sourceRef, sourceRevision: canaryRequest.sourceRevision,
          workspaceRevision: canaryRequest.workspaceRevision, status: 'AST_OBSERVED', chunks: canaryChunks });
        continue;
      }
      try {
        const bytes = await readFile(item.sourcePath);
        if (digest(bytes) !== item.row.contentDigest || bytes.length !== Number(item.row.byteLength)) throw new Error('SOURCE_DIGEST_MISMATCH');
        const request = { source: new TextDecoder('utf-8', { fatal: true }).decode(bytes), language: item.language,
          filePath: normalize(item.row.repositoryRelativePath), sourceRef: normalize(item.row.sourceRef),
          sourceRevision: item.row.sourceRevision, workspaceRevision: admission.workspaceRevision };
        const response = await fetch(`${sidecarUrl}/ast/chunk`, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request), signal: AbortSignal.timeout(30_000) });
        if (!response.ok) throw new Error(`AST_HTTP_${response.status}`);
        const chunks = validateResponse(await response.json(), request, bytes);
        observedCount += 1;
        await writeRecord(selectionIndex, { sourceRef: request.sourceRef, sourceRevision: request.sourceRevision, workspaceRevision: request.workspaceRevision, status: 'AST_OBSERVED', chunks });
      } catch (error) {
        blockedCount += 1;
        await writeRecord(selectionIndex, { sourceRef: normalize(item.row.sourceRef), sourceRevision: item.row.sourceRevision,
          workspaceRevision: admission.workspaceRevision, status: 'AST_OBSERVATION_BLOCKED', reason: String(error?.message ?? error), chunks: [] });
      }
    }
  });
  try {
    await Promise.all(workers);
    writer.end();
    await once(writer, 'close');
  } catch (error) {
    writer.destroy();
    throw error;
  }
  const report = { ...base, status: observedCount === selected.length ? 'AST_OBSERVATIONS_COMPLETE' : 'AST_OBSERVATIONS_PARTIAL',
    requestsSent: eligible.length, observedCount,
    blockedCount, jsonlPath, outputSha256: outputHash.digest('hex'), writesPerformed: true, datastoreWritesPerformed: false };
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ status: report.status, requestsSent: report.requestsSent, observedCount: report.observedCount, blockedCount: report.blockedCount, jsonlPath, reportPath, datastoreWritesPerformed: false }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'SNAPSHOT_AST_RUN_BLOCKED', reason: String(error?.message ?? error), writesPerformed: false }));
  process.exitCode = 1;
});
