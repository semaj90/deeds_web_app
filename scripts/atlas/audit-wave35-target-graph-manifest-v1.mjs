import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const input = readFileSync('.tmp/review/wave35-packet-rebind-review-v1.json');
const reviews = JSON.parse(input).reviews;
if (reviews.length !== 5 || reviews.some(r => r.executionAllowed !== false)) throw Error('SCOPE');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  if ((await db.query('SELECT current_database() AS name')).rows[0].name !== 'legal_ai_db') throw Error('DATABASE_SCOPE');
  const results = [];
  for (const r of reviews) {
    const snapshots = (await db.query(`
      SELECT snapshot_id::text, status, workspace_revision, graph_revision, topology_hash,
             source_manifest->>'workspaceRevision' AS manifest_workspace, finalized_at
      FROM public.atlas_graph_snapshots_v2
      WHERE source_manifest->>'workspaceRevision' = $1 OR workspace_revision = $1
      ORDER BY snapshot_id LIMIT 129`, [r.target.workspaceRevision])).rows;
    if (snapshots.length > 128) throw Error('SNAPSHOT_LIMIT');
    const nodes = (await db.query(`
      SELECT n.snapshot_id::text, n.node_key, n.source_ref, n.source_revision,
             n.properties->>'workspaceRevision' AS node_workspace,
             n.properties->>'sourceRevision' AS property_source,
             s.status, s.topology_hash, s.graph_revision,
             s.source_manifest->>'workspaceRevision' AS manifest_workspace
      FROM public.atlas_graph_nodes_v2 n
      JOIN public.atlas_graph_snapshots_v2 s ON s.snapshot_id = n.snapshot_id
      WHERE n.packet_key = $1 AND n.source_revision = $2
        AND (s.source_manifest->>'workspaceRevision' = $3 OR s.workspace_revision = $3)
      ORDER BY n.snapshot_id, n.node_key LIMIT 129`,
    [r.packetKey, r.sourceRevision, r.target.workspaceRevision])).rows;
    if (nodes.length > 128) throw Error('NODE_LIMIT');
    results.push({ packetKey: r.packetKey, sourceRef: r.sourceRef, sourceRevision: r.sourceRevision,
      targetWorkspace: r.target.workspaceRevision, snapshots, nodes,
      exactObservedNodes: nodes.filter(n => n.source_ref === r.sourceRef &&
        n.node_workspace === r.target.workspaceRevision && n.property_source === r.sourceRevision &&
        n.manifest_workspace === r.target.workspaceRevision && n.status === 'VALIDATED').length });
  }
  const body = { schema: 'atlas.wave35.target-graph-manifest.v1', inputSha256: sha(input), results,
    status: 'OBSERVATIONS_ONLY', graphAdmission: false, canonicalAuthority: false,
    productionAdmission: false, trainingEligible: false, writesPerformed: false };
  writeFileSync('.tmp/review/wave35-target-graph-manifest-v1.json',
    JSON.stringify({ ...body, sha256: sha(JSON.stringify(body)) }, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ packets: results.length, snapshots: results.map(r => r.snapshots.length),
    exactObservedNodes: results.map(r => r.exactObservedNodes), writes: 0 }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
