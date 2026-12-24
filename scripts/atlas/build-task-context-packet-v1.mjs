#!/usr/bin/env node
/**
 * Read-only. Builds one task's context packet from the OpenSpec workboard, including the `p.name=value`
 * parameters declared in its `wfu:` comment, keywords, unreviewed tuples, and two DSPy requests
 * (atlas.dspy-repair-request.v1 and atlas.dspy-recommend-request.v1).
 * Nothing is written and nothing is sent to a model. The packet is not an admitted ContextManifest.
 *
 *   node scripts/atlas/build-task-context-packet-v1.mjs <task_id> [--mentioned=<proposals.jsonl>]
 *
 * --mentioned supplies files named in the task text, for tasks that declare no reads or writes. They are marked
 * MENTIONED_IN_TASK_TEXT, never treated as declared, and declared reads or writes always win.
 *
 * Run build-openspec-workboard-v1.mjs first so the workboard matches tasks.md.
 */
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWfu, sha256, stripWfuComment, taskBlock, WFU_ID } from './lib/wfu-metadata.mjs';

const STOPWORDS = new Set(('a an and any are as at be been but by can do done for from has have if in into is it its ' +
  'must no not of on only or per run should so task than that the their them then there these this to ' +
  'under until use was when where which with without').split(' '));

/** Deterministic keywords: parameter values and file names first, then title words. No model. */
export function taskKeywords({ text, params, paths }, limit = 32) {
  const words = (value) => String(value).toLowerCase().match(/[a-z][a-z0-9_.-]{2,}/g) ?? [];
  const all = [
    ...Object.values(params).flatMap(words),
    ...paths.flatMap((p) => words(p.split('/').pop())),
    ...words(stripWfuComment(text)),
  ].map((w) => w.replace(/[._-]+$/, ''));
  return [...new Set(all.filter((w) => w.length > 2 && !STOPWORDS.has(w)))].slice(0, limit);
}

/** Facts the author declared in the task's own wfu comment. Declared is not reviewed. */
export function declaredTuples({ taskId, params, reads, writes }) {
  const row = (predicate, object) => ({ subject: taskId, predicate, object, reviewed: false, basis: 'DECLARED_WFU' });
  return [
    ...reads.map((p) => row('reads', p)),
    ...writes.map((p) => row('writes', p)),
    ...Object.keys(params).sort().map((name) => row(`param:${name}`, params[name])),
  ];
}

// Excerpts are sent to the model, so credential-looking files are never read.
const SECRET_PATH = /(^|\/)(\.env[^/]*|\.secrets?|[^/]*\.(pem|key|pfx|p12)|[^/]*(secret|credential|password)[^/]*)(\/|$)/i;
const WINDOW = 60;
const MAX_FILE = 2_000_000;
const MAX_RECORD_FILE = 16_000_000;
export const EXCERPT_RECIPE_REVISION = 'atlas.task-excerpt.v2:window60-keyword|json-record|dir3-content|redact1';

