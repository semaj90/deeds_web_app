import fs from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const snapshotPath = process.argv[2];
if (!snapshotPath) throw new Error('SNAPSHOT_PATH_REQUIRED');
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
if (!/^sha256:[a-f0-9]{64}$/.test(snapshot.snapshotRevision) || !Array.isArray(snapshot.sources))
  throw new Error('INVALID_SNAPSHOT');
const sources = snapshot.sources.filter(s => s.repositoryId === 'repo:root');
const byRef = new Map(sources.map(s => [s.sourceRef, s]));
if (byRef.size !== sources.length) throw new Error('DUPLICATE_SOURCE_REF');
const revisions = [
  'sha256:e0a457ea9e994f9da90cd366d2caee8bdc4cd0558f42e27ef989ef4a839c15a8',
  'sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc',
  'sha256:d1681bbb69fa8e73f30046db070380e7084050fbcf69e7c7aced98a776467316'
];
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  application_name: 'atlas-scratch-workspace-binding-comparison', statement_timeout: 10000 });
try {
  await client.connect();
  await client.query('BEGIN READ ONLY');
  const rows = await client.query(
    `SELECT workspace_revision, canonical_source_ref, content_digest, source_revision
       FROM public.atlas_workspace_source_bindings
      WHERE repo_id = $1 AND workspace_revision = ANY($2::text[])`,
    ['deeds-web-app', revisions]);
  const groups = new Map();
  for (const row of rows.rows) {
    if (!groups.has(row.workspace_revision)) groups.set(row.workspace_revision,
      { rows: 0, matched: 0, changed: 0, absentLocally: 0, duplicateRefs: 0, seen: new Set() });
    const g = groups.get(row.workspace_revision);
    g.rows++;
    if (g.seen.has(row.canonical_source_ref)) { g.duplicateRefs++; continue; }
    g.seen.add(row.canonical_source_ref);
    const source = byRef.get(row.canonical_source_ref);
    if (!source) g.absentLocally++;
    else if (source.contentDigest === row.content_digest && source.sourceRevision === row.source_revision) g.matched++;
    else g.changed++;
  }
  console.log(JSON.stringify({ schema: 'atlas.scratch-workspace-binding-comparison.v1',
    snapshotRevision: snapshot.snapshotRevision, localRootSources: sources.length,
    revisions: [...groups].map(([revision, { seen, ...counts }]) =>
      ({ revision, ...counts, localWithoutBinding: sources.length - seen.size + counts.absentLocally })),
    admitted: false, writesPerformed: false }, null, 2));
} finally {
  await client.query('ROLLBACK').catch(() => {});
  await client.end().catch(() => {});
}
