#!/usr/bin/env node
/** Deterministic, source-byte-bound OKF chunk planning; no datastore writes. */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Map(process.argv.slice(2).filter((x) => x.startsWith('--')).map((x) => { const [k, ...v] = x.slice(2).split('='); return [k, v.join('=') || true]; }));
const EXCLUDED_DIRS = new Set(['.git', 'node_modules', '.svelte-kit', 'dist', 'build', '__pycache__', '.pytest_cache']);
// Include every text format present in the root .okf corpus, including HTML and ontology files.
export const SUPPORTED_EXTENSIONS = new Set(['.md', '.mdx', '.html', '.htm', '.txt', '.xml', '.obo', '.owl', '.ttl', '.rdf', '.nt', '.jsonld', '.json', '.jsonl', '.yaml', '.yml', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.py', '.go', '.rs', '.sql']);
const hash = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const norm = (value) => value.replaceAll('\\', '/');

export async function walkTextSourcesV1(root, limit = 10000) {
  const rows = [];
  async function visit(dir, relative = '') {
    for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (rows.length >= limit) return;
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      const absolute = path.join(dir, entry.name);
      const rel = norm(path.join(relative, entry.name));
      // Dirent symlinks are neither followed nor admitted as source files.
      if (entry.isDirectory()) await visit(absolute, rel);
      else if (entry.isFile() && SUPPORTED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) rows.push({ absolute, relative: rel });
    }
  }
  await visit(root);
  return rows;
}

export function utf8ChunkBoundariesV1(bytes, maxBytes) {
  const spans = [];
  let start = 0;
  while (start < bytes.length) {
    let end = Math.min(bytes.length, start + maxBytes);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
    if (end <= start) end = Math.min(bytes.length, start + maxBytes);
    const newline = bytes.lastIndexOf(0x0a, end - 1);
    if (newline > start + Math.floor(maxBytes / 2)) end = newline + 1;
    spans.push([start, end]);
    start = end;
  }
  return spans;
}

async function processSourceFile(file, maxBytes) {
  const bytes = await fs.readFile(file.absolute);
  // Reject malformed text instead of silently replacing bytes and corrupting citations.
  new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const sourceRevision = hash(bytes);
  const sourceRef = `workspace:${norm(file.relative)}`;
  const source = { sourceRef, relativePath: norm(file.relative), sourceRevision, byteLength: bytes.length };
  const chunks = utf8ChunkBoundariesV1(bytes, maxBytes).map(([startByte, endByte]) => {
    const chunkBytes = bytes.subarray(startByte, endByte);
    return {
      schema: 'atlas.okf-chunk-plan-row.v1',
      chunkId: hash(`${sourceRef}\0${sourceRevision}\0${startByte}\0${endByte}`),
      sourceRef, sourceRevision, startByte, endByte,
      byteLength: endByte - startByte, chunkChecksum: hash(chunkBytes),
      canonicalAuthority: false,
      downstream: ['postgres_fts', 'semantic_768', 'ace_reference'],
    };
  });
  return { source, chunks };
}

async function parallelProcess(files, maxBytes, workerCount) {
  if (workerCount <= 1 || files.length <= 1) {
    const results = [];
    for (const file of files) results.push(await processSourceFile(file, maxBytes));
    return results;
  }
  return new Promise((resolve, reject) => {
    const results = new Array(files.length);
    const workers = new Set();
    let next = 0;
    let completed = 0;
    let failed = false;
    let finishing = false;
    const finish = () => {
      if (failed || finishing || completed !== files.length) return;
      finishing = true;
      Promise.all([...workers].map((worker) => worker.terminate())).then(() => resolve(results));
    };
    const stop = async (error) => {
      if (failed) return;
      failed = true;
      await Promise.all([...workers].map((worker) => worker.terminate()));
      reject(error);
    };
    const dispatch = (worker) => {
      if (next >= files.length) { finish(); return; }
      const index = next++;
      worker.postMessage({ index, file: files[index], maxBytes });
    };
    for (let i = 0; i < Math.min(workerCount, files.length); i += 1) {
      const worker = new Worker(new URL(import.meta.url), { workerData: { okfChunkPlannerWorker: true } });
      workers.add(worker);
      worker.on('message', (message) => {
        if (message.error) { void stop(new Error(message.error)); return; }
        results[message.index] = message.result;
        completed += 1;
        if (next < files.length) dispatch(worker);
        else finish();
      });
      worker.on('error', (error) => { void stop(error); });
      worker.on('exit', (code) => { if (!failed && !finishing && code !== 0) void stop(new Error(`CHUNK_WORKER_EXIT_${code}`)); });
      dispatch(worker);
    }
  });
}

export async function buildOkfChunkPlanV1({ scanRoot, root = ROOT, limit = 10000, maxBytes = 4096, workers = Math.min(8, os.cpus().length) }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100000) throw new Error('CHUNK_SOURCE_LIMIT_INVALID');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 256 || maxBytes > 65536) throw new Error('CHUNK_MAX_BYTES_INVALID');
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 16) throw new Error('CHUNK_WORKER_COUNT_INVALID');
  const resolvedRoot = path.resolve(root);
  const resolvedScanRoot = path.resolve(resolvedRoot, scanRoot);
  const files = await walkTextSourcesV1(resolvedScanRoot, limit);
  const processed = await parallelProcess(files, maxBytes, workers);
  const sources = processed.map((row) => row.source).sort((a, b) => a.sourceRef.localeCompare(b.sourceRef));
  const chunks = processed.flatMap((row) => row.chunks).sort((a, b) => a.sourceRef.localeCompare(b.sourceRef) || a.startByte - b.startByte);
  const manifestMaterial = sources.map((source) => `${source.sourceRef}\0${source.sourceRevision}\0${source.byteLength}`).join('\n');
  return {
    schema: 'atlas.okf-chunk-plan.v1', generatedAt: new Date().toISOString(),
    scanRoot: norm(path.relative(resolvedRoot, resolvedScanRoot)), limit, maxBytes, workerCount: workers,
    // Retain the compatibility field consumed by the existing plan owner, but
    // state explicitly that this digest is only the selected-source manifest.
    workspaceRevision: hash(manifestMaterial),
    sourceManifestRevision: hash(manifestMaterial),
    revisionKind: 'SOURCE_MANIFEST_ONLY_NOT_ADMITTED_WORKSPACE',
    admittedWorkspaceRevision: null,
    workspaceAuthority: false,
    sourceCount: sources.length, chunkCount: chunks.length,
    sourceOwner: 'scripts/atlas/plan-okf-chunks-v1.mjs', canonicalAuthority: false,
    writesPerformed: false, datastoreWritesPerformed: false, externalNetworkCallsPerformed: false,
    coordinateContract: 'startByte/endByte index exact UTF-8 source bytes; source and chunk SHA-256 values are independently rechecked before search',
    admissionNote: 'Pre-admission research artifact. No row is a canonical chunk until the existing source/workspace admission and canonical chunk adapter prove the mapping.',
    sources, chunks,
  };
}

async function main() {
  const scanRoot = path.resolve(ROOT, String(args.get('root') || '.okf'));
  const output = path.resolve(ROOT, String(args.get('output') || '.tmp/atlas/okf-root-chunk-plan-v1.json'));
  const report = await buildOkfChunkPlanV1({
    scanRoot, root: ROOT,
    maxBytes: Number(args.get('max-bytes') || 4096),
    limit: Number(args.get('limit') || 10000),
    workers: Number(args.get('workers') || Math.min(8, os.cpus().length)),
  });
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ report: norm(path.relative(ROOT, output)), sourceCount: report.sourceCount, chunkCount: report.chunkCount, workerCount: report.workerCount, workspaceRevision: report.workspaceRevision, writesPerformed: false }, null, 2));
}

if (!isMainThread && parentPort) {
  parentPort.on('message', async ({ index, file, maxBytes }) => {
    try { parentPort.postMessage({ index, result: await processSourceFile(file, maxBytes) }); }
    catch (error) { parentPort.postMessage({ index, error: String(error?.message ?? error) }); }
  });
} else if (isMainThread && process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
