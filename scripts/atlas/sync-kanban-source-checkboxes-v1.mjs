#!/usr/bin/env node
/**
 * Closes kanban tickets whose OpenSpec source checkbox is now checked.
 * Join key: kanban task_id = workboard stableKey (content hash, survives line shifts).
 * Only pending, unclaimed, never-attempted tickets are touched. A checked box is a source
 * claim, not verification: the event records `source_checkbox_closed`, not a proof.
 *
 *   node scripts/atlas/sync-kanban-source-checkboxes-v1.mjs              # dry run
 *   ... --rehearse                                                       # UPDATE then ROLLBACK
 *   ... --apply                                                          # pre-image + COMMIT (exact-id tickets only)
 *   ... --receipt                                                        # retitled tickets: proof + rolled-back rehearsal
 *   ... --apply --approved-receipt=<file> --approved-sha256=sha256:<hex> # close exactly that receipt's tickets
 *   ... --create [--rehearse|--apply]                                    # tickets for ACTIONABLE tasks without one
 *   ... --create --only=<ID>[,<ID>]                                    # just the tasks whose title starts with these IDs
 *   ... --rank                                                           # read-only completion ranking per change
 *   ... --restore=<receipt.json> [--rehearse|--apply]                    # undo an apply; rolls back without --apply
 *   ... --workboard=<file>                                               # preview from another workboard (not with --apply)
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
import { aliasesFromReconciliation, bindRetitledTickets, closureDrift, titleProvesTicket } from './lib/kanban-ticket-binding-v1.mjs';
import { passFreshness } from './lib/task-validation-v1.mjs';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';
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
  const override = args.find((a) => a.startsWith('--workboard='))?.slice('--workboard='.length);
  if (override && apply) throw new Error('KANBAN_SYNC_WORKBOARD_OVERRIDE_IS_PREVIEW_ONLY');
  const bytes = readFileSync(override ? path.resolve(ROOT, override) : path.join(ROOT, 'docs/reports/openspec-workboard-v1.json'));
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
function changeTitle(change, source) {
  for (const file of ['proposal.md', 'tasks.md']) {
    const p = path.join(ROOT, path.posix.dirname(source), file);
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
  const only = args.find((a) => a.startsWith('--only='))?.slice('--only='.length).split(',').map((id) => id.trim()).filter(Boolean);
  if (only) {
    if (!only.length) throw new Error('KANBAN_CREATE_ONLY_EMPTY');
    const leadingId = (task) => String(task.title ?? task.text ?? '').match(/^[`*\s]*([A-Za-z0-9][\w.-]*)/)?.[1];
    for (const [key, task] of actionable) if (!only.includes(leadingId(task))) actionable.delete(key);
    const found = new Set([...actionable.values()].map(leadingId));
    console.log(`--only: actionable ${[...found].join(', ') || 'none'} | not actionable now ${only.filter((id) => !found.has(id)).join(', ') || 'none'}`);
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
      if (!titles.has(t.change)) titles.set(t.change, changeTitle(t.change, t.source));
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
         'permissionMode', 'proposal_only')
         || CASE WHEN r.logical_task_key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('logicalTaskKey', r.logical_task_key) END, $2
         FROM kanban_tasks JOIN jsonb_to_recordset($1::jsonb) AS r(task_id text, logical_task_key text) USING (task_id)`,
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
      receipts: (await client.query('SELECT task_hash, result, validated_at, receipt_path, receipt_sha256 FROM openspec_task_validation_receipt_v1')).rows,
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
  const read = (file) => (existsSync(path.join(ROOT, file)) ? readFileSync(path.join(ROOT, file)) : null);
  const freshness = receipts && passFreshness(receipts, read);
  const passed = freshness?.current;
  const changes = new Map();
  const fileCache = new Map();
  const counted = new Set();
  for (const t of workboard.taskInventory) {
    if (t.kind !== 'WORK_ITEM') continue;
    const row = changes.get(t.change) ?? { change: t.change, done: 0, open: 0, cited: 0, bound: 0, dbDone: 0, current: 0, verified: 0 };
    if (t.sourceCheckboxState === 'DONE') { row.done++; if (CITES_EVIDENCE.test(t.text ?? '')) row.cited++; if (passed?.has(t.blockHash)) row.verified++; }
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
    // Checked tasks with a current PASS receipt: same task block, same tested files. Null when not read.
    verifiedCompletionPct: passed ? pct(r.verified, r.done + r.open) : null,
  })).sort((a, b) => b.completionPct - a.completionPct || b.citedPct - a.citedPct || a.open - b.open || a.change.localeCompare(b.change));
  const sum = (key) => ranked.reduce((n, r) => n + r[key], 0);
  const totals = { tasks: sum('done') + sum('open'), checked: sum('done'), cited: sum('cited'), bound: sum('bound'), dbDone: sum('dbDone'), current: sum('current'), verified: passed ? sum('verified') : null, stalePassReceipts: freshness?.stale.size ?? null, validationReceipts: receipts?.length ?? null };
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

const sha = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const fileSha = (file) => (existsSync(path.join(ROOT, file)) ? sha(readFileSync(path.join(ROOT, file))) : null);
const RECONCILIATION = 'docs/reports/kanban-ticket-reconciliation-v1.json';

/** Paths a task block names that exist on disk. A citation is not verification. */
function citedArtifacts(block) {
  const cited = new Set([...block.matchAll(/`([^`\s]+\/[^`\s]+\.[a-z0-9]+)(?::\d+)?`/gi)].map((m) => m[1]));
  return [...cited].sort().map((file) => ({ path: file, sha256: fileSha(file) }));
}

