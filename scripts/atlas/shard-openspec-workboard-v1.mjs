#!/usr/bin/env node
/**
 * Splits docs/reports/openspec-workboard-v1.json into files <= MAX bytes (default 9,000,000) for
 * clustering/summarizing (KMeans/E-means). Read-only on the source board; derived, canonicalAuthority:false.
 * - tasks-NNN.ndjson : one taskInventory record per line; a change is never split across shards
 *   (a single change larger than MAX is split by line range and flagged).
 * - meta-NNN.json    : every other top-level section, packed by key (a section over MAX is chunked if it is an array).
 * - index.json       : shard list with bytes/sha256/changes/task counts + source board checksum (small).
 * Usage: node scripts/atlas/shard-openspec-workboard-v1.mjs [--board=<json>] [--out=<dir>] [--max=9000000]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const MAX = Number(arg('max', 9_000_000));
const boardPath = path.resolve(root, arg('board', 'docs/reports/openspec-workboard-v1.json'));
const outDir = path.resolve(root, arg('out', 'repo-analysis/openspec-taskboard/board-shards'));
const sha = (b) => `sha256:${crypto.createHash('sha256').update(b).digest('hex')}`;
const boardBytes = fs.readFileSync(boardPath);
const board = JSON.parse(boardBytes.toString('utf8'));
fs.mkdirSync(outDir, { recursive: true });

const shards = [];
const emit = (name, body, extra) => {
  const buf = Buffer.from(body, 'utf8');
  if (buf.length > MAX) throw new Error(`SHARD_OVER_MAX ${name} ${buf.length}`);
  fs.writeFileSync(path.join(outDir, name), buf);
  shards.push({ file: name, bytes: buf.length, sha256: sha(buf), ...extra });
};

// ---- tasks: group by change (stable order), first-fit pack whole changes
const groups = new Map();
for (const t of board.taskInventory) {
  if (!groups.has(t.change)) groups.set(t.change, []);
  groups.get(t.change).push(t);
}
const units = [];
for (const [change, tasks] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
  const lines = tasks.map((t) => JSON.stringify(t));
  const size = lines.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0);
  if (size <= MAX) { units.push({ change, lines, size, split: false }); continue; }
  let cur = [], curSize = 0, part = 1;
  for (const l of lines) {
    const n = Buffer.byteLength(l) + 1;
    if (curSize + n > MAX) { units.push({ change, lines: cur, size: curSize, split: true, part: part++ }); cur = []; curSize = 0; }
    cur.push(l); curSize += n;
  }
  if (cur.length) units.push({ change, lines: cur, size: curSize, split: true, part: part++ });
}
const bins = [];
for (const u of units) {
  let bin = bins.find((b) => b.size + u.size <= MAX);
  if (!bin) { bin = { size: 0, units: [] }; bins.push(bin); }
  bin.size += u.size; bin.units.push(u);
}
bins.forEach((b, i) => emit(`tasks-${String(i + 1).padStart(3, '0')}.ndjson`, b.units.flatMap((u) => u.lines).join('\n') + '\n', {
  kind: 'tasks', taskCount: b.units.reduce((n, u) => n + u.lines.length, 0),
  changes: [...new Set(b.units.map((u) => u.change))], splitChanges: b.units.filter((u) => u.split).map((u) => `${u.change}#part${u.part}`),
}));

// ---- meta: every other top-level key
const metaKeys = Object.keys(board).filter((k) => k !== 'taskInventory');
let metaBin = {}, metaSize = 2, metaN = 0;
const flushMeta = () => { if (Object.keys(metaBin).length) emit(`meta-${String(++metaN).padStart(3, '0')}.json`, JSON.stringify(metaBin), { kind: 'meta', keys: Object.keys(metaBin) }); metaBin = {}; metaSize = 2; };
for (const k of metaKeys) {
  const s = JSON.stringify(board[k]);
  const n = Buffer.byteLength(s) + k.length + 6;
  if (n > MAX) {
    if (!Array.isArray(board[k])) throw new Error(`META_SECTION_OVER_MAX_NOT_ARRAY ${k}`);
    flushMeta();
    let chunk = [], cs = 2, p = 1;
    for (const item of board[k]) {
      const b = Buffer.byteLength(JSON.stringify(item)) + 1;
      if (cs + b + k.length + 40 > MAX) { metaBin = { [k]: chunk, [`${k}__part`]: p++ }; flushMeta(); chunk = []; cs = 2; }
      chunk.push(item); cs += b;
    }
    if (chunk.length) { metaBin = { [k]: chunk, [`${k}__part`]: p++ }; flushMeta(); }
    continue;
  }
  if (metaSize + n > MAX) flushMeta();
  metaBin[k] = board[k]; metaSize += n;
}
flushMeta();

const taskTotal = shards.filter((s) => s.kind === 'tasks').reduce((n, s) => n + s.taskCount, 0);
if (taskTotal !== board.taskInventory.length) throw new Error(`TASK_COUNT_MISMATCH ${taskTotal} vs ${board.taskInventory.length}`);
const index = {
  schema: 'atlas.openspec-workboard-shards.v1', canonicalAuthority: false, maxBytes: MAX,
  source: { path: path.relative(root, boardPath).split(path.sep).join('/'), sha256: sha(boardBytes), bytes: boardBytes.length, generatedAt: board.generatedAt },
  taskCount: taskTotal, changeCount: groups.size, shardCount: shards.length,
  largestShardBytes: Math.max(...shards.map((s) => s.bytes)), shards,
};
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 1) + '\n');
console.log(JSON.stringify({ out: path.relative(root, outDir), shards: shards.length, taskShards: bins.length, tasks: taskTotal, changes: groups.size, largestShardBytes: index.largestShardBytes, splitChanges: shards.flatMap((s) => s.splitChanges ?? []) }, null, 1));
