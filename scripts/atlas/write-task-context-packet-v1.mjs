#!/usr/bin/env node
/**
 * Writes task context packets into ace_context_packets (upsert on task_id + context_hash).
 *
 *   node scripts/atlas/write-task-context-packet-v1.mjs <task_id>|--declared [--recommend] [--openspec] [--rehearse|--apply]
 *     [--mentioned=<proposals.jsonl>]  for tasks that declare no files; with --declared it also adds those tasks.
 *
 * Default is a dry run: builds packets, writes nothing. --rehearse upserts twice, then ROLLBACK.
 * --apply commits and saves a receipt with the pre-image. --declared = every open task whose wfu comment
 * declares params, reads or writes. --change=<change> with --proposal=<.tmp/out.ndjson> --related= --tasks=<all-tasks.json>
 * --vectors=<task-vectors.ndjson> [--workboard=<report.json>] writes one proposal-only packet per open task of that change and never writes the database.
 * --from=<report.json> stores recommendations already reviewed in an earlier run
 * (only if the request is unchanged; --withhold=<id,..> stores those packets without one).
 * --related=<task-related.ndjson> adds sequenceId, summary, stated dependencies and related tasks to the row. --recommend asks the DSPy recommendation signature (llama-server :8090).
 * --recommend uses request v2: files, symbols and gates resolved from the task text, its tasks.md section as context, and a
 * RECOMMEND or ABSTAIN decision checked in code. --recipe=v1 keeps the earlier request, as does any run without --recommend;
 * --propose-create (off by default, policy not yet decided) lets code propose creating an item it confirmed is missing.
 * --from follows the recipe of the reviewed report.
 * Packets and recommendations are proposals: not an admitted ContextManifest, tuples unreviewed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import {
  acceptanceCommandProblem, acceptanceCommands, asksPersonToDecide, buildTaskContextPacket, decisionMarkers, loadTask, mentionedReads, missingImplementation, npmScripts, openSpecContext, readExcerpts, readProposals,
  repoIndex, resolveTaskText, sectionContext, statedGates, taskDoneState, taskKeywords, verifyExcerpts, EXCERPT_RECIPE_REVISION,
} from './build-task-context-packet-v1.mjs';
import { sha256, stripWfuComment, taskBlock } from './lib/wfu-metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_EXTRACTOR_TUPLES = 64;
export const PROMPT_TOKEN_BUDGET = 4096;
const LLAMA = process.env.LLAMA_SERVER_URL ?? 'http://127.0.0.1:8090';

/** Tasks that carry something to stitch: an open task declaring params, reads or writes. */
export function declaredTaskIds(workboard) {
  return workboard.taskInventory
    .filter((t) => t.state === 'OPEN' && t.stableKey &&
      (Object.keys(t.declared?.params ?? {}).length || t.declared?.reads?.length || t.declared?.writes?.length))
    .map((t) => t.stableKey);
}

/** Open tasks that get files only from the proposals. */
export function mentionedTaskIds(root, workboard, proposals) {
  const files = new Map();
  const load = (p) => files.get(p) ?? files.set(p, readFileSync(path.resolve(root, p), 'utf8').split(/\r?\n/)).get(p);
  const sources = new Set(proposals.map((p) => p.source));
  return workboard.taskInventory
    .filter((t) => t.state === 'OPEN' && t.stableKey && sources.has(t.source) && mentionedReads(proposals, t, load(t.source)).length)
    .map((t) => t.stableKey);
}

/** Extractor-derived rows for the task's files. No source revision, so never marked reviewed. */
export async function extractorTuples(client, paths) {
  const refs = [...new Set(paths.flatMap((p) => [p, p.toLowerCase()]))];
  if (!refs.length) return [];
  const { rows } = await client.query(
    `SELECT DISTINCT ON (source_ref, predicate, object_id) source_ref, predicate, object_id, confidence
       FROM feature_ontology_tuples WHERE source_ref = ANY($1) AND valid_to IS NULL
      ORDER BY source_ref, predicate, object_id, confidence DESC LIMIT $2`,
    [refs, MAX_EXTRACTOR_TUPLES],
  );
  return rows.map((r) => ({
    subject: r.source_ref, predicate: r.predicate, object: r.object_id,
    reviewed: false, basis: 'feature_ontology_tuples', confidence: r.confidence,
  }));
}

