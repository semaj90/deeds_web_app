#!/usr/bin/env node
/**
 * Closes kanban tickets whose OpenSpec source checkbox is now checked.
 * Join key: kanban task_id = workboard stableKey (content hash, survives line shifts).
 * Only pending, unclaimed, never-attempted tickets are touched. A checked box is a source
 * claim, not verification: the event records `source_checkbox_closed`, not a proof.
 *
 *   node scripts/atlas/sync-kanban-source-checkboxes-v1.mjs              # dry run
 *   ... --rehearse                                                       # UPDATE then ROLLBACK
 *   ... --apply                                                          # pre-image + COMMIT
 *   ... --create [--rehearse|--apply]                                    # tickets for ACTIONABLE tasks without one
 *   ... --rank                                                           # read-only completion ranking per change
 *   ... --restore=<receipt.json> [--rehearse|--apply]                    # undo an apply; rolls back without --apply
 * Build the workboard first: node scripts/atlas/build-openspec-workboard-v1.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { declaredParamRows } from './lib/kanban-params-v1.mjs';
import { aliasesFromReconciliation, bindRetitledTickets } from './lib/kanban-ticket-binding-v1.mjs';
import { verifyWorkboardTaskSourceBindingV1 } from './lib/workboard-source-binding-audit-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const rehearse = args.includes('--rehearse');
// --rehearse always wins: nothing commits unless --apply is given alone.
const apply = args.includes('--apply') && !rehearse;
const restore = args.find((a) => a.startsWith('--restore='))?.slice('--restore='.length);
const MAX_WORKBOARD_AGE_MS = 60 * 60 * 1000;

const pool = new pg.Pool({
  connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  max: 1, connectionTimeoutMillis: 5000, statement_timeout: 30000,
});

function loadWorkboard() {
  const bytes = readFileSync(path.join(ROOT, 'docs/reports/openspec-workboard-v1.json'));
  const workboard = JSON.parse(bytes);
  const age = Date.now() - Date.parse(workboard.generatedAt);
  if (!(age >= 0 && age <= MAX_WORKBOARD_AGE_MS)) throw new Error(`KANBAN_SYNC_WORKBOARD_STALE:${workboard.generatedAt}`);
  return { workboard, generatedAt: workboard.generatedAt, checksum: `sha256:${createHash('sha256').update(bytes).digest('hex')}` };
}

function loadDoneKeys() {
  const { workboard, generatedAt, checksum } = loadWorkboard();
  // A key that appears on any unchecked row is not closable.
  const done = new Set();
  const open = new Set();
  for (const t of workboard.taskInventory) (t.sourceCheckboxState === 'DONE' ? done : open).add(t.stableKey);
  return {
    keys: [...done].filter((key) => !open.has(key)),
    taskInventory: workboard.taskInventory,
    generatedAt,
    checksum,
  };
}

async function inTransaction(commit, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query(commit ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function addEvents(client, taskIds, eventType, payload) {
  for (const taskId of taskIds) {
    await client.query(
      `INSERT INTO kanban_task_events (task_id, event_type, payload, created_at) VALUES ($1, $2, $3::jsonb, now())`,
      [taskId, eventType, JSON.stringify(payload)]);
  }
}

async function runRestore(receiptPath) {
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  // A rehearsal receipt describes rows that were never written, so it cannot be undone.
  if (apply && receipt.mode !== 'APPLY') throw new Error(`KANBAN_RESTORE_RECEIPT_NOT_APPLIED:${receipt.mode}`);
  if (receipt.schema === 'atlas.kanban-source-create-receipt.v1') return removeCreated(receiptPath, receipt);
  const count = await inTransaction(apply, async (client) => {
    const restored = [];
    for (const row of receipt.preImage) {
      // Restores only rows nobody has touched since the sync.
      const r = await client.query(
        `UPDATE kanban_tasks SET status = $2, lane = $3, updated_at = $4, completed_at = NULL WHERE task_id = $1 AND status = 'completed' AND updated_at = $5`,
        [row.task_id, row.status, row.lane, row.updated_at, receipt.appliedAt]);
      if (r.rowCount) restored.push(row.task_id);
    }
    await addEvents(client, restored, 'source_checkbox_restored', { receipt: path.basename(receiptPath) });
    return restored.length;
  });
  console.log(`${apply ? 'restored' : 'ROLLED BACK (pass --apply to commit): would restore'} ${count}/${receipt.preImage.length}`);
}

/** Tickets whose task title was edited since they were created. See lib/kanban-ticket-binding-v1.mjs. */
async function retitledBindings(client, taskInventory) {
  const reportPath = path.join(ROOT, 'docs/reports/kanban-ticket-reconciliation-v1.json');
  const fromReport = existsSync(reportPath) ? aliasesFromReconciliation(JSON.parse(readFileSync(reportPath, 'utf8'))) : [];
  const fromEvents = (await client.query(
    `SELECT task_id AS "taskId", payload->>'logicalTaskKey' AS "logicalTaskKey" FROM kanban_task_events
      WHERE event_type = 'ticket_created' AND payload->>'logicalTaskKey' IS NOT NULL`)).rows;
  return bindRetitledTickets([...fromReport, ...fromEvents], taskInventory);
}

