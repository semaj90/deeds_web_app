#!/usr/bin/env node
/** Independently read back a pre-admission OKF chunk plan against current source bytes. */
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SUPPORTED_EXTENSIONS } from './plan-okf-chunks-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const input = path.resolve(ROOT, process.argv.find((x) => x.startsWith('--input='))?.slice(8) || '.tmp/atlas/okf-root-chunk-plan-v1.json');
const hash = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;

export async function validateOkfChunkPlanV1(report, { root = ROOT } = {}) {
  const failures = [];
  const sourceReadbacks = new Map();
  if (report?.schema !== 'atlas.okf-chunk-plan.v1') failures.push('wrong_plan_schema');
  if (report?.canonicalAuthority !== false) failures.push('plan_must_not_be_canonical');
  if (report?.workspaceAuthority !== false || report?.admittedWorkspaceRevision !== null) failures.push('plan_must_not_claim_workspace_authority');
  if (report?.revisionKind !== 'SOURCE_MANIFEST_ONLY_NOT_ADMITTED_WORKSPACE') failures.push('source_manifest_revision_kind_missing');
  if (report?.writesPerformed !== false || report?.datastoreWritesPerformed !== false) failures.push('write_boundary_failed');
  if (!/^sha256:[0-9a-f]{64}$/i.test(String(report?.workspaceRevision ?? ''))) failures.push('invalid_workspace_revision');
  const sources = Array.isArray(report?.sources) ? report.sources : [];
  const chunks = Array.isArray(report?.chunks) ? report.chunks : [];
  if (Number(report?.sourceCount) !== sources.length) failures.push('source_count_mismatch');
  if (Number(report?.chunkCount) !== chunks.length) failures.push('chunk_count_mismatch');
  const scanRoot = path.resolve(root, String(report?.scanRoot ?? ''));
  let realScanRoot;
  try { realScanRoot = await realpath(scanRoot); }
  catch { failures.push('scan_root_unavailable'); }
  const sourceMap = new Map();
  for (const source of sources) {
    if (!source?.sourceRef || sourceMap.has(source.sourceRef)) { failures.push('duplicate_or_missing_source_ref'); continue; }
    sourceMap.set(source.sourceRef, source);
    if (!/^sha256:[0-9a-f]{64}$/i.test(String(source.sourceRevision ?? ''))) { failures.push('invalid_source_revision'); continue; }
    const absolute = path.resolve(scanRoot, String(source.relativePath ?? ''));
    const relative = path.relative(scanRoot, absolute);
    if (!relative || relative === '.' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      failures.push('source_path_outside_scan_root');
      continue;
    }
    const normalizedRelative = path.relative(scanRoot, absolute).replaceAll('\\', '/');
    if (source.sourceRef !== `workspace:${normalizedRelative}`) failures.push('source_ref_path_mismatch');
    if (!SUPPORTED_EXTENSIONS.has(path.extname(absolute).toLowerCase())) failures.push('source_extension_not_in_planner_contract');
    try {
      const actualPath = await realpath(absolute);
      const actualRelative = path.relative(realScanRoot ?? scanRoot, actualPath);
      if (!actualRelative || actualRelative === '.' || actualRelative.startsWith(`..${path.sep}`) || path.isAbsolute(actualRelative)) {
        failures.push('source_realpath_outside_scan_root');
        continue;
      }
      const bytes = await readFile(actualPath);
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (bytes.length !== source.byteLength || hash(bytes) !== source.sourceRevision) failures.push('source_byte_readback_mismatch');
      sourceReadbacks.set(source.sourceRef, bytes);
    } catch {
      failures.push('source_readback_unavailable_or_invalid_utf8');
    }
  }
  const manifestMaterial = sources
    .map((source) => `${source.sourceRef}\0${source.sourceRevision}\0${source.byteLength}`)
    .join('\n');
  if (hash(manifestMaterial) !== report?.workspaceRevision || hash(manifestMaterial) !== report?.sourceManifestRevision) {
    failures.push('source_manifest_revision_mismatch');
  }
  const chunkIds = new Set();
  let chunkReadbackCount = 0;
  for (const row of chunks) {
    if (row?.schema !== 'atlas.okf-chunk-plan-row.v1') failures.push('wrong_row_schema');
    if (row?.canonicalAuthority !== false) failures.push('chunk_plan_must_not_be_canonical');
    if (!/^sha256:[0-9a-f]{64}$/i.test(String(row?.chunkId ?? '')) || chunkIds.has(row.chunkId)) failures.push('duplicate_or_invalid_chunk_id');
    chunkIds.add(row?.chunkId);
    if (!Number.isSafeInteger(row?.startByte) || !Number.isSafeInteger(row?.endByte) || row.endByte <= row.startByte) { failures.push('invalid_chunk_binding'); continue; }
    const source = sourceMap.get(row.sourceRef);
    const bytes = sourceReadbacks.get(row.sourceRef);
    if (!source || !bytes || row.sourceRevision !== source.sourceRevision) { failures.push('chunk_source_binding_mismatch'); continue; }
    if (row.endByte > bytes.length || row.byteLength !== row.endByte - row.startByte) { failures.push('chunk_span_out_of_bounds'); continue; }
    const chunkBytes = bytes.subarray(row.startByte, row.endByte);
    const expectedChunkId = hash(`${row.sourceRef}\0${row.sourceRevision}\0${row.startByte}\0${row.endByte}`);
    if (row.chunkId !== expectedChunkId) failures.push('chunk_id_binding_mismatch');
    if (hash(chunkBytes) !== row.chunkChecksum) failures.push('chunk_byte_readback_mismatch');
    else chunkReadbackCount += 1;
  }
  return {
    schema: 'atlas.okf-chunk-plan-validation.v1',
    status: failures.length ? 'REJECTED' : 'VALIDATED_PRE_ADMISSION',
    sourceCount: sources.length,
    sourceReadbackCount: sourceReadbacks.size,
    chunkCount: chunks.length,
    chunkReadbackCount,
    readbackValid: failures.length === 0,
    failures: [...new Set(failures)],
    canonicalPromotion: 'BLOCKED_UNTIL_CANONICAL_CHUNK_ADAPTER_AND_WORKSPACE_ADMISSION',
    writesPerformed: false,
  };
}

async function main() {
  const report = JSON.parse(await readFile(input, 'utf8'));
  const result = await validateOkfChunkPlanV1(report);
  console.log(JSON.stringify({ input: path.relative(ROOT, input).replaceAll('\\', '/'), ...result }, null, 2));
  if (result.status !== 'VALIDATED_PRE_ADMISSION') process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
