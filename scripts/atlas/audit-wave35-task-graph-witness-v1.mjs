import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { parseTasksMarkdown } from './audit-openspec-evidence-fabric-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/atlas/wave35-openspec-triage-repair-v2/execution-readback.json');
const task = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')).taskKey;
if (typeof task !== 'string' || !task.length || task.length > 256) throw Error('TASK_ID_INVALID');
const board = JSON.parse(readFileSync('.tmp/review/wave35-current-program-v2.json'));
const matches = board.tasks.filter(t => t.taskKey === task);
if (matches.length !== 1) throw Error('TASK_ID_AMBIGUOUS');
const selected = matches[0];
const parsed = parseTasksMarkdown(readFileSync(selected.source, 'utf8'), selected.change, selected.source)
  .find(t => t.sourceLine === selected.line && t.taskHash === selected.blockHash);
if (!parsed) throw Error('TASK_SOURCE_STALE');
const taskIds = [...new Set([task, matches[0].logicalTaskKey, matches[0].stableKey,
  matches[0].taskIdentity?.logicalTaskKey, parsed.canonicalTaskRef].filter(Boolean))];
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const rows = (await db.query(`SELECT h.hyperedge_id,h.relation_type,h.packet_key,h.workspace_revision,
    h.source_revision,h.graph_revision,h.lifecycle,h.checksum,m.member_id,m.member_type,m.member_role,m.ordinal
    FROM public.atlas_hyperedge_members m JOIN public.atlas_hyperedges h ON h.hyperedge_id=m.hyperedge_id
    WHERE m.member_id=ANY($1::text[]) AND m.member_role='Task' ORDER BY h.hyperedge_id,m.ordinal LIMIT 129`, [taskIds])).rows;
  const report = { schema: 'atlas.wave35.task-graph-witness.v1', taskKey: task, taskReceiptSha256: sha(raw),
    lookup: 'EXACT_RECORDED_TASK_IDENTITIES', taskIds, rows: rows.slice(0,128), truncated: rows.length > 128,
    graphAdmission: 'UNVERIFIED', canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
  const bytes = JSON.stringify(report, null, 2) + '\n';
  writeFileSync('.tmp/review/wave35-task-graph-witness-v1.json', bytes);
  console.log(JSON.stringify({ matches: report.rows.length, truncated: report.truncated, sha256: sha(bytes) }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