/** A declared name that is not a file but is a public table: live column list and counts, never row contents. */
export async function tableEvidence(client, names) {
  const out = [];
  for (const name of names.filter((n) => /^[a-z_][a-z0-9_]{2,62}$/.test(n))) {
    const { rows: columns } = await client.query(
      `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1
        ORDER BY ordinal_position`, [name]);
    if (!columns.length) continue;
    const lines = [`table public.${name} (live database catalog)`, ...columns.map((c) => `column ${c.column_name} ${c.data_type}`)];
    // name passed the identifier pattern above and exists in the catalog
    lines.push(`row count ${(await client.query(`SELECT count(*)::int n FROM public."${name}"`)).rows[0].n}`);
    if (columns.some((c) => c.column_name === 'event_type')) {
      const { rows } = await client.query(`SELECT event_type, count(*)::int n FROM public."${name}" GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`);
      lines.push(...rows.map((r) => `event_type ${r.event_type}: ${r.n}`));
    }
    const text = lines.join('\n');
    const digest = sha256(text);
    out.push({
      path: `postgres:public.${name}`, sourceRef: `postgres:public.${name}`, declaredPath: name, sha256: digest,
      sourceRevision: digest, workspaceRevision: null, startLine: 1, endLine: lines.length, startByte: null, endByte: null,
      excerptSha256: digest, redactions: 0, section: 'live-catalog', qualification: 'LIVE_CATALOG_SNAPSHOT',
      recipeRevision: EXCERPT_RECIPE_REVISION, tokens: null, text,
    });
  }
  return out;
}