/** Same identity rules as populate-kanban-from-openspec-workboard-v1.mjs. */
function changeTitle(change) {
  for (const file of ['proposal.md', 'tasks.md']) {
    const p = path.join(ROOT, 'openspec', 'changes', change, file);
    const heading = existsSync(p) && readFileSync(p, 'utf8').match(/^#\s+(.+)$/m);
    if (heading) return heading[1].trim().slice(0, 200);
  }
  return change.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

async function runCreate() {
  const { workboard, checksum, generatedAt } = loadWorkboard();
  const actionable = new Map();
  for (const t of workboard.taskInventory) {
    if (t.state === 'OPEN' && t.sourceCheckboxState === 'OPEN' && t.kind === 'WORK_ITEM' && t.executionState === 'ACTIONABLE') actionable.set(t.stableKey, t);
  }
  const appliedAt = new Date().toISOString();
  const receiptPath = path.join(ROOT, '.tmp', 'atlas', `kanban-source-create-v1-${Date.now()}.json`);
  const result = await inTransaction(apply, async (client) => {
    // Serialises concurrent runs so two cannot both decide a ticket is missing.
    await client.query('LOCK TABLE kanban_tasks IN SHARE ROW EXCLUSIVE MODE');
    const existing = new Set((await client.query('SELECT task_id FROM kanban_tasks WHERE task_id = ANY($1)', [[...actionable.keys()]])).rows.map((r) => r.task_id));
    const fileCache = new Map();
    const titles = new Map();
    const rows = [];
    const rejected = {};
    // A task whose earlier title already has a ticket must not get a second one.
    const { bound } = await retitledBindings(client, workboard.taskInventory);
    const ticketedEarlier = new Set(bound.map((b) => b.currentTaskId));
    for (const [key, t] of actionable) {
      if (existing.has(key)) continue;
      if (ticketedEarlier.has(key)) { rejected.TICKET_EXISTS_UNDER_EARLIER_TITLE = (rejected.TICKET_EXISTS_UNDER_EARLIER_TITLE ?? 0) + 1; continue; }
      const binding = verifyWorkboardTaskSourceBindingV1({ repoRoot: ROOT, task: t, sourceFileHashes: workboard.sourceFileHashes, fileCache });
      if (binding.status !== 'SOURCE_REFERENCE_CURRENT') { rejected[binding.status] = (rejected[binding.status] ?? 0) + 1; continue; }
      if (!titles.has(t.change)) titles.set(t.change, changeTitle(t.change));
      rows.push({
        task_id: key, feature_id: `openspec:${t.change}`, feature_label: titles.get(t.change),
        source_refs: [`${t.source}#L${t.line}`], priority: Math.max(0, Math.min(100, Math.trunc(t.priority ?? 0))),
        source_revision: binding.sourceRevision, logical_task_key: t.logicalTaskKey ?? null,
      });
    }
    if (!apply && !rehearse) return { rows, rejected };
    mkdirSync(path.dirname(receiptPath), { recursive: true });
    writeFileSync(receiptPath, JSON.stringify({
      schema: 'atlas.kanban-source-create-receipt.v1', canonicalAuthority: false, mode: apply ? 'APPLY' : 'REHEARSE',
      appliedAt, workboardGeneratedAt: generatedAt, workboardSha256: checksum, created: rows.map((r) => r.task_id), rejected,
    }, null, 2), { flag: 'wx' });
    const inserted = await client.query(
      `INSERT INTO kanban_tasks (task_id, feature_id, feature_label, source_refs, lane, status, priority, idempotency_key, source_revision, created_at, updated_at)
       SELECT task_id, feature_id, feature_label, source_refs, 'todo', 'pending', priority, task_id, source_revision, $2, $2
         FROM jsonb_to_recordset($1::jsonb) AS r(task_id text, feature_id text, feature_label text, source_refs jsonb, priority int, source_revision text)`,
      [JSON.stringify(rows), appliedAt]);
    if (inserted.rowCount !== rows.length) throw new Error(`KANBAN_CREATE_COUNT_MISMATCH:${inserted.rowCount}/${rows.length}`);
    await client.query(
      `INSERT INTO kanban_task_events (task_id, event_type, payload, created_at)
       SELECT task_id, 'ticket_created', jsonb_build_object(
         'featureId', feature_id, 'featureLabel', feature_label, 'sourceRefs', source_refs, 'sourceRevision', source_revision,
         'priority', priority, 'workspaceRevision', NULL, 'graphifyRevision', NULL, 'featureRevision', NULL,
         'permissionMode', 'proposal_only'), $2
         FROM kanban_tasks WHERE task_id = ANY($1)`, [rows.map((r) => r.task_id), appliedAt]);
    await client.query(
      `UPDATE kanban_task_events e SET payload = e.payload || jsonb_build_object('logicalTaskKey', r.logical_task_key)
         FROM jsonb_to_recordset($1::jsonb) AS r(task_id text, logical_task_key text)
        WHERE e.task_id = r.task_id AND e.event_type = 'ticket_created' AND e.created_at = $2 AND r.logical_task_key IS NOT NULL`,
      [JSON.stringify(rows), appliedAt]);
    return { rows, rejected };
  });
  const mode = apply ? 'APPLIED' : rehearse ? 'REHEARSED (rolled back)' : 'DRY-RUN';
  console.log(`${mode}: create ${result.rows.length} | rejected ${JSON.stringify(result.rejected)}${apply || rehearse ? ` | receipt ${path.relative(ROOT, receiptPath)}` : ''}`);
  if (apply || rehearse) {
    const readback = (await pool.query('SELECT status, count(*)::int AS n FROM kanban_tasks GROUP BY 1 ORDER BY 1')).rows;
    console.log(`readback ${JSON.stringify(readback)}`);
  }
}

/** Undo for --create: removes only receipt tickets that nobody has touched. */
async function removeCreated(receiptPath, receipt) {
  const count = await inTransaction(apply, async (client) => {
    const ids = (await client.query(
      `SELECT task_id FROM kanban_tasks WHERE task_id = ANY($1) AND status = 'pending' AND attempt_count = 0 AND claim_token IS NULL AND updated_at = $2 FOR UPDATE`,
      [receipt.created, receipt.appliedAt])).rows.map((r) => r.task_id);
    await client.query('DELETE FROM kanban_task_events WHERE task_id = ANY($1)', [ids]);
    await client.query('DELETE FROM kanban_tasks WHERE task_id = ANY($1)', [ids]);
    return ids.length;
  });
  console.log(`${apply ? 'removed' : 'ROLLED BACK (pass --apply to commit): would remove'} ${count}/${receipt.created.length} from ${path.basename(receiptPath)}`);
}

/** A checked box that names a file, command or receipt. It points at evidence; it does not verify it. */
const CITES_EVIDENCE = /`[^`]*[./][^`]*`|docs\/reports\/|sha256:|\breceipt\b|\b\d+\/\d+\b/i;

/** Board rows and receipt count, read-only. Nulls mean the database was not read, never zero. */
async function loadBoard() {
  try {
    return await inTransaction(false, async (client) => ({
      tickets: new Map((await client.query('SELECT task_id, status, source_revision FROM kanban_tasks')).rows.map((r) => [r.task_id, r])),
      receipts: (await client.query('SELECT count(*)::int AS n FROM openspec_task_validation_receipt_v1')).rows[0].n,
    }));
  } catch (error) {
    console.log(`database not read (${error.code ?? error.message}); DB columns are null`);
    return { tickets: null, receipts: null };
  }
}

const pct = (n, of) => (of ? Math.round((100 * n) / of) : null);

async function runRank() {
  const { workboard, generatedAt } = loadWorkboard();
  const { tickets, receipts } = await loadBoard();
  const changes = new Map();
  const fileCache = new Map();
  const counted = new Set();
  for (const t of workboard.taskInventory) {
    if (t.kind !== 'WORK_ITEM') continue;
    const row = changes.get(t.change) ?? { change: t.change, done: 0, open: 0, cited: 0, bound: 0, dbDone: 0, current: 0 };
    if (t.sourceCheckboxState === 'DONE') { row.done++; if (CITES_EVIDENCE.test(t.text ?? '')) row.cited++; }
    else row.open++;
    const ticket = tickets?.get(t.stableKey);
    if (ticket && !counted.has(t.stableKey)) {
      counted.add(t.stableKey);
      row.bound++;
      if (ticket.status === 'completed') row.dbDone++;
      const binding = verifyWorkboardTaskSourceBindingV1({ repoRoot: ROOT, task: t, sourceFileHashes: workboard.sourceFileHashes, fileCache });
      if (binding.status === 'SOURCE_REFERENCE_CURRENT' && ticket.source_revision === binding.sourceRevision) row.current++;
    }
    changes.set(t.change, row);
  }
  const ranked = [...changes.values()].map((r) => ({
    ...r,
    completionPct: pct(r.done, r.done + r.open),
    citedPct: pct(r.cited, r.done) ?? 0,
    dbCompletionPct: pct(r.dbDone, r.bound),
    sourceCurrentPct: pct(r.current, r.bound),
    // No task can be admitted without a receipt. Once receipts exist, mapping them is VAL-06.
    verifiedCompletionPct: receipts === 0 ? 0 : null,
  })).sort((a, b) => b.completionPct - a.completionPct || b.citedPct - a.citedPct || a.open - b.open || a.change.localeCompare(b.change));
  const sum = (key) => ranked.reduce((n, r) => n + r[key], 0);
  const totals = { tasks: sum('done') + sum('open'), checked: sum('done'), cited: sum('cited'), bound: sum('bound'), dbDone: sum('dbDone'), current: sum('current'), validationReceipts: receipts };
  const out = path.join(ROOT, '.tmp', 'atlas', 'openspec-completion-ranking-v1.json');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ schema: 'atlas.openspec-completion-ranking.v1', canonicalAuthority: false, workboardGeneratedAt: generatedAt, totals, ranked }, null, 2));
  const unfinished = ranked.filter((r) => r.open > 0);
  console.log(`changes ${ranked.length} | all boxes checked ${ranked.length - unfinished.length} | report ${path.relative(ROOT, out)}`);
  console.log(`totals ${JSON.stringify(totals)}`);
  const show = (v) => (v === null ? 'n/a' : `${v}%`);
  console.log('closest to done (checked | cites evidence | db done | source current | verified | open | change)');
  for (const r of unfinished.slice(0, 15)) console.log(`${[r.completionPct, r.citedPct, r.dbCompletionPct, r.sourceCurrentPct, r.verifiedCompletionPct].map(show).join(' | ')} | ${r.open} | ${r.change}`);
}

