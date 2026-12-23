#!/usr/bin/env node
/**
 * Attaches atlas_packets.feature_label to aligned task -> function candidates by source_ref.
 * Unresolved stays null. Reads the database and one JSONL file; writes one new JSONL file.
 *
 *   node scripts/atlas/label-task-function-candidates-v1.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const PREFIX = 'sveltekit-frontend/';
const bare = (revision) => String(revision ?? '').replace(/^sha256:/, '');

/** Exact ref first, then the one explicit frontend-relative form. Two different labels mean no label. */
export function labelCandidatesV1(rows, packets) {
  const byRef = new Map();
  for (const p of packets) (byRef.get(p.source_ref) ?? byRef.set(p.source_ref, []).get(p.source_ref)).push(p);
  return rows.map((row) => {
    const found = byRef.get(row.sourceRef)
      ?? (row.sourceRef.startsWith(PREFIX) ? byRef.get(row.sourceRef.slice(PREFIX.length)) : undefined) ?? [];
    const labels = [...new Set(found.map((p) => p.feature_label?.trim()).filter(Boolean))];
    const label = labels.length === 1 ? labels[0] : null;
    const revisions = found.map((p) => bare(p.source_revision)).filter(Boolean);
    return {
      ...row,
      featureLabel: label,
      featureLabelStatus: label ? 'RESOLVED' : labels.length ? 'CONFLICT' : found.length ? 'PACKET_HAS_NO_LABEL' : 'NO_PACKET',
      featureLabelRevision: !label ? null : !revisions.length || !row.currentSourceRevision ? 'UNKNOWN'
        : revisions.includes(bare(row.currentSourceRevision)) ? 'SAME' : 'DIFFERENT',
      featureLabelIsFileName: label === null ? null : label === path.posix.basename(row.sourceRef),
    };
  });
}

async function main() {
  const dir = path.join(REPO_ROOT, '.tmp/atlas');
  const rows = fs.readFileSync(path.join(dir, 'task-function-candidates-aligned-v1.jsonl'), 'utf8')
    .trim().split('\n').map((l) => JSON.parse(l));
  const refs = [...new Set(rows.flatMap((r) =>
    [r.sourceRef, r.sourceRef.startsWith(PREFIX) ? r.sourceRef.slice(PREFIX.length) : r.sourceRef]))];
  const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
    connectionTimeoutMillis: 5000, statement_timeout: 60000 });
  await client.connect();
  let packets;
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    packets = (await client.query(
      'SELECT source_ref, feature_label, source_revision FROM atlas_packets WHERE source_ref = ANY($1)', [refs])).rows;
    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }
  const out = labelCandidatesV1(rows, packets);
  const file = path.join(dir, 'task-function-candidates-labelled-v1.jsonl');
  fs.writeFileSync(file, out.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const count = (key) => out.reduce((a, r) => ({ ...a, [String(r[key])]: (a[String(r[key])] ?? 0) + 1 }), {});
  console.log(JSON.stringify({ rows: out.length, status: count('featureLabelStatus'), revision: count('featureLabelRevision'),
    isFileName: count('featureLabelIsFileName'), out: path.relative(REPO_ROOT, file) }, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