/** Old title of a ticket, from the workboard snapshot the reconciliation report names. */
function oldTitleOf(taskId, reportRow, cache) {
  const file = reportRow?.textFrom?.startsWith('snapshot:') ? reportRow.textFrom.slice('snapshot:'.length) : null;
  if (file && existsSync(path.join(ROOT, file))) {
    if (!cache.has(file)) cache.set(file, new Map(JSON.parse(readFileSync(path.join(ROOT, file), 'utf8')).taskInventory.map((t) => [t.stableKey, t.text])));
    if (cache.get(file).has(taskId)) return { text: cache.get(file).get(taskId), from: file };
  }
  return { text: reportRow?.oldTitle ?? null, from: reportRow ? RECONCILIATION : null };
}

/** Retitled tickets whose current checkbox is checked, with the evidence for each. */
async function proposeRetitled(client, workboard) {
  const { bound, skipped } = await retitledBindings(client, workboard.taskInventory);
  const done = new Map(bound.filter((b) => b.state === 'DONE').map((b) => [b.taskId, b]));
  const tickets = (await client.query(
    `SELECT task_id, status, lane, updated_at::text AS updated_at FROM kanban_tasks
      WHERE task_id = ANY($1) AND status = 'pending' AND attempt_count = 0 AND claim_token IS NULL
      ORDER BY task_id FOR UPDATE`, [[...done.keys()]])).rows;
  const ownTicket = new Set((await client.query('SELECT task_id FROM kanban_tasks WHERE task_id = ANY($1)',
    [[...done.values()].map((b) => b.currentTaskId)])).rows.map((r) => r.task_id));
  const report = existsSync(path.join(ROOT, RECONCILIATION)) ? JSON.parse(readFileSync(path.join(ROOT, RECONCILIATION), 'utf8')) : null;
  const reportRows = new Map((report?.orphans?.rows ?? []).map((r) => [r.taskId, r]));
  const byId = new Map(workboard.taskInventory.map((t) => [t.stableKey, t]));
  const cache = new Map();
  const fileCache = new Map();
  const rows = tickets.map((ticket) => {
    const b = done.get(ticket.task_id);
    const task = byId.get(b.currentTaskId);
    const bytes = readFileSync(path.join(ROOT, task.source));
    const lines = bytes.toString('utf8').split('\n').map((l) => l.replace(/\r$/, ''));
    const block = taskBlock(lines, task.line - 1);
    const raw = bytes.toString('utf8').split('\n');
    const startByte = Buffer.byteLength(raw.slice(0, task.line - 1).map((l) => `${l}\n`).join(''));
    const blockLines = Array.isArray(block) ? block : String(block).split('\n');
    const endByte = startByte + Buffer.byteLength(raw.slice(task.line - 1, task.line - 1 + blockLines.length).join('\n'));
    const blockText = blockLines.join('\n');
    const binding = verifyWorkboardTaskSourceBindingV1({ repoRoot: ROOT, task, sourceFileHashes: workboard.sourceFileHashes, fileCache });
    const old = oldTitleOf(ticket.task_id, reportRows.get(ticket.task_id), cache);
    const blockers = [];
    if (!titleProvesTicket(ticket.task_id, old.text)) blockers.push('OLD_TITLE_DOES_NOT_HASH_TO_TICKET_ID');
    if (binding.status !== 'SOURCE_REFERENCE_CURRENT') blockers.push(binding.status);
    if (blockHash(block) !== task.blockHash) blockers.push('TASK_BLOCK_CHANGED_SINCE_WORKBOARD');
    if (ownTicket.has(b.currentTaskId)) blockers.push('CURRENT_TASK_ALREADY_HAS_A_TICKET');
    return {
      taskId: ticket.task_id, currentTaskId: b.currentTaskId, logicalTaskKey: b.logicalTaskKey,
      changeId: task.change, declaredId: b.logicalTaskKey.slice(b.logicalTaskKey.lastIndexOf(':') + 1),
      identity: {
        oldTitle: old.text, oldTitleFrom: old.from, oldTitleHashesToTicketId: titleProvesTicket(ticket.task_id, old.text),
        currentTitle: task.text,
      },
      source: { path: task.source, line: task.line, sourceRevision: binding.sourceRevision, binding: binding.status, startByte, endByte, checkbox: task.sourceCheckboxState },
      taskContentSha256: sha(blockText),
      completion: { citedArtifacts: citedArtifacts(blockText), independentlyVerified: false, qualification: 'NOT_CHECKED' },
      status: ticket.status, lane: ticket.lane, updatedAt: ticket.updated_at,
      proposed: { status: 'completed', lane: 'done' },
      blockers,
    };
  });
  return { rows, skipped, stillOpen: bound.length - done.size };
}