/** Copies each task's declared `p.name=value` pairs into its ticket. tasks.md is the source. updated_at is left
 *  alone, so --restore still recognises untouched tickets. The receipt's `state` says what the database did. */
async function runParams() {
  const { workboard, checksum } = loadWorkboard();
  const { rows, invalid } = declaredParamRows(workboard.taskInventory);
  const wanted = JSON.stringify(rows);
  const source = new Map(workboard.taskInventory.map((t) => [t.stableKey, t.source]));
  const digest = (value) => `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
  let counts;
  const writing = apply || rehearse;
  const receiptPath = path.join(ROOT, '.tmp', 'atlas', `kanban-source-params-v1-${Date.now()}.json`);
  const receipt = {
    schema: 'atlas.kanban-source-params-receipt.v1', canonicalAuthority: false, mode: apply ? 'APPLY' : 'REHEARSE',
    state: 'PREPARED', workboardSha256: checksum, preImage: [], expected: [], postImage: [], invalid,
  };
  let prepared = false;
  const save = () => {
    delete receipt.receiptChecksum;
    receipt.receiptChecksum = digest(receipt);
    writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  };
  let commitAttempted = false;
  let changed;
  try {
    changed = await inTransaction(apply, async (client) => {
      const preImage = (await client.query(
        `SELECT k.task_id, k.params FROM kanban_tasks k JOIN jsonb_to_recordset($1::jsonb) AS r(task_id text, params jsonb) USING (task_id)
          WHERE k.params IS DISTINCT FROM r.params ORDER BY k.task_id${writing ? ' FOR UPDATE OF k' : ''}`, [wanted])).rows;
      const found = (await client.query('SELECT task_id, params FROM kanban_tasks WHERE task_id = ANY($1)', [rows.map((r) => r.task_id)])).rows;
      const stored = (await client.query(`SELECT task_id FROM kanban_tasks WHERE params <> '{}'::jsonb`)).rows;
      const declared = new Set(rows.map((r) => r.task_id));
      counts = {
        declared: rows.length, matched: found.length, unmatched: rows.length - found.length, invalid: invalid.length,
        storedButNoLongerDeclared: stored.filter((r) => !declared.has(r.task_id)).length,
      };
      receipt.counts = counts;
      if (!writing) return preImage.length;
      receipt.expected = rows.map((r) => ({
        ...r, paramsDigest: digest(r.params), source: source.get(r.task_id),
        sourceFileHash: workboard.sourceFileHashes?.[source.get(r.task_id)] ?? null,
      }));
      receipt.preImage = preImage;
      mkdirSync(path.dirname(receiptPath), { recursive: true });
      save();
      prepared = true;
      const updated = await client.query(
        `UPDATE kanban_tasks k SET params = r.params FROM jsonb_to_recordset($1::jsonb) AS r(task_id text, params jsonb)
          WHERE k.task_id = r.task_id AND k.params IS DISTINCT FROM r.params RETURNING k.task_id, k.params`, [wanted]);
      if (updated.rowCount !== preImage.length) throw new Error(`KANBAN_PARAMS_COUNT_MISMATCH:${updated.rowCount}/${preImage.length}`);
      const again = await client.query(
        `UPDATE kanban_tasks k SET params = r.params FROM jsonb_to_recordset($1::jsonb) AS r(task_id text, params jsonb)
          WHERE k.task_id = r.task_id AND k.params IS DISTINCT FROM r.params`, [wanted]);
      if (again.rowCount !== 0) throw new Error(`KANBAN_PARAMS_NOT_IDEMPOTENT:${again.rowCount}`);
      receipt.postImage = updated.rows;
      receipt.changed = updated.rowCount;
      receipt.secondRunChanged = again.rowCount;
      commitAttempted = apply;
      return updated.rowCount;
    });
  } catch (error) {
    if (prepared) {
      receipt.state = commitAttempted ? 'COMMIT_STATUS_UNKNOWN' : 'FAILED_ROLLED_BACK';
      save();
    }
    throw error;
  }
  if (writing) {
    receipt.state = apply ? 'COMMITTED' : 'REHEARSED_ROLLED_BACK';
    save();
  }
  const mode = apply ? 'APPLIED' : rehearse ? 'REHEARSED (rolled back)' : 'DRY-RUN';
  console.log(`${mode}: params changed ${changed} | ${JSON.stringify(counts)}${writing ? ` | receipt ${path.relative(ROOT, receiptPath)}` : ''}`);
  if (invalid.length) process.exitCode = 2;
}

async function main() {
  if (args.includes('--params')) return runParams();
  if (args.includes('--rank')) return runRank();
  if (restore) return runRestore(path.resolve(restore));
  if (args.includes('--create')) return runCreate();
  const source = loadDoneKeys();
  const appliedAt = new Date().toISOString();
  const receiptDir = path.join(ROOT, '.tmp', 'atlas');
  const receiptPath = path.join(receiptDir, `kanban-source-sync-v1-${Date.now()}.json`);
  let retitled;
  const closed = await inTransaction(apply, async (client) => {
    const { bound, skipped } = await retitledBindings(client, source.taskInventory);
    const boundDone = bound.filter((b) => b.state === 'DONE');
    const boundById = new Map(boundDone.map((b) => [b.taskId, b]));
    const preImage = (await client.query(
      `SELECT task_id, status, lane, updated_at::text AS updated_at FROM kanban_tasks
        WHERE task_id = ANY($1) AND status = 'pending' AND attempt_count = 0 AND claim_token IS NULL
        ORDER BY task_id FOR UPDATE`, [[...source.keys, ...boundById.keys()]])).rows;
    const matched = preImage.filter((r) => boundById.has(r.task_id)).map((r) => boundById.get(r.task_id));
    retitled = { closable: matched.length, stillOpen: bound.length - boundDone.length, skipped: skipped.length };
    if (!apply && !rehearse) return preImage.length;
    const ids = preImage.map((r) => r.task_id);
    // Written before COMMIT so a committed change always has a pre-image on disk.
    mkdirSync(receiptDir, { recursive: true });
    writeFileSync(receiptPath, JSON.stringify({
      schema: 'atlas.kanban-source-sync-receipt.v1', canonicalAuthority: false, mode: apply ? 'APPLY' : 'REHEARSE',
      appliedAt, workboardGeneratedAt: source.generatedAt, workboardSha256: source.checksum, preImage, matchedByDeclaredId: matched,
    }, null, 2), { flag: 'wx' });
    const updated = await client.query(
      `UPDATE kanban_tasks SET status = 'completed', lane = 'done', updated_at = $2, completed_at = $2 WHERE task_id = ANY($1)`, [ids, appliedAt]);
    if (updated.rowCount !== ids.length) throw new Error(`KANBAN_SYNC_COUNT_MISMATCH:${updated.rowCount}/${ids.length}`);
    const base = { workboardSha256: source.checksum, verified: false };
    await addEvents(client, ids.filter((id) => !boundById.has(id)), 'source_checkbox_closed', base);
    for (const b of matched) {
      await addEvents(client, [b.taskId], 'source_checkbox_closed', { ...base, matchedBy: 'DECLARED_ID', logicalTaskKey: b.logicalTaskKey, currentTaskId: b.currentTaskId });
    }
    return ids.length;
  });
  const mode = apply ? 'APPLIED' : rehearse ? 'REHEARSED (rolled back)' : 'DRY-RUN';
  console.log(`${mode}: ${closed} tickets | retitled ${JSON.stringify(retitled)}${apply || rehearse ? ` | receipt ${path.relative(ROOT, receiptPath)}` : ''}`);
  if (apply || rehearse) {
    const readback = (await pool.query(`SELECT status, count(*)::int AS n FROM kanban_tasks GROUP BY 1 ORDER BY 1`)).rows;
    console.log(`readback ${JSON.stringify(readback)}`);
  }
}

try { await main(); } finally { await pool.end(); }
