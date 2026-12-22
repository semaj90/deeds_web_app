import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const bytes = readFileSync('.tmp/review/wave35-frozen-packet-membership-v1.json');
const cohort = JSON.parse(bytes);
const keys = [...new Set(cohort.results.flatMap(c => c.qualifiedPacketKeys ?? []))];
if (!keys.length || keys.length > 128) throw Error('PACKET_SCOPE_INVALID');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const edges = (await db.query(`SELECT h.hyperedge_id,h.contract_hyperedge_id,h.relation_type,
    h.packet_key,h.workspace_revision,h.source_revision,h.graph_revision,h.lifecycle,h.checksum,
    h.evidence_refs,m.member_id,m.member_type,m.member_role,m.ordinal
    FROM public.atlas_hyperedges h LEFT JOIN public.atlas_hyperedge_members m ON m.hyperedge_id=h.hyperedge_id
    WHERE h.packet_key=ANY($1::text[]) ORDER BY h.hyperedge_id,m.ordinal LIMIT 4097`, [keys])).rows;
  const workspaces = [...new Set(edges.map(r => r.workspace_revision).filter(Boolean))];
  const snapshots = (await db.query(`SELECT snapshot_id,status,topology_hash,
    source_manifest->>'workspaceRevision' AS workspace_revision
    FROM public.atlas_graph_snapshots_v2 WHERE source_manifest->>'workspaceRevision'=ANY($1::text[])
    ORDER BY snapshot_id LIMIT 129`, [workspaces])).rows;
  const truncated = edges.length > 4096;
  const body = { schema: 'atlas.wave35.hyperedge-cohort.v1', cohortSha256: sha(bytes), packetKeys: keys,
    rows: edges.slice(0, 4096), truncated, distinctEdges: new Set(edges.map(r => r.hyperedge_id)).size,
    graphRevisions: [...new Set(edges.map(r => r.graph_revision).filter(Boolean))],
    lifecycles: [...new Set(edges.map(r => r.lifecycle))], snapshots,
    status: 'OBSERVED_NOT_GRAPH_ADMITTED', blockers: ['TRUSTED_GRAPH_SNAPSHOT_AND_EDGE_ADMISSION_REQUIRED'],
    canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
  writeFileSync('.tmp/review/wave35-hyperedge-cohort-v1.json', JSON.stringify({ ...body, sha256: sha(JSON.stringify(body)) }, null, 2) + '\n');
  console.log(JSON.stringify({ packets: keys.length, rows: edges.length, distinctEdges: body.distinctEdges,
    graphRevisions: body.graphRevisions, lifecycles: body.lifecycles, snapshots: snapshots.length, truncated }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