// A second line of defence behind the path filter: credential-shaped content never leaves the file.
const SECRET_CONTENT = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\b(sk|ghp|gho|github_pat|xox[abpr])[-_][A-Za-z0-9_-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /(?<=\bBearer\s+)[A-Za-z0-9._~+/-]{16,}=*/g,
  /(?<=:\/\/[^\s/:@'"]+:)[^\s@'"]+(?=@)/g,
  /(?<=\b[\w-]*(password|passwd|secret|api[_-]?key|access[_-]?key|token)["']?\s*[:=]\s*["'])[^"'\n]{6,}(?=["'])/gi,
  /(?<=^\s*[A-Z0-9_]*(PASSWORD|SECRET|API_KEY|TOKEN)\s*=\s*)[^\s"'$]{6,}/gm,
];

export function redactSecrets(text) {
  let count = 0;
  let out = text;
  for (const pattern of SECRET_CONTENT) out = out.replace(pattern, () => { count += 1; return '[REDACTED]'; });
  return { text: out, redactions: count };
}

/** Byte span of the JSON value for `"key":`, matched on the original bytes. Null if absent. */
function jsonValueSpan(bytes, key, from) {
  const needle = Buffer.from(`${JSON.stringify(key)}:`);
  const at = bytes.indexOf(needle, from);
  if (at < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = at + needle.length; i < bytes.length; i += 1) {
    const c = bytes[i];
    if (inString) { if (c === 92) i += 1; else if (c === 34) inString = false; continue; }
    if (c === 34) inString = true;
    else if (c === 123 || c === 91) depth += 1;
    else if (c === 125 || c === 93) { depth -= 1; if (depth === 0) return { start: at, end: i + 1 }; }
  }
  return null;
}

const lineOf = (bytes, offset) => {
  let line = 1;
  for (let i = bytes.indexOf(10); i >= 0 && i < offset; i = bytes.indexOf(10, i + 1)) line += 1;
  return line;
};

/** Whole lines of bytes[start, end) that fit the character budget, as an exact byte span. */
function takeLines(bytes, start, end, budget, maxLines = Infinity) {
  let cursor = start;
  let stop = start;
  let size = 0;
  for (let n = 0; n < maxLines && cursor < end; n += 1) {
    let next = bytes.indexOf(10, cursor);
    if (next < 0 || next >= end) next = end;
    const lineEnd = next > cursor && bytes[next - 1] === 13 ? next - 1 : next;
    const length = bytes.toString('utf8', cursor, lineEnd).length + 1;
    if (size + length > budget) break;
    size += length;
    stop = lineEnd;
    cursor = next + 1;
  }
  return { start, end: stop };
}

function bestWindow(bytes, keywords) {
  const starts = [0];
  for (let i = bytes.indexOf(10); i >= 0; i = bytes.indexOf(10, i + 1)) starts.push(i + 1);
  let best = { start: 0, score: -1 };
  for (let line = 0; line < starts.length; line += WINDOW / 2) {
    const chunk = bytes.toString('utf8', starts[line], starts[line + WINDOW] ?? bytes.length).toLowerCase();
    const score = keywords.filter((k) => chunk.includes(k)).length;
    if (score > best.score) best = { start: starts[line], score };
  }
  return best.start;
}

/** Files under a declared directory: bounded, sorted, no symlinks, most keywords in name or content first. */
function listDirectory(dir, keywords, { depth = 3, scan = 400, take = 3 } = {}) {
  const found = [];
  let truncated = false;
  const walk = (current, level) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      if (found.length >= scan) { truncated = true; return; }
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { if (level < depth) walk(full, level + 1); else truncated = true; }
      else if (entry.isFile()) found.push(full);
    }
  };
  walk(dir, 1);
  // Credential-looking and large files are ranked by name only, so ranking never reads them.
  const score = (file) => {
    const name = path.relative(dir, file).replace(/\\/g, '/').toLowerCase();
    const body = !SECRET_PATH.test(name) && statSync(file).size <= 200_000 ? readFileSync(file, 'utf8').toLowerCase() : '';
    return 2 * keywords.filter((k) => name.includes(k)).length + keywords.filter((k) => body.includes(k)).length;
  };
  const scores = new Map(found.map((f) => [f, score(f)]));
  return { files: found.sort((x, y) => scores.get(y) - scores.get(x) || x.localeCompare(y)).slice(0, take), total: found.length, truncated };
}

/**
 * Bounded evidence from declared files: exact byte spans, file and span digests, content redaction.
 * Anything not read is reported. `recordKey` selects one record of an oversized JSON report.
 * `substitutes` reads a newer file in place of a declared one; its records are keyed by `taskKey`.
 * The workspace revision is not admitted here, so it stays null.
 */
export function readExcerpts(root, paths, keywords, { perFile = 3000, total = 12000, recordKey = null, substitutes = {}, taskKey = null } = {}) {
  const excerpts = [];
  const omitted = [];
  let used = 0;
  const base = realpathSync(root);
  const queue = [...new Set(paths)].map((ref) => ({ ref: substitutes[ref] ?? ref, declared: ref }));
  while (queue.length) {
    const { ref, declared } = queue.shift();
    const skip = (reason) => omitted.push({ path: ref, reason });
    let file;
    try {
      file = realpathSync(path.resolve(base, ref));
    } catch { skip('NOT_FOUND'); continue; }
    const relative = path.relative(base, file).replace(/\\/g, '/');
    if (relative.startsWith('..') || path.isAbsolute(relative)) { skip('OUTSIDE_REPOSITORY'); continue; }
    if (SECRET_PATH.test(relative) || SECRET_PATH.test(ref)) { skip('SECRET_PATH'); continue; }
    const stat = statSync(file);
    if (stat.isDirectory() && ref === declared) {
      const listed = listDirectory(file, keywords);
      omitted.push({ path: ref, reason: listed.total ? 'DIRECTORY_EXPANDED' : 'EMPTY_DIRECTORY', files: listed.total, read: listed.files.length, truncated: listed.truncated });
      queue.push(...listed.files.map((f) => ({ ref: path.relative(base, f).replace(/\\/g, '/'), declared })));
      continue;
    }
    if (!stat.isFile()) { skip('NOT_A_FILE'); continue; }
    const oversized = stat.size > MAX_FILE;
    if (oversized && !(relative.endsWith('.json') && stat.size <= MAX_RECORD_FILE)) { skip('TOO_LARGE'); continue; }
    const bytes = readFileSync(file);
    if (bytes.includes(0)) { skip('BINARY'); continue; }
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { skip('NOT_UTF8'); continue; }
    const budget = Math.min(perFile, total - used);
    if (budget < 200 || excerpts.length >= 8) { skip('BUDGET'); continue; }

    let span;
    let section;
    let qualification = 'CURRENT_BYTES_DECLARED_SCOPE';
    if (oversized) {
      const tasks = bytes.indexOf('"tasks":');
      const substituted = ref !== declared && substitutes[declared] === ref;
      const key = substituted ? taskKey : recordKey;
      const record = key && tasks >= 0 ? jsonValueSpan(bytes, key, tasks) : null;
      if (record) {
        span = takeLines(bytes, record.start, record.end, budget);
        if (span.end === span.start) span = { start: record.start, end: record.start + Math.min(budget, record.end - record.start) };
        section = `json:tasks[${JSON.stringify(key)}]`;
        // The report predates the current tasks.md, so a change:line key is not proof of the same task.
        qualification = substituted ? 'RECORD_MATCHED_BY_TASK_KEY' : 'RECORD_MATCHED_BY_LINE_UNVERIFIED';
      } else if (tasks > 0) {
        span = takeLines(bytes, 0, tasks, budget);
        section = 'json:report-header';
        qualification = 'NO_EXACT_RECORD_REPORT_HEADER_ONLY';
      } else { skip('TOO_LARGE'); continue; }
    } else {
      span = takeLines(bytes, bestWindow(bytes, keywords), bytes.length, budget, WINDOW);
      section = 'window';
    }
    const raw = bytes.subarray(span.start, span.end);
    const { text, redactions } = redactSecrets(raw.toString('utf8').replace(/\r\n/g, '\n'));
    if (!text.trim()) { skip('NO_TEXT_WITHIN_BUDGET'); continue; }
    used += text.length;
    const startLine = lineOf(bytes, span.start);
    const digest = sha256(bytes);
    excerpts.push({
      path: ref, sourceRef: relative, declaredPath: declared, sha256: digest, sourceRevision: digest, workspaceRevision: null,
      startLine, endLine: startLine + text.split('\n').length - 1, startByte: span.start, endByte: span.end,
      excerptSha256: sha256(raw), redactions, section, qualification, recipeRevision: EXCERPT_RECIPE_REVISION, tokens: null, text,
    });
  }
  return { excerpts, omitted };
}

/** Re-reads each file excerpt and returns the ones whose file or span digest no longer matches. */
export function verifyExcerpts(root, excerpts) {
  return excerpts.filter((e) => e.startByte !== undefined && e.startByte !== null).flatMap((e) => {
    const bytes = readFileSync(path.resolve(root, e.sourceRef));
    if (sha256(bytes) !== e.sha256) return [{ path: e.path, reason: 'FILE_CHANGED' }];
    return sha256(bytes.subarray(e.startByte, e.endByte)) === e.excerptSha256 ? [] : [{ path: e.path, reason: 'SPAN_MISMATCH' }];
  });
}

/**
 * Proposed reads for a task that declares none (`reads=none` counts as declaring). Matched by file and title, not line.
 * Only likely real tasks with at least one non-report file are used; an ambiguous match gives nothing.
 */
export function mentionedReads(proposals, task, lines) {
  if (task.declared?.reads || task.declared?.writes) return [];
  const title = stripWfuComment(lines[task.line - 1] ?? '').replace(/^\s*[-*] \[.\]\s*/, '').slice(0, 110);
  const hits = proposals.filter((p) => p.source === task.source && p.title === title);
  if (hits.length !== 1 || hits[0].screen !== 'LIKELY_TASK' || hits[0].reportOnly) return [];
  return [...new Set(hits[0].proposedReads)];
}

export const readProposals = (file) => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

/**
 * The task's own declared dependencies with their checkbox state, plus excerpts of the owning change's proposal and
 * specs. A dependency is met only when its box is checked; a task that declares none is UNKNOWN, not independent.
 */
export function openSpecContext(root, task, lines, keywords, { total = 3000 } = {}) {
  const declared = parseWfu(taskBlock(lines, task.line - 1).join('\n'))?.dependsOn ?? null;
  const boxes = lines.flatMap((line) => {
    const m = line.match(/^\s*[-*] \[(.)\]\s+(.*)$/);
    const id = m && WFU_ID.exec(m[2])?.[1];
    return id ? [{ id, mark: m[1] }] : [];
  });
  const dependencies = (declared ?? []).map((id) => {
    const hits = boxes.filter((b) => b.id === id);
    const state = !hits.length ? 'NOT_FOUND' : hits.length > 1 ? 'AMBIGUOUS' : /x/i.test(hits[0].mark) ? 'CHECKED' : 'NOT_CHECKED';
    return { id, state };
  });
  const change = path.posix.dirname(task.source);
  let specs = [];
  try {
    specs = readdirSync(path.resolve(root, change, 'specs'), { withFileTypes: true }).filter((e) => e.isDirectory())
      .map((e) => `${change}/specs/${e.name}/spec.md`).sort();
  } catch { /* a change may have no specs */ }
  const docs = [`${change}/proposal.md`, ...specs];
  const read = readExcerpts(root, docs, keywords, { perFile: Math.floor(total / 2), total });
  const excerpts = read.excerpts.slice(0, 2).map((e) => ({ ...e, section: 'openspec', qualification: 'OPENSPEC_CHANGE_CONTEXT' }));
  return {
    dependencies: declared === null ? null : dependencies,
    unmetGates: dependencies.filter((d) => d.state !== 'CHECKED').map((d) => d.id),
    excerpts,
    omitted: [...read.omitted, ...docs.filter((d) => !excerpts.some((e) => e.path === d) && !read.omitted.some((o) => o.path === d))
      .map((d) => ({ path: d, reason: 'BUDGET' }))],
  };
}

const dependencyLines = ({ dependencies }) => (dependencies === null ? ['depends UNKNOWN (not declared)']
  : dependencies.length ? dependencies.map((d) => `depends ${d.id} state=${d.state}`) : ['depends none (declared)']);

export function buildTaskContextPacket({ task, lines, extraTuples = [], excerpts = [], mentioned = [], openspec = null }) {
  const sourceRef = `${task.source}#L${task.line}`;
  const params = task.declared?.params ?? {};
  const reads = task.declared?.reads ?? [];
  const writes = task.declared?.writes ?? [];
  // Declared reads or writes always win, so a mention can never widen a declared scope.
  const mentions = task.declared?.reads || task.declared?.writes ? [] : mentioned;
  const instruction = stripWfuComment(taskBlock(lines, task.line - 1).join('\n'));
  const context = [
    instruction,
    ...Object.keys(params).sort().map((name) => `param ${name}=${params[name]}`),
    ...reads.map((p) => `reads ${p}`),
    ...writes.map((p) => `writes ${p}`),
    ...mentions.map((p) => `mentions ${p} (unreviewed, from task text)`),
    ...(openspec ? dependencyLines(openspec) : []),
  ].join('\n');
  if (mentions.length) excerpts = excerpts.map((e) => (e.qualification === 'CURRENT_BYTES_DECLARED_SCOPE'
    ? { ...e, qualification: 'CURRENT_BYTES_MENTIONED_SCOPE' } : e));
  const packet = {
    schema: 'atlas.task-context-packet.v1',
    canonicalAuthority: false,
    taskId: task.stableKey,
    taskRevision: task.blockHash,
    sourceRef,
    params,
    reads,
    writes,
    ...(mentions.length ? { readsBasis: 'MENTIONED_IN_TASK_TEXT', mentionedReads: mentions } : {}),
    contextChecksum: sha256(context),
    keywords: taskKeywords({ text: task.text, params, paths: [...reads, ...writes, ...mentions] }),
    tuples: [
      ...declaredTuples({ taskId: task.stableKey, params, reads, writes }),
      ...mentions.map((object) => ({ subject: task.stableKey, predicate: 'mentions', object, reviewed: false, basis: 'MENTIONED_IN_TASK_TEXT' })),
      ...extraTuples,
    ].slice(0, 128),
    excerpts: excerpts.map(({ text, ...ref }) => ref),
    ...(openspec ? { openspec: { dependencies: openspec.dependencies, unmetGates: openspec.unmetGates, omitted: openspec.omitted } } : {}),
    recommendRequest: null,
    recommendRequestOmitted: null,
    dspyRequest: null,
    dspyRequestOmitted: null,
  };
  // The DSPy contract needs a non-empty allowlist of targets; never invent one.
  const targets = [...new Set(writes)];
  if (!targets.length) packet.dspyRequestOmitted = 'NO_DECLARED_WRITES';
  else if (context.length > 32_000) packet.dspyRequestOmitted = 'CONTEXT_TOO_LARGE';
  else {
    packet.dspyRequest = {
      schema: 'atlas.dspy-repair-request.v1',
      authority: 'PROPOSAL_ONLY',
      contextManifestChecksum: packet.contextChecksum,
      query: task.text,
      diagnosisContext: context,
      allowedTargetCandidateIds: targets,
      allowedEvidenceRefs: [...new Set([sourceRef, ...reads])],
    };
  }
  // Recommendation targets are the declared writes, else the declared reads, else the mentioned files. Never invented.
  const recommendTargets = [...new Set(writes.length ? writes : reads.length ? reads : mentions)];
  if (!recommendTargets.length) packet.recommendRequestOmitted = 'NO_DECLARED_FILES';
  else if (context.length > 32_000) packet.recommendRequestOmitted = 'CONTEXT_TOO_LARGE';
  else {
    const body = {
      schema: 'atlas.dspy-recommend-request.v1',
      authority: 'PROPOSAL_ONLY',
      taskId: packet.taskId,
      query: task.text,
      taskContext: context,
      params,
      keywords: packet.keywords,
      tuples: packet.tuples.map(({ subject, predicate, object, reviewed }) => ({ subject, predicate, object, reviewed })),
      // The model gets only what it needs; offsets and digests stay in the packet.
      excerpts: excerpts.map((e) => ({ path: e.path, sha256: e.sha256, startLine: e.startLine, endLine: e.endLine, text: e.text })),
      allowedTargetCandidateIds: recommendTargets,
      allowedEvidenceRefs: [...new Set([sourceRef, ...reads, ...mentions, ...excerpts.map((e) => `${e.path}#L${e.startLine}-L${e.endLine}`)])],
    };
    // Covers everything sent to the model, so changed tuples invalidate a stored recommendation.
    packet.recommendRequest = { ...body, contextManifestChecksum: sha256(JSON.stringify(body)) };
  }
  return packet;
}

/** Workboard entry plus current tasks.md lines; refuses a stale workboard. */
export function loadTask(root, workboard, taskId) {
  const task = workboard.taskInventory.find((t) => t.stableKey === taskId);
  if (!task) throw new Error(`TASK_NOT_IN_WORKBOARD:${taskId}`);
  const lines = readFileSync(path.resolve(root, task.source), 'utf8').split(/\r?\n/);
  if (!lines[task.line - 1]?.includes(stripWfuComment(task.text).slice(0, 30))) throw new Error('WORKBOARD_STALE_REBUILD_IT');
  const block = taskBlock(lines, task.line - 1).map((l) => l.replace(/\s+$/, '')).join('\n');
  return { task: { ...task, blockHash: sha256(block) }, lines };
}

function main(args) {
  const taskId = args.find((a) => !a.startsWith('--'));
  const proposalsFile = args.find((a) => a.startsWith('--mentioned='))?.slice('--mentioned='.length);
  if (!taskId) throw new Error('usage: build-task-context-packet-v1.mjs <task_id>');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const workboard = JSON.parse(readFileSync(path.join(root, 'docs/reports/openspec-workboard-v1.json')));
  const loaded = loadTask(root, workboard, taskId);
  const { params = {}, reads = [], writes = [] } = loaded.task.declared ?? {};
  const mentioned = proposalsFile ? mentionedReads(readProposals(path.resolve(root, proposalsFile)), loaded.task, loaded.lines) : [];
  const files = [...reads, ...writes, ...mentioned];
  const keywords = taskKeywords({ text: loaded.task.text, params, paths: files });
  const { excerpts } = readExcerpts(root, files, keywords, { recordKey: `${taskId.split('#')[0]}:${loaded.task.line}` });
  const openspec = args.includes('--openspec') ? openSpecContext(root, loaded.task, loaded.lines, keywords) : null;
  const all = openspec ? [...excerpts.slice(0, 8 - openspec.excerpts.length), ...openspec.excerpts] : excerpts;
  process.stdout.write(`${JSON.stringify(buildTaskContextPacket({ ...loaded, excerpts: all, mentioned, openspec }), null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