async function llama(route, body) {
  const response = await fetch(`${LLAMA}${route}`, {
    method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`LLAMA_${response.status}`);
  return response.json();
}

export const countTokens = async (content) => (await llama('/tokenize', { content, add_special: true })).tokens.length;

let renderer;
/** One Python process renders every prompt; replies come back one line each, in request order. */
function startRenderer() {
  const child = spawn('py', ['-3.13', path.join(ROOT, 'python/atlas_render_serve_v1.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const state = { child, waiting: [], stderr: '' };
  const fail = () => {
    if (renderer === state) renderer = undefined;
    for (const w of state.waiting.splice(0)) w.reject(new Error(`RENDER_FAILED:${state.stderr.trim().split('\n').pop()}`));
  };
  child.stderr.on('data', (chunk) => { state.stderr = (state.stderr + chunk).slice(-2000); });
  child.on('error', fail);
  child.on('close', fail);
  child.stdin.on('error', fail);
  createInterface({ input: child.stdout }).on('line', (line) => state.waiting.shift()?.resolve(line));
  return state;
}

export function closeRenderer() {
  renderer?.child.stdin.end();
  renderer = undefined;
}

export async function renderMessages(request, timeoutMs = 60_000) {
  const state = (renderer ??= startRenderer());
  let timer;
  const line = await new Promise((resolve, reject) => {
    state.waiting.push({ resolve, reject });
    // a late reply would be matched to the next request, so a timeout ends this process
    timer = setTimeout(() => { state.child.kill(); reject(new Error('RENDER_TIMEOUT')); closeRenderer(); }, timeoutMs);
    state.child.stdin.write(`${JSON.stringify(request)}\n`);
  }).finally(() => clearTimeout(timer));
  const reply = JSON.parse(line);
  if (reply.error) throw new Error(`RENDER_FAILED:${reply.error}`);
  return reply.messages;
}

/** Tokens of the prompt the DSPy adapter really sends, counted by the serving model. */
export async function promptTokens(request) {
  const messages = await renderMessages(request);
  return countTokens((await llama('/apply-template', { messages })).prompt);
}

/** Shrinks the excerpt budget until the rendered prompt fits. Unmeasured is reported as null, never assumed. */
export async function fitPacket(build, measure, limit = PROMPT_TOKEN_BUDGET) {
  for (const total of [12000, 9000, 7000, 5000, 3500, 2000, 800, 0]) {
    const built = build(total);
    if (!built.packet.recommendRequest) return { ...built, promptTokens: null, tokenStatus: 'NO_REQUEST' };
    let tokens;
    try { tokens = await measure(built.packet.recommendRequest); }
    catch (error) { return { ...built, promptTokens: null, tokenStatus: `UNMEASURED:${String(error.message).slice(0, 120)}` }; }
    if (tokens <= limit) return { ...built, promptTokens: tokens, tokenStatus: 'WITHIN_BUDGET' };
    if (total === 0) return { ...built, promptTokens: tokens, tokenStatus: 'OVER_BUDGET' };
  }
}

/** A reviewed recommendation is reused only for the exact request it answered; otherwise the row is not written. */
export function reviewedRecommendation(report, taskId, requestChecksum) {
  const found = report.packets.find((p) => p.taskId === taskId)?.recommendation;
  if (!found?.recommendation) throw new Error('NO_REVIEWED_RECOMMENDATION');
  if (found.contextManifestChecksum !== requestChecksum) throw new Error('REQUEST_CHANGED_SINCE_REVIEW');
  return found;
}

/**
 * File names and multi-digit numbers an answer states that nothing sent to the model contains. A hit means look
 * harder; no hit does not prove the answer is true.
 */
export function unsupportedClaims(output, request) {
  const evidence = JSON.stringify([request.taskContext, request.excerpts, request.allowedEvidenceRefs, request.allowedTargetCandidateIds]).toLowerCase();
  const said = `${output.recommendation} ${output.nextValidationStep}`.toLowerCase();
  const claims = said.match(/\b[\w-]+(?:\.[\w-]+)*\.(?:tsx?|mjs|cjs|py|jsonl?|md|sql)\b|\b\d{2,}\b/g) ?? [];
  return [...new Set(claims)].filter((claim) => !evidence.includes(claim));
}

export function recommend(request) {
  const run = spawnSync('py', ['-3.13', path.join(ROOT, 'python/parent_atlas_dspy_repair.py'), '--recommend-once'],
    { input: JSON.stringify(request), encoding: 'utf8', timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
  if (run.status !== 0) {
    const reason = (run.stderr || run.error?.message || 'UNKNOWN').trim().split('\n').pop();
    return { error: reason.slice(0, 300) };
  }
  return { output: JSON.parse(run.stdout.trim().split('\n').pop()) };
}

/**
 * Optional fields from a related-task file, used only when file, line and task hash all match the workboard.
 * They are stored beside the packet and never sent to the model. Related and nearby tasks are not dependencies.
 */
export function relatedFields(index, task) {
  const row = index.get(`${task.source}:${task.line}`);
  if (!row || row.taskHash !== task.blockHash) return null;
  return {
    sequenceId: row.sequenceId, taskSummary: row.summary, statedDependencies: row.statedDependencies,
    relatedTasks: row.related, nearbyTasks: row.nearby ?? [], relatedAreDependencies: false,
  };
}

export const readRelated = (file) => new Map(readFileSync(file, 'utf8').trim().split('\n')
  .map((l) => JSON.parse(l)).map((r) => [`${r.file}:${r.line}`, r]));

const WORD = /[A-Za-z][A-Za-z0-9_]{2,}/g;
const TOKEN_SOFT_CAP = 4096;
const SUMMARY_CAP_CHARS = 700;

/** Full 768-d cosine over the open tasks. Similar tasks are candidates, never dependencies. */
export function denseTopK(vectors, taskHash, k = 10) {
  const query = vectors.get(taskHash);
  if (!query) return null;
  const scored = [];
  for (const [hash, other] of vectors) {
    if (hash === taskHash) continue;
    let dot = 0;
    for (let i = 0; i < query.length; i += 1) dot += query[i] * other[i];
    scored.push({ taskHash: hash, cosine: Math.round(dot * 1e6) / 1e6 });
  }
  return scored.sort((a, b) => b.cosine - a.cosine || a.taskHash.localeCompare(b.taskHash)).slice(0, k);
}

export function unitVector(values) {
  if (values.length !== 768) throw new Error(`VECTOR_DIM_${values.length}`);
  const norm = Math.hypot(...values);
  if (!(norm > 0)) throw new Error('VECTOR_ZERO_NORM');
  return Float32Array.from(values, (x) => x / norm);
}

/** Highest BM25-weighted terms of one task against the task corpus. */
export function bm25Ranker(texts) {
  const terms = (t) => (t.match(WORD) ?? []).map((w) => w.toLowerCase());
  const df = new Map();
  let total = 0;
  for (const text of texts) {
    const all = terms(text);
    total += all.length;
    for (const term of new Set(all)) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const n = texts.length;
  const average = total / Math.max(1, n);
  return (text, limit = 12) => {
    const all = terms(text);
    const tf = new Map();
    for (const term of all) tf.set(term, (tf.get(term) ?? 0) + 1);
    const norm = 1.2 * (0.25 + (0.75 * all.length) / Math.max(1, average));
    return [...tf].filter(([term]) => (df.get(term) ?? 0) >= 2 && df.get(term) < n / 10)
      .map(([term, f]) => [term, Math.log(1 + (n - df.get(term) + 0.5) / (df.get(term) + 0.5)) * ((f * 2.2) / (f + norm))])
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([term]) => term);
  };
}

export const symbolNames = (text) => [...new Set([...text.matchAll(/`([A-Za-z_$][A-Za-z0-9_$]{3,})(?:\(\))?`/g)].map((m) => m[1]))];

/** A name is a reference only when the registry holds exactly one symbol for it. */
export async function uniqueSymbols(client, names) {
  if (!names.length) return [];
  const { rows } = await client.query(
    `SELECT canonical_name AS name, min(stable_symbol_id::text) AS "stableSymbolId", min(created_from_source_ref) AS "sourceRef",
            min(created_from_source_revision) AS "sourceRevision"
       FROM atlas_symbol_registry WHERE canonical_name = ANY($1) AND lower(status) = 'active'
      GROUP BY canonical_name HAVING count(*) = 1 ORDER BY canonical_name`, [names]);
  return rows;
}

/** Stated task ids become proposed dependencies only when the same file holds exactly one task with that id. */
export function statedDependencyHashes(allTasks, file, ids) {
  return ids.flatMap((id) => {
    const hits = allTasks.filter((t) => t.file === file && t.id === id);
    return hits.length === 1 ? [{ taskHash: hits[0].taskHash, statedId: id, evidence: 'TASK_TEXT' }] : [];
  });
}

export function proposalPacket({ packet, task, related, sourceRevision, candidates, dependencies, bm25Terms, files, symbols }) {
  const summary = related?.taskSummary ?? null;
  const obo = packet.tuples.filter((t) => t.basis === 'feature_ontology_tuples');
  return {
    schema: 'atlas.task-proposal-packet.v1',
    task_hash: packet.taskRevision,
    source_ref: task.source,
    source_line: task.line,
    source_revision: sourceRevision,
    workspace_revision: null,
    sequence_id: related?.sequenceId ?? null,
    task_intent: { action: task.text, summary, summary_reviewed: false, summary_possibly_truncated: (summary?.length ?? 0) >= SUMMARY_CAP_CHARS },
    evidence: { blockers: null, validation_status: 'NOT_VALIDATED', receipt_path: null },
    candidate_ids: candidates ?? [],
    proposed_dependency_ids: dependencies,
    signals: { keywords: packet.keywords, bm25_terms: bm25Terms, ast_cst_refs: { files, symbols }, obo_relations: obo },
    observed: {
      summary: Boolean(summary), eg2: candidates !== null, bm25: bm25Terms.length > 0,
      ast: files.length + symbols.length > 0, obo: obo.length > 0, dep: dependencies.length > 0,
    },
    dependency_verified: false, canonical_authority: false, dispatch_authorized: false, training_eligible: false,
  };
}

/** Read only. Nothing here writes to the database; output goes under .tmp/. */
async function writeProposals(client, { workboard, change, out, related, tasksFile, vectorsFile }) {
  const target = path.resolve(ROOT, out);
  if (!target.startsWith(path.join(ROOT, '.tmp') + path.sep)) throw new Error('PROPOSAL_OUTPUT_MUST_BE_UNDER_TMP');
  const allTasks = JSON.parse(readFileSync(path.resolve(ROOT, tasksFile)));
  const open = new Set(allTasks.filter((t) => t.open).map((t) => t.taskHash));
  const vectorBytes = readFileSync(path.resolve(ROOT, vectorsFile));
  const vectors = new Map(vectorBytes.toString('utf8').trim().split('\n').map((l) => JSON.parse(l))
    .filter((r) => open.has(r.taskHash)).map((r) => [r.taskHash, unitVector(r.v)]));
  const rank = bm25Ranker(allTasks.filter((t) => t.open).map((t) => t.text));
  const tasks = workboard.taskInventory.filter((t) => t.state === 'OPEN' && t.stableKey && t.source.endsWith(`changes/${change}/tasks.md`));
  if (!tasks.length) throw new Error(`NO_OPEN_TASKS_FOR_CHANGE:${change}`);
  const lines = [];
  const skipped = [];
  const observed = { summary: 0, eg2: 0, bm25: 0, ast: 0, obo: 0, dep: 0 };
  const tokens = [];
  const bytes = [];
  for (const item of tasks) {
    try {
      const loaded = loadTask(ROOT, workboard, item.stableKey);
      const declared = loaded.task.declared ?? {};
      const paths = [...(declared.reads ?? []), ...(declared.writes ?? [])];
      const packet = buildTaskContextPacket({ ...loaded, extraTuples: await extractorTuples(client, paths) });
      const row = related ? relatedFields(related, loaded.task) : null;
      const files = paths.filter((p) => existsSync(path.resolve(ROOT, p)) && statSync(path.resolve(ROOT, p)).isFile())
        .map((p) => ({ path: p, sha256: sha256(readFileSync(path.resolve(ROOT, p))) }));
      const proposal = proposalPacket({
        packet, task: loaded.task, related: row,
        sourceRevision: sha256(readFileSync(path.resolve(ROOT, loaded.task.source))),
        candidates: denseTopK(vectors, packet.taskRevision),
        dependencies: statedDependencyHashes(allTasks, loaded.task.source, row?.statedDependencies ?? []),
        bm25Terms: rank(loaded.task.text), files, symbols: await uniqueSymbols(client, symbolNames(loaded.task.text)),
      });
      const line = JSON.stringify(proposal);
      for (const key of Object.keys(observed)) if (proposal.observed[key]) observed[key] += 1;
      bytes.push(Buffer.byteLength(line));
      try { tokens.push(await countTokens(line)); } catch { /* serving model not reachable: tokens stay unmeasured */ }
      lines.push(line);
    } catch (error) {
      skipped.push({ taskId: item.stableKey, reason: String(error.message).slice(0, 200) });
    }
  }
  mkdirSync(path.dirname(target), { recursive: true });
  const body = `${lines.join('\n')}\n`;
  writeFileSync(target, body, { flag: 'wx' });
  return {
    mode: 'proposal', change, out, openTasks: tasks.length, packets: lines.length, skipped, observed,
    bytes: { max: Math.max(0, ...bytes), total: bytes.reduce((a, b) => a + b, 0) },
    tokens: { measured: tokens.length, max: tokens.length ? Math.max(...tokens) : null, overSoftCap: tokens.filter((t) => t > TOKEN_SOFT_CAP).length },
    outputSha256: sha256(body), vectorsSha256: sha256(vectorBytes), databaseWrites: 0,
  };
}

/**
 * Builds one task's packet, excerpts and measured prompt. `v2` ({repo, scripts}) adds what the task text itself resolves
 * to; without it the result is what stored rows were built from. Reads only.
 */
export async function prepareTask(client, { root, loaded, mentioned = [], openspec = false, substitutes = {}, v2 = null, measure = promptTokens }) {
  const { task, lines } = loaded;
  const id = task.stableKey;
  const declared = task.declared ?? {};
  const base = [...(declared.reads ?? []), ...(declared.writes ?? []), ...mentioned];
  const extraTuples = await extractorTuples(client, base);
  const block = taskBlock(lines, task.line - 1).join('\n');
  let resolution = null;
  let files = base;
  if (v2) {
    const found = resolveTaskText(v2.repo, stripWfuComment(block));
    // The declared scope always wins: resolved files are read only when the task declares none.
    if (!declared.reads && !declared.writes) files = [...new Set([...mentioned, ...found.files.map((f) => f.path)])];
    resolution = {
      ...found, gates: statedGates(lines, block), exists: (p) => v2.repo.tracked.has(p) || existsSync(path.resolve(root, p)),
      commands: acceptanceCommands(v2.repo, v2.scripts, files.filter((f) => v2.repo.tracked.has(f))),
    };
  }
  const focus = Object.fromEntries((resolution?.symbols ?? []).map((s) => [s.path, s.line]).reverse());
  const keywords = taskKeywords({ text: task.text, params: declared.params ?? {}, paths: base });
  const recordKey = `${id.split('#')[0]}:${task.line}`;
  const tables = await tableEvidence(client, readExcerpts(root, base, keywords, { total: 0, substitutes }).omitted
    .filter((o) => o.reason === 'NOT_FOUND').map((o) => o.path));
  const reserved = tables.reduce((sum, t) => sum + t.text.length, 0);
  const fitted = await fitPacket((total) => {
    // --openspec takes a quarter of the excerpt budget at most, so the task's own files keep the rest.
    const spec = openspec || v2 ? openSpecContext(root, task, lines, keywords, { total: Math.min(v2 ? 1500 : 3000, Math.floor(total / 4)) }) : null;
    const near = v2 && total ? sectionContext(root, task, lines, total < 3500 ? { before: 300, after: 900 } : {}) : [];
    const specs = [...near, ...(spec?.excerpts ?? [])];
    const used = specs.reduce((sum, e) => sum + e.text.length, 0);
    const read = readExcerpts(root, files, keywords, { total: Math.max(0, total - reserved - used), recordKey, substitutes, taskKey: id, focus });
    const all = [...[...(total ? tables : []), ...read.excerpts].slice(0, 8 - specs.length), ...specs];
    return { packet: buildTaskContextPacket({ ...loaded, extraTuples, excerpts: all, mentioned, openspec: spec, resolution }), excerpts: all,
      omitted: [...read.omitted.filter((o) => !tables.some((t) => t.declaredPath === o.path)), ...(spec?.omitted ?? [])] };
  // v2 keeps room for the one retry instruction.
  }, measure, v2 ? PROMPT_TOKEN_BUDGET - RETRY_TOKENS : PROMPT_TOKEN_BUDGET);
  return { ...fitted, extraTuples, resolution, block };
}

const RETRY_TOKENS = 140;
const RETRY = 'second request: the first answer abstained, but neither the task nor its neighbours ask for a person\'s decision. ' +
  'Name the smallest read-only check or test run that moves this task forward, with an owner from allowed_targets and a command from ' +
  'acceptance_candidates. If neighbouring entries show the work is finished, the step is to run their test and then reconcile this entry; that needs no person. ' +
  'Never repeat finished work. ABSTAIN only if no such step exists.';

/**
 * The decision for one prepared v2 task. Code abstains before any model call when the task is done, blocked, a person's
 * choice or has no file evidence, and again afterwards when the owner, a target or the acceptance command does not check
 * out. A model abstention without a quoted decision marker gets one retry. Every result says what was found and searched.
 */
export function decideTask({ task, packet, excerpts, tokenStatus, resolution, block }, { repo, scripts, ask = recommend, proposeCreate = false }) {
  const request = packet.recommendRequest;
  const blockers = resolution.gates.map((g) => `${g.id} ${g.state}`);
  const markers = decisionMarkers(task, block, excerpts.filter((e) => e.qualification === 'TASK_SECTION_NEIGHBOURS'));
  const found = {
    files: resolution.files.map((f) => f.path), symbols: resolution.symbols.map((s) => `${s.name} ${s.path}:${s.line}`), blockers,
    unresolved: resolution.ambiguities.map((a) => `${a.kind} ${a.name}: ${a.matches === null ? 'not searched' : `${a.matches} matches`}`),
    decisionMarkers: markers,
    searched: ['tracked file paths', 'definitions in tracked code files', ...excerpts.map((e) => `${e.path}#L${e.startLine}-L${e.endLine}`)],
  };
  const base = {
    schema: 'atlas.task-decision.v1', authority: 'PROPOSAL_ONLY', taskId: packet.taskId, contextManifestChecksum: request?.contextManifestChecksum ?? null,
    abstainReason: null, recommendation: null, nextValidationStep: null, blockers, ownerFile: null, acceptanceCommand: null,
    targetCandidates: [], evidenceRefs: [], decidedBy: 'CODE', rejectedOutput: null, found,
  };
  const abstain = (abstainReason, extra = {}) => ({ ...base, decision: 'ABSTAIN', abstainReason, ...extra });
  const done = taskDoneState(task, block);
  if (done) return abstain(`TASK_ALREADY_${done}`);
  if (blockers.length) return abstain('BLOCKED_BY_STATED_GATE');
  if (asksPersonToDecide(block)) return abstain('PERSON_DECISION_REQUIRED');
  if (!request || !taskEvidence(excerpts).length) {
    const reason = request ? 'NO_FILE_EVIDENCE' : packet.recommendRequestOmitted;
    const missing = proposeCreate && reason === 'NO_FILE_EVIDENCE' && !markers.some((m) => m.inTask) ? missingImplementation(repo, block, resolution.ambiguities) : null;
    if (!missing) return abstain(reason);
    if (!missing.place || !resolution.exists(missing.place)) return abstain('MISSING_IMPLEMENTATION_NO_EXISTING_PLACE', { found: { ...found, searched: [...found.searched, ...missing.searches] } });
    const near = missing.nearMatches.map((m) => m.path);
    return {
      ...base, decision: 'PROPOSE_CREATE', place: missing.place, nearMatchOwners: missing.nearMatches,
      recommendation: `${missing.name} has no definition and no mention in tracked code. First read the near-match owners (${near.join(', ')}): ` +
        `if one already covers this, extend it instead, because a second owner is not allowed. Otherwise propose ${missing.name} in ${missing.place}/.`,
      nextValidationStep: `Record which near match was ruled out and why, then add a focused test for ${missing.name} beside it. No acceptance test exists yet.`,
      targetCandidates: near, evidenceRefs: [packet.sourceRef], found: { ...found, searched: [...found.searched, ...missing.searches] },
    };
  }
  if (tokenStatus !== 'WITHIN_BUDGET') return abstain(tokenStatus);
  let { output, error } = ask(request);
  let retry = null;
  if (output?.decision === 'ABSTAIN' && !output.rejectedOutput && !markers.length) {
    const { contextManifestChecksum, ...body } = request;
    const again = { ...body, taskContext: `${request.taskContext}\n${RETRY}` };
    const second = { ...again, contextManifestChecksum: sha256(JSON.stringify(again)) };
    retry = { firstAbstainReason: output.abstainReason, requestChecksum: second.contextManifestChecksum };
    ({ output, error } = ask(second));
  }
  if (!output) return abstain(`RECOMMENDER_FAILED: ${error}`, { retry });
  // The stored answer stays bound to the packet's own request; the retry request is recorded beside it.
  const kept = { ...output, contextManifestChecksum: request.contextManifestChecksum, found, retry };
  if (output.decision !== 'RECOMMEND') return { ...kept, decidedBy: output.rejectedOutput ? 'CODE' : 'MODEL' };
  const gone = [output.ownerFile, ...output.targetCandidates].find((p) => !resolution.exists(p));
  const problem = gone ? `TARGET_NOT_FOUND:${gone}` : acceptanceCommandProblem(repo, scripts, output.acceptanceCommand);
  if (problem) return abstain(problem, { promptRevision: output.promptRevision, blockers: output.blockers, rejectedOutput: output, retry });
  return { ...kept, decidedBy: 'MODEL', unsupportedClaims: unsupportedClaims(output, request) };
}

/** Change-level proposal and spec text is background; only the task's own files count as evidence. */
export const taskEvidence = (excerpts) => excerpts.filter((e) => e.section !== 'openspec');

export function toRow(packet, recommendation, decision) {
  const context = {
    schema: packet.schema, canonicalAuthority: false, sourceRef: packet.sourceRef,
    reads: packet.reads, writes: packet.writes, excerpts: packet.excerpts,
    ...(packet.mentionedReads ? { readsBasis: packet.readsBasis, mentionedReads: packet.mentionedReads } : {}),
    evidenceStatus: taskEvidence(packet.excerpts).length ? 'EXCERPTS_VERIFIED_UNADMITTED_WORKSPACE' : 'ABSTAIN_NO_EVIDENCE',
    promptTokens: packet.promptTokens ?? null,
    recommendRequestChecksum: packet.recommendRequest?.contextManifestChecksum ?? null,
  };
  if (recommendation) context.recommendation = recommendation;
  // An abstention is never stored as a recommendation, so existing readers cannot take it for one.
  if (decision) context.recommendDecision = { decision: decision.decision, abstainReason: decision.abstainReason, blockers: decision.blockers, decidedBy: decision.decidedBy, found: decision.found ?? null };
  if (packet.taskTextResolution) context.taskTextResolution = packet.taskTextResolution;
  if (packet.openspec) context.openspec = packet.openspec;
  if (packet.related) Object.assign(context, packet.related);
  return [packet.taskId, packet.taskRevision, packet.contextChecksum, packet.dspyRequest?.query ?? packet.recommendRequest?.query ?? '',
    JSON.stringify(context), JSON.stringify(packet.params), packet.keywords, JSON.stringify(packet.tuples)];
}

// A recommendation stays current only while the request it answered is unchanged. Every replaced one is appended to
// recommendationHistory (seeded from the older single staleRecommendation slot), so none is dropped.
const SAME = `a.context_json->>'recommendRequestChecksum' IS NOT DISTINCT FROM EXCLUDED.context_json->>'recommendRequestChecksum'`;
const HISTORY = `(COALESCE(a.context_json->'recommendationHistory',
      CASE WHEN a.context_json ? 'staleRecommendation' THEN jsonb_build_array(a.context_json->'staleRecommendation') ELSE '[]'::jsonb END)
    || CASE WHEN a.context_json ? 'recommendation' AND (NOT (${SAME}) OR
         (EXCLUDED.context_json ? 'recommendation' AND EXCLUDED.context_json->'recommendation' IS DISTINCT FROM a.context_json->'recommendation'))
       THEN jsonb_build_array(a.context_json->'recommendation') ELSE '[]'::jsonb END)`;
export const UPSERT = `
INSERT INTO ace_context_packets AS a (task_id, task_revision, context_hash, query, context_json, fields, keywords, tuples, model)
VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::text[], $8::jsonb, 'none')
ON CONFLICT (task_id, context_hash) WHERE task_id IS NOT NULL DO UPDATE SET
  task_revision = EXCLUDED.task_revision, query = EXCLUDED.query, fields = EXCLUDED.fields,
  keywords = EXCLUDED.keywords, tuples = EXCLUDED.tuples,
  context_json = CASE WHEN ${SAME} THEN a.context_json ELSE a.context_json - 'recommendation' END
    || EXCLUDED.context_json || jsonb_build_object('recommendationHistory', ${HISTORY})
RETURNING id, (xmax = 0) AS inserted`;

async function main(args) {
  const rehearse = args.includes('--rehearse');
  const apply = args.includes('--apply') && !rehearse;
  const taskArg = args.find((a) => !a.startsWith('--'));
  const proposalOut = args.find((a) => a.startsWith('--proposal='))?.slice('--proposal='.length);
  if (proposalOut) {
    if (apply || rehearse) throw new Error('PROPOSAL_MODE_NEVER_WRITES_THE_DATABASE');
    const flag = (name) => {
      const found = args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
      if (!found) throw new Error(`MISSING_--${name}`);
      return found;
    };
    const options = {
      workboard: JSON.parse(readFileSync(path.resolve(ROOT, args.find((a) => a.startsWith('--workboard='))?.slice('--workboard='.length) ?? 'docs/reports/openspec-workboard-v1.json'))),
      change: flag('change'), out: proposalOut, related: readRelated(path.resolve(ROOT, flag('related'))),
      tasksFile: flag('tasks'), vectorsFile: flag('vectors'),
    };
    const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, options: '-c default_transaction_read_only=on' });
    const client = await pool.connect();
    try { console.log(JSON.stringify(await writeProposals(client, options), null, 2)); }
    finally { client.release(); await pool.end(); }
    return;
  }
  if (!taskArg && !args.includes('--declared')) throw new Error('usage: <task_id>|--declared [--recommend] [--rehearse|--apply]');
  const value = (flag) => args.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1);
  const reviewed = value('--from') ? JSON.parse(readFileSync(path.resolve(ROOT, value('--from')))) : null;
  // --substitute=<declared path>=<newer path>: read the newer report in place of the declared one.
  const substitutes = Object.fromEntries(args.filter((a) => a.startsWith('--substitute=')).map((a) => a.slice('--substitute='.length).split('=')));
  const related = value('--related') ? readRelated(path.resolve(ROOT, value('--related'))) : null;
  const withheld = new Set((value('--withhold') ?? '').split(',').filter(Boolean));
  if (reviewed && args.includes('--recommend')) throw new Error('USE_EITHER_FROM_OR_RECOMMEND');
  // A changed request changes its checksum, so v2 is used only where it is asked for or where a reviewed v2 answer came from.
  const reviewedV2 = reviewed?.packets.some((p) => p.recommendation?.schema === 'atlas.dspy-recommend-output.v2');
  const recipe = value('--recipe') ?? (args.includes('--recommend') || reviewedV2 ? 'v2' : 'v1');
  if (!['v1', 'v2'].includes(recipe)) throw new Error('UNKNOWN_RECIPE');
  const v2 = recipe === 'v2' ? { repo: repoIndex(ROOT), scripts: npmScripts(ROOT), proposeCreate: args.includes('--propose-create') } : null;
  const workboard = JSON.parse(readFileSync(path.join(ROOT, 'docs/reports/openspec-workboard-v1.json')));
  const proposals = value('--mentioned') ? readProposals(path.resolve(ROOT, value('--mentioned'))) : [];
  const ids = taskArg ? [taskArg] : [...new Set([...declaredTaskIds(workboard), ...mentionedTaskIds(ROOT, workboard, proposals)])];
  const started = Date.now();

  const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1 });
  const client = await pool.connect();
  const report = { mode: apply ? 'apply' : rehearse ? 'rehearse' : 'dry-run', tasks: ids.length, packets: [], skipped: [] };
  const rows = [];
  try {
    for (const id of ids) {
      try {
        const loaded = loadTask(ROOT, workboard, id);
        const mentioned = mentionedReads(proposals, loaded.task, loaded.lines);
        const prepared = await prepareTask(client, { root: ROOT, loaded, mentioned, openspec: args.includes('--openspec'), substitutes, v2 });
        const { packet, excerpts, omitted, extraTuples, promptTokens: measured, tokenStatus } = prepared;
        const stale = verifyExcerpts(ROOT, excerpts);
        if (stale.length) throw new Error(`EXCERPT_CHANGED_DURING_BUILD:${stale[0].path}`);
        if (measured !== null) {
          for (const [i, e] of excerpts.entries()) packet.excerpts[i].tokens = await countTokens(e.text);
          packet.promptTokens = measured;
        }
        const summary = {
          taskId: id, contextHash: packet.contextChecksum, fields: Object.keys(packet.params).length,
          keywords: packet.keywords.length, tuples: packet.tuples.length, extractorTuples: extraTuples.length,
          readsBasis: packet.readsBasis ?? 'DECLARED_WFU',
          excerpts: packet.excerpts.map((e) => `${e.path}#L${e.startLine}-L${e.endLine} ${e.qualification}${e.redactions ? ` redacted=${e.redactions}` : ''}`),
          excerptsOmitted: omitted, promptTokens: measured, tokenStatus,
        };
        let recommendation;
        let decision;
        if (args.includes('--recommend') && v2) {
          decision = decideTask({ task: loaded.task, ...prepared }, v2);
          if (decision.decision === 'RECOMMEND') recommendation = decision;
          summary.recommendation = decision;
        } else if (args.includes('--recommend')) {
          if (!packet.recommendRequest) summary.recommendation = { omitted: packet.recommendRequestOmitted };
          else if (!taskEvidence(excerpts).length) summary.recommendation = { omitted: 'ABSTAIN_NO_EVIDENCE' };
          else if (tokenStatus !== 'WITHIN_BUDGET') summary.recommendation = { omitted: tokenStatus };
          else {
            const result = recommend(packet.recommendRequest);
            recommendation = result.output;
            summary.recommendation = result.output ?? { error: result.error };
            if (result.output) summary.unsupportedClaims = unsupportedClaims(result.output, packet.recommendRequest);
          }
        }
        if (reviewed) {
          if (withheld.has(id)) summary.recommendation = { omitted: 'WITHHELD_AFTER_REVIEW' };
          else {
            recommendation = reviewedRecommendation(reviewed, id, packet.recommendRequest?.contextManifestChecksum);
            summary.recommendation = { reusedFromReview: true };
          }
        }
        if (related) {
          packet.related = relatedFields(related, loaded.task);
          summary.related = packet.related
            ? { sequenceId: packet.related.sequenceId, related: packet.related.relatedTasks.length, nearby: packet.related.nearbyTasks.length, summary: Boolean(packet.related.taskSummary) }
            : { omitted: 'NO_MATCHING_TASK_HASH' };
        }
        report.packets.push(summary);
        rows.push(toRow(packet, recommendation, decision));
      } catch (error) {
        report.skipped.push({ taskId: id, reason: String(error.message).slice(0, 200) });
      }
    }

    if ((rehearse || apply) && rows.length) {
      const preImage = (await client.query('SELECT * FROM ace_context_packets WHERE task_id = ANY($1)', [rows.map((r) => r[0])])).rows;
      await client.query('BEGIN');
      try {
        const count = async () => Number((await client.query('SELECT count(*) FROM ace_context_packets')).rows[0].count);
        const before = await count();
        const written = [];
        for (const row of rows) written.push((await client.query(UPSERT, row)).rows[0]);
        const afterFirst = await count();
        for (const row of rows) await client.query(UPSERT, row);
        const afterSecond = await count();
        report.write = { before, afterFirst, inserted: written.filter((w) => w.inserted).length, idempotent: afterFirst === afterSecond };
        if (!report.write.idempotent) throw new Error('UPSERT_NOT_IDEMPOTENT');
        await client.query(apply ? 'COMMIT' : 'ROLLBACK');
        report.write.committed = apply;
        if (apply) {
          const dir = path.join(ROOT, '.tmp/atlas');
          mkdirSync(dir, { recursive: true });
          const receipt = path.join(dir, `task-context-packets-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
          writeFileSync(receipt, JSON.stringify({ report, written, preImage }, null, 2), { flag: 'wx' });
          report.receipt = path.relative(ROOT, receipt).replace(/\\/g, '/');
        }
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    closeRenderer();
    client.release();
    await pool.end();
  }
  report.elapsedMs = Date.now() - started;
  console.log(JSON.stringify(report, null, 2));
  if (report.skipped.length) process.exitCode = 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