async function closeRows(client, rows, appliedAt, eventPayload) {
  const ids = rows.map((r) => r.taskId);
  const updated = await client.query(
    `UPDATE kanban_tasks SET status = 'completed', lane = 'done', updated_at = $2, completed_at = $2 WHERE task_id = ANY($1) AND status = 'pending'`, [ids, appliedAt]);
  if (updated.rowCount !== ids.length) throw new Error(`KANBAN_SYNC_COUNT_MISMATCH:${updated.rowCount}/${ids.length}`);
  for (const r of rows) {
    await addEvents(client, [r.taskId], 'source_checkbox_closed', { ...eventPayload, matchedBy: 'DECLARED_ID', logicalTaskKey: r.logicalTaskKey, currentTaskId: r.currentTaskId });
  }
  return updated.rowCount;
}

/** Fingerprint of every ticket outside `ids`, plus the event count, to show nothing else moved. */
async function boardState(client, ids) {
  return (await client.query(
    `SELECT md5(string_agg(concat_ws('|', task_id, status, lane, updated_at, completed_at, params::text), ';' ORDER BY task_id)) AS tickets,
            (SELECT count(*)::int FROM kanban_task_events) AS events
       FROM kanban_tasks WHERE NOT (task_id = ANY($1))`, [ids])).rows[0];
}

