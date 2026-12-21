#!/usr/bin/env node
/**
 * Builds bounded, reference-only ACE descriptor packets from docs/reports/openspec-workboard-v1.json
 * (one packet per OpenSpec change with open tasks, plus one board packet).
 * Local artifact only: no Postgres/Valkey/Qdrant writes, no model calls, canonicalAuthority:false.
 * These are NOT atlas.ace-packet.v3: the taskboard has no source_revision/representation identity.
 * Usage: node scripts/atlas/build-openspec-taskboard-ace-packets-v1.mjs [--top=8] [--out=<dir>] [--board=<workboard.json>]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const TOP = Number(arg('top', 8));
const outDir = path.resolve(root, arg('out', '.tmp/atlas/openspec-taskboard-ace-packets-v1'));
const boardPath = path.resolve(root, arg('board', 'docs/reports/openspec-workboard-v1.json'));
const boardBytes = fs.readFileSync(boardPath);
const board = JSON.parse(boardBytes.toString('utf8'));
const sha = (s) => `sha256:${crypto.createHash('sha256').update(s).digest('hex')}`;
const boardChecksum = sha(boardBytes);
const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s ?? '');
const RANK = { ACTIONABLE: 0, WAITING_ON_DEPENDENCY: 1, INVARIANT: 2 };

const byChange = new Map();
for (const t of board.taskInventory) {
  if (t.state !== 'OPEN') continue;
  if (!byChange.has(t.change)) byChange.set(t.change, []);
  byChange.get(t.change).push(t);
}

const seal = (body) => ({ ...body, packetChecksum: sha(JSON.stringify(body)) });
const common = {
  schema: 'atlas.openspec-taskboard-ace-descriptor.v1',
  canonicalAuthority: false,
  authority: 'DERIVED_FROM_WORKBOARD_REPORT',
  workboardChecksum: boardChecksum,
  workboardGeneratedAt: board.generatedAt,
  topTaskLimit: TOP,
};

const packets = [];
for (const c of board.changes) {
  const open = byChange.get(c.change) ?? [];
  if (!open.length) continue;
  const src = open[0].source;
  open.sort((a, b) => (RANK[a.executionState] ?? 9) - (RANK[b.executionState] ?? 9) || (b.priority ?? 0) - (a.priority ?? 0) || a.line - b.line);
  packets.push(seal({
    ...common,
    packetKey: `openspec:taskboard:${c.change}`,
    change: c.change,
    sourceRef: src,
    sourceFileSha256: board.sourceFileHashes?.[src] ?? null,
    counts: { total: c.total, completed: c.completed, open: c.open, actionable: c.actionable, waiting: c.waiting, reviewRequired: c.reviewRequired },
    executionState: c.executionState,
    progressFraction: c.progressFraction,
    lanes: [...new Set(open.map((t) => t.lane).filter(Boolean))],
    topOpenTasks: open.slice(0, TOP).map((t) => ({ taskKey: t.taskKey, line: t.line, executionState: t.executionState, lane: t.lane ?? null, priority: t.priority ?? null, dependsOn: (t.dependsOn ?? []).slice(0, 5), blockHash: t.blockHash, text: clip(t.text, 160) })),
    omittedOpenTasks: Math.max(0, open.length - TOP),
  }));
}

const boardPacket = seal({
  ...common,
  packetKey: 'openspec:taskboard:__board__',
  summary: board.summary,
  changesWithOpenTasks: packets.length,
  changePacketChecksums: packets.map((p) => ({ change: p.change, packetChecksum: p.packetChecksum })),
});

fs.mkdirSync(outDir, { recursive: true });
const all = [boardPacket, ...packets];
fs.writeFileSync(path.join(outDir, 'packets.json'), `${JSON.stringify(all, null, 1)}\n`);
fs.writeFileSync(path.join(outDir, 'packets.ndjson'), `${all.map((p) => JSON.stringify(p)).join('\n')}\n`);
const bytes = fs.statSync(path.join(outDir, 'packets.json')).size;
console.log(JSON.stringify({ out: path.relative(root, outDir), packets: all.length, changePackets: packets.length, bytes, workboardChecksum: boardChecksum, writes: { db: 0, cache: 0, qdrant: 0, neo4j: 0, modelCalls: 0 } }, null, 2));
