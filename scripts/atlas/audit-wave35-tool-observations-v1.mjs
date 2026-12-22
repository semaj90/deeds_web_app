import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const inventory = JSON.parse(readFileSync('.tmp/review/wave35-mcp-live-inventory-v1.json', 'utf8'));
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN READ ONLY');
  await db.query("SET LOCAL statement_timeout = '5s'");
  const columns = (await db.query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tool_call_stats'`)).rows.map(r => r.column_name);
  const required = ['tool_name', 'hmm_section', 'succeeded', 'latency_ms', 'gain_score'];
  const aggregate = ['tool_name', 'hmm_section', 'success_count', 'failure_count', 'avg_latency_ms', 'avg_gain_score'];
  const rows = aggregate.every(c => columns.includes(c)) ? (await db.query(`SELECT tool_name, hmm_section,
    success_count, failure_count, avg_latency_ms, avg_gain_score FROM public.tool_call_stats
    ORDER BY tool_name, hmm_section`)).rows : required.every(c => columns.includes(c)) ? (await db.query(`SELECT tool_name, hmm_section,
    count(*) FILTER (WHERE succeeded) AS success_count,
    count(*) FILTER (WHERE NOT succeeded) AS failure_count,
    avg(latency_ms) AS avg_latency_ms, avg(gain_score) AS avg_gain_score
    FROM public.tool_call_stats GROUP BY tool_name, hmm_section ORDER BY tool_name, hmm_section`)).rows : [];
  await db.query('ROLLBACK');
  const receipt = { schema: 'wave35.tool-observations.v1', readOnly: true,
    inventoryKeys: Object.keys(inventory), columns, observedStatRows: rows.length,
    observedTools: new Set(rows.map(r => r.tool_name)).size,
    observations: rows, independentRetrievalFrequency: null, independentlyVerifiedUtility: null,
    independentlyVerifiedProcessFit: null,
    limitation: 'Aggregate success and gain are historical observations; they do not prove authorization, retrieval frequency or independent process fit.',
    persistentWrites: 0 };
  const body = JSON.stringify(receipt, null, 2) + '\n';
  writeFileSync('.tmp/review/wave35-tool-observations-v1.json', body);
  console.log(JSON.stringify({ rows: rows.length, tools: receipt.observedTools, sha256: createHash('sha256').update(body).digest('hex') }));
} finally { await db.end(); }