/** Builds the validation receipt and rehearses the close. Always rolls back. */
async function runReceipt() {
  const { workboard, checksum, generatedAt } = loadWorkboard();
  const client = await pool.connect();
  let receipt;
  try {
    const whole = await boardState(client, []);
    await client.query('BEGIN');
    const { rows, skipped, stillOpen } = await proposeRetitled(client, workboard);
    const eligible = rows.filter((r) => !r.blockers.length);
    const ids = eligible.map((r) => r.taskId);
    const othersBefore = await boardState(client, ids);
    const receipts = (await client.query('SELECT count(*)::int AS n FROM openspec_task_validation_receipt_v1')).rows[0].n;

    // A ticket touched after the proposal must be refused.
    await client.query('SAVEPOINT drift');
    let driftRefused = null;
    if (ids.length) {
      await client.query(`UPDATE kanban_tasks SET updated_at = updated_at + interval '1 second' WHERE task_id = $1`, [ids[0]]);
      driftRefused = closureDrift(eligible, (await proposeRetitled(client, workboard)).rows).some((d) => d.taskId === ids[0] && d.field === 'updatedAt');
      await client.query('ROLLBACK TO SAVEPOINT drift');
    }

    const appliedAt = new Date().toISOString();
    const updatedRows = await closeRows(client, eligible, appliedAt, { workboardSha256: checksum, verified: false });
    const othersAfter = await boardState(client, ids);
    const repeat = (await proposeRetitled(client, workboard)).rows.filter((r) => ids.includes(r.taskId)).length;
    await client.query('ROLLBACK');
    const restored = await boardState(client, []);

    receipt = {
      schema: 'atlas.kanban-closure-validation-receipt.v1', operation: 'SOURCE_CHECKBOX_SYNC', scope: 'RETITLED_TICKETS',
      canonicalAuthority: false, productionAdmission: false, databaseWritesCommitted: false, generatedAt: appliedAt,
      authority: {
        workboardGeneratedAt: generatedAt, workboardSha256: checksum, reconciliationReportSha256: fileSha(RECONCILIATION),
        executorSha256: fileSha('scripts/atlas/sync-kanban-source-checkboxes-v1.mjs'),
        bindingRecipeSha256: fileSha('scripts/atlas/lib/kanban-ticket-binding-v1.mjs'),
        titleHashRecipeSha256: fileSha('scripts/atlas/lib/wfu-metadata.mjs'),
        workspaceRevision: null,
      },
      counts: {
        proposed: rows.length, eligible: eligible.length, blocked: rows.length - eligible.length, identityProven: rows.filter((r) => r.identity.oldTitleHashesToTicketId).length,
        sourceCheckboxDone: rows.filter((r) => r.source.checkbox === 'DONE').length,
        citingExistingArtifacts: rows.filter((r) => r.completion.citedArtifacts.some((a) => a.sha256)).length,
        completionIndependentlyVerified: 0, validationReceiptRows: receipts, retitledStillOpen: stillOpen, skipped: skipped.length,
      },
      rehearsal: {
        updatedRows, insertedEvents: othersAfter.events - othersBefore.events, unrelatedTicketsUnchanged: othersBefore.tickets === othersAfter.tickets,
        secondRunClosable: repeat, concurrentChangeRefused: driftRefused,
        rollbackRestoredBoard: whole.tickets === restored.tickets && whole.events === restored.events,
      },
      authorization: { approved: false },
      tickets: rows, skipped,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  const out = path.join(ROOT, 'docs', 'reports', `kanban-closure-validation-receipt-${Date.now()}.json`);
  const text = JSON.stringify(receipt, null, 2);
  writeFileSync(out, text, { flag: 'wx' });
  console.log(`receipt ${path.relative(ROOT, out)}\nsha256 ${sha(text)}`);
  console.log(`counts ${JSON.stringify(receipt.counts)}\nrehearsal ${JSON.stringify(receipt.rehearsal)}`);
}

/** Closes exactly the tickets in an operator-approved receipt, or nothing. */
async function runApproved(receiptFile, approvedSha) {
  const bytes = readFileSync(path.resolve(receiptFile));
  if (sha(bytes) !== approvedSha) throw new Error('KANBAN_APPROVED_RECEIPT_DIGEST_MISMATCH');
  const approved = JSON.parse(bytes);
  if (approved.schema !== 'atlas.kanban-closure-validation-receipt.v1') throw new Error(`KANBAN_APPROVED_RECEIPT_SCHEMA:${approved.schema}`);
  const { workboard, checksum, generatedAt } = loadWorkboard();
  const wanted = approved.tickets.filter((t) => !t.blockers.length);
  const appliedAt = new Date().toISOString();
  const receiptPath = path.join(ROOT, '.tmp', 'atlas', `kanban-source-sync-v1-${Date.now()}.json`);
  const count = await inTransaction(apply, async (client) => {
    const { rows } = await proposeRetitled(client, workboard);
    const current = rows.filter((r) => !r.blockers.length);
    const drift = closureDrift(wanted, current);
    if (drift.length) throw new Error(`KANBAN_APPROVED_RECEIPT_STALE:${JSON.stringify(drift)}`);
    const ids = new Set(wanted.map((t) => t.taskId));
    const chosen = current.filter((r) => ids.has(r.taskId));
    mkdirSync(path.dirname(receiptPath), { recursive: true });
    writeFileSync(receiptPath, JSON.stringify({
      schema: 'atlas.kanban-source-sync-receipt.v1', canonicalAuthority: false, mode: apply ? 'APPLY' : 'REHEARSE',
      appliedAt, workboardGeneratedAt: generatedAt, workboardSha256: checksum, approvedReceiptSha256: approvedSha,
      preImage: chosen.map((r) => ({ task_id: r.taskId, status: r.status, lane: r.lane, updated_at: r.updatedAt })),
    }, null, 2), { flag: 'wx' });
    return closeRows(client, chosen, appliedAt, { workboardSha256: checksum, verified: false, approvedReceiptSha256: approvedSha });
  });
  console.log(`${apply ? 'APPLIED' : 'REHEARSED (rolled back)'}: ${count} tickets | receipt ${path.relative(ROOT, receiptPath)}`);
}

async function main() {
  if (args.includes('--receipt')) return runReceipt();
  const approvedFile = args.find((a) => a.startsWith('--approved-receipt='))?.slice('--approved-receipt='.length);
  if (approvedFile) return runApproved(approvedFile, args.find((a) => a.startsWith('--approved-sha256='))?.slice('--approved-sha256='.length));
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
    const preImage = (await client.query(
      `SELECT task_id, status, lane, updated_at::text AS updated_at FROM kanban_tasks
        WHERE task_id = ANY($1) AND status = 'pending' AND attempt_count = 0 AND claim_token IS NULL
        ORDER BY task_id FOR UPDATE`, [source.keys])).rows;
    const waiting = (await client.query(
      `SELECT count(*)::int AS n FROM kanban_tasks WHERE task_id = ANY($1) AND status = 'pending'`, [boundDone.map((b) => b.taskId)])).rows[0].n;
    retitled = { awaitingApproval: waiting, stillOpen: bound.length - boundDone.length, skipped: skipped.length };
    if (!apply && !rehearse) return preImage.length;
    const ids = preImage.map((r) => r.task_id);
    // Written before COMMIT so a committed change always has a pre-image on disk.
    mkdirSync(receiptDir, { recursive: true });
    writeFileSync(receiptPath, JSON.stringify({
      schema: 'atlas.kanban-source-sync-receipt.v1', canonicalAuthority: false, mode: apply ? 'APPLY' : 'REHEARSE',
      appliedAt, workboardGeneratedAt: source.generatedAt, workboardSha256: source.checksum, preImage,
    }, null, 2), { flag: 'wx' });
    const updated = await client.query(
      `UPDATE kanban_tasks SET status = 'completed', lane = 'done', updated_at = $2, completed_at = $2 WHERE task_id = ANY($1)`, [ids, appliedAt]);
    if (updated.rowCount !== ids.length) throw new Error(`KANBAN_SYNC_COUNT_MISMATCH:${updated.rowCount}/${ids.length}`);
    const base = { workboardSha256: source.checksum, verified: false };
    await addEvents(client, ids, 'source_checkbox_closed', base);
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
