import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const bytes = readFileSync('.tmp/review/wave35-hyperedge-cohort-v1.json');
const input = JSON.parse(bytes.toString('utf8'));
const keys = input.packetKeys;
if (!Array.isArray(keys) || !keys.length || keys.length > 128) throw Error('PACKET_SCOPE_INVALID');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const plan = (await db.query(`EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
    SELECT h.hyperedge_id,m.member_id,m.member_role,m.ordinal
    FROM public.atlas_hyperedges h LEFT JOIN public.atlas_hyperedge_members m ON m.hyperedge_id=h.hyperedge_id
    WHERE h.packet_key=ANY($1::text[]) ORDER BY h.hyperedge_id,m.ordinal LIMIT 4097`, [keys])).rows[0]['QUERY PLAN'][0];
  const nodes = [];
  function visit(node) {
    nodes.push({ type: node['Node Type'], relation: node['Relation Name'] ?? null,
      index: node['Index Name'] ?? null, rows: node['Actual Rows'], loops: node['Actual Loops'] });
    for (const child of node.Plans ?? []) visit(child);
  }
  visit(plan.Plan);
  const report = { schema: 'atlas.wave35.hyperedge-lookup-plan.v1',
    inputSha256: createHash('sha256').update(bytes).digest('hex'), packetCount: keys.length,
    executionMs: plan['Execution Time'], nodes, plan, canonicalAuthority: false, productionAdmission: false };
  writeFileSync('.tmp/review/wave35-hyperedge-lookup-plan-v1.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ packets: keys.length, executionMs: report.executionMs, nodes }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
