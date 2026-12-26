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
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWfu, sha256, stripWfuComment, taskBlock, WFU_ID } from './lib/wfu-metadata.mjs';
import {
  candidateOwnerSourceRefsV1,
  enrichTaskPacketWithWorkstationMetadataV1,
} from './lib/task-packet-workstation-enrichment-v1.mjs';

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

/** Version 2 of the recommend request: files, symbols and gates resolved from the task text, plus its tasks.md section. */
export const TASK_TEXT_RECIPE_REVISION = 'atlas.task-text.v1:backtick-path|exact-definition|stated-gates|section-neighbours';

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

const offsetOfLine = (bytes, line) => {
  let at = 0;
  for (let n = 1; n < line; n += 1) {
    const next = bytes.indexOf(10, at);
    if (next < 0) return at;
    at = next + 1;
  }
  return at;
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
 * `focus` maps a path to the line its window must start near (a resolved definition) instead of the keyword window.
 * `substitutes` reads a newer file in place of a declared one; its records are keyed by `taskKey`.
 * The workspace revision is not admitted here, so it stays null.
 */
export function readExcerpts(root, paths, keywords, { perFile = 3000, total = 12000, recordKey = null, substitutes = {}, taskKey = null, focus = {} } = {}) {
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
      const start = focus[ref] ? offsetOfLine(bytes, Math.max(1, focus[ref] - 4)) : bestWindow(bytes, keywords);
      span = takeLines(bytes, start, bytes.length, budget, WINDOW);
      section = focus[ref] ? 'definition' : 'window';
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
      excerptSha256: sha256(raw), redactions, section, qualification,
      recipeRevision: section === 'definition' ? TASK_TEXT_RECIPE_REVISION : EXCERPT_RECIPE_REVISION, tokens: null, text,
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

const CODE_FILES = ['*.ts', '*.mts', '*.tsx', '*.js', '*.mjs', '*.cjs', '*.svelte', '*.py', '*.go', '*.rs'];
const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?|(^|\/)test_[^/]+\.py|_test\.(go|py))$/;

/** Tracked files and one bounded exact search. Injected in tests. */
export function repoIndex(root) {
  const git = (args) => spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: root, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  const listed = git(['ls-files']);
  if (listed.status !== 0) throw new Error('GIT_LS_FILES_FAILED');
  const files = listed.stdout.split('\n').filter(Boolean);
  return {
    files, tracked: new Set(files),
    /** [{path, line, text}] for an extended regex over code files; a failed search throws instead of reading as "none". */
    grep(pattern, specs = CODE_FILES) {
      const run = git(['grep', '-nIE', '-e', pattern, '--', ...specs, ':!docs', ':!openspec', ':!.archive', ':!*/openspec/*']);
      if (run.status !== 0 && run.status !== 1) throw new Error('GIT_GREP_FAILED');
      return run.stdout.split(/\r?\n/).flatMap((l) => { const m = /^(.*?):(\d+):(.*)$/.exec(l); return m ? [{ path: m[1], line: Number(m[2]), text: m[3] }] : []; });
    },
  };
}

const definitionPattern = (names) => {
  const any = `(${names.map((n) => n.replace(/\$/g, '\\$')).join('|')})`;
  return [
    `^(export )?(default )?(declare )?(abstract )?(async )?(function\\*?|class|interface|type|enum|const|let|var) ${any}([^A-Za-z0-9_$]|$)`,
    `^[[:space:]]*(async )?(def|class) ${any}[(:]`,
    `^func (\\([^)]*\\) )?${any}\\(`,
    `^[[:space:]]+(public |private |protected |static |async )*${any}\\([^>]*\\{[[:space:]]*$`,
  ].join('|');
};

/**
 * Files and symbols the task's own text names in backticks. A path must be tracked, either exactly or as the only file
 * with that suffix. A symbol must have exactly one definition. Everything else is a recorded ambiguity, never a guess.
 */
export function resolveTaskText(repo, text, { maxNames = 16 } = {}) {
  const spans = [...new Set([...text.matchAll(/`([^`\n]{3,200})`/g)].map((m) => m[1].trim()))];
  const files = new Map();
  const symbols = [];
  const ambiguities = [];
  const names = [];
  for (const span of spans) {
    const bare = span.replace(/(:~?L?\d+.*|#L\d+.*)$/, '').replace(/^\.\//, '');
    if (/^[\w.@()[\]+-]+(\/[\w.@()[\]+-]+)*\.[a-z]{2,6}$/i.test(bare) && !/\(\)$/.test(bare)) {
      const hits = repo.tracked.has(bare) ? [bare] : repo.files.filter((f) => f.endsWith(`/${bare}`));
      if (hits.length === 1) files.set(hits[0], repo.tracked.has(bare) ? 'EXACT_PATH' : 'UNIQUE_PATH_SUFFIX');
      else ambiguities.push({ name: bare, kind: 'path', matches: hits.length, candidates: hits.slice(0, 5) });
      continue;
    }
    const symbol = /^([A-Za-z_$][\w$]{3,})(\(.*\))?$/.exec(span);
    // A plain lowercase word is prose or a value, not an identifier.
    if (symbol && (symbol[2] || /[a-z][A-Z]|_|\d/.test(symbol[1]))) names.push(symbol[1]);
  }
  const wanted = [...new Set(names)];
  for (const name of wanted.slice(maxNames)) ambiguities.push({ name, kind: 'symbol', matches: null, candidates: [], reason: 'NOT_SEARCHED_LIMIT' });
  const searched = wanted.slice(0, maxNames);
  if (searched.length) {
    const hits = repo.grep(definitionPattern(searched));
    for (const name of searched) {
      const mine = hits.filter((h) => !TEST_FILE.test(h.path)
        && new RegExp(definitionPattern([name]).replaceAll('[[:space:]]', '\\s')).test(h.text));
      if (mine.length === 1) symbols.push({ name, path: mine[0].path, line: mine[0].line });
      else ambiguities.push({ name, kind: 'symbol', matches: mine.length, candidates: mine.slice(0, 5).map((h) => `${h.path}:${h.line}`) });
    }
  }
  for (const s of symbols) if (!files.has(s.path)) files.set(s.path, 'SYMBOL_DEFINITION');
  return { files: [...files].map(([file, basis]) => ({ path: file, basis })), symbols, ambiguities };
}

const DECISION_MARKER = new RegExp([
  /\b(?:decide|choose|pick)\s+(?:whether|between|if|which|how|one|a|an|the|N)\b/,
  /\b(?:needs?|requires?|awaits?|awaiting|pending|for|without|until)\s+(?:\w+\s+){0,3}(?:decision|approval|sign-?off|authori[sz]ation)\b/,
  /\b(?:your|operator|human|user)(?:'s)?\s+(?:decision|approval|sign-?off|choice|call)\b(?!\s+(?:recorded|made|\())/,
  /\b(?:design (?:call|decision)|human-gated|operator-gated)\b/,
].map((x) => x.source).join('|'), 'i');

/** Lines that explicitly ask for a person's decision or approval, quoted with their place. Only these justify that abstention. */
export function decisionMarkers(task, block, neighbours = []) {
  const from = (text, file, start) => text.split('\n').flatMap((line, i) => {
    const m = DECISION_MARKER.exec(line);
    return m ? [{ ref: `${file}#L${start + i}`, quote: line.slice(Math.max(0, m.index - 60), m.index + 100).trim(), inTask: start === task.line && file === task.source }] : [];
  });
  return [...from(stripWfuComment(block), task.source, task.line), ...neighbours.flatMap((e) => from(e.text, e.path, e.startLine).map((x) => ({ ...x, inTask: false })))].slice(0, 5);
}

/** A task that opens with "Decide", "Choose" or "Pick" (after its id) is itself a person's choice. */
export const asksPersonToDecide = (block) => /^\s*[-*] \[.\]\s*(?:\*\*)?(?:[A-Z0-9][\w.-]*\d[\w.]*[a-z]?:?\s*(?:\*\*)?\s*(?:[-\u2014]\s*)?)?(?:\*\*)?(?:decide|choose|pick)\b/i.test(block);

// A backup or generated copy is never an owner or a place for new code.
const RETIRED_DIR = /(^|\/)(docs|openspec|deeds_labs|dist|build[^/]*|generated|scratch|te?mp|[^/]*(backup|archive|legacy|deprecated)[^/]*)\//i;

const words = (name) => [...new Set(name.replace(/\.[a-z.]+$/i, '').replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/)
  .filter((w) => w.length > 3))];

/**
 * For "add/build/implement X" where X has no definition, no mention in code and no file of that name: where it could go
 * and which existing owners look close. Null when the item is not proven missing. Reads the index only.
 */
export function missingImplementation(repo, block, ambiguities) {
  const title = stripWfuComment(block).split('\n')[0].replace(/^\s*[-*] \[.\]\s*/, '').replace(/^(\*\*)?[A-Z0-9][\w.-]*\d[\w.]*[a-z]?:?(\*\*)?\s*/, '');
  const verb = /^(?:\*\*)?(?:define and )?(add|create|build|implement|define|emit|introduce|materialize|produce|generate|write)\b/i.exec(title);
  if (!verb) return null;
  const item = ambiguities.find((a) => a.kind === 'symbol' && a.matches === 0 && title.includes(`\`${a.name}`));
  if (!item) return null;
  const mentions = repo.grep(`(^|[^A-Za-z0-9_$])${item.name.replace(/\$/g, '\\$')}([^A-Za-z0-9_$]|$)`);
  if (mentions.length) return null;
  const wanted = words(item.name);
  const code = repo.files.filter((f) => /\.(ts|mts|mjs|py|go|rs|svelte)$/.test(f) && !TEST_FILE.test(f) && !RETIRED_DIR.test(f));
  const near = code.map((f) => {
    const have = words(f.split('/').pop());
    const shared = wanted.filter((w) => have.some((h) => h === w || (Math.min(h.length, w.length) > 4 && (h.startsWith(w) || w.startsWith(h))) || h === w.replace(/r$/, '')));
    return { path: f, shared, score: shared.length / wanted.length + shared.length / (have.length || 1) / 10 };
  }).filter((x) => x.shared.length >= Math.min(2, wanted.length)).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, 5);
  return {
    name: item.name, place: near.length ? path.posix.dirname(near[0].path) : null, nearMatches: near.map(({ path: file, shared }) => ({ path: file, shared })),
    searches: [`definition of ${item.name} in code files: 0`, `any mention of ${item.name} in code files: 0`, `tracked code file names compared by word (untracked files are not covered): ${near.length} near matches`],
  };
}

const GATE_ID = /(?:^|[^\w-])((?=[A-Z0-9-]*\d)[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+[a-z]?|\d+(?:\.\d+)+[a-z]?)(?![\w-])/g;

/** Unmet gates the text itself states ("blocked on X", "blocked until X"), followed through X's own stated gates. */
export function statedGates(lines, text, { depth = 5 } = {}) {
  const boxes = lines.flatMap((line, i) => {
    const m = /^\s*[-*] \[(.)\]\s+(.*)$/.exec(line);
    const id = m && WFU_ID.exec(m[2])?.[1];
    return id ? [{ id, checked: /x/i.test(m[1]), line: i }] : [];
  });
  const named = (body) => [...stripWfuComment(body).matchAll(/\bblocked\s+(?:on|by|until|behind)\b([^.;]*(?:\.\d[^.;]*)*)/gi)]
    .flatMap((m) => [...m[1].matchAll(GATE_ID)].map((g) => g[1]));
  const gates = [];
  const visit = (body, level) => {
    for (const id of named(body)) {
      if (gates.some((g) => g.id === id) || level > depth) continue;
      const hits = boxes.filter((b) => b.id === id);
      const state = !hits.length ? 'NOT_FOUND' : hits.length > 1 ? 'AMBIGUOUS' : hits[0].checked ? 'CHECKED' : 'NOT_CHECKED';
      gates.push({ id, state });
      if (state === 'NOT_CHECKED') visit(taskBlock(lines, hits[0].line).join('\n'), level + 1);
    }
  };
  visit(text, 1);
  return gates.filter((g) => g.state !== 'CHECKED');
}

/** A checked box, or an open one whose opening words say the work is finished and that nothing remains. */
export function taskDoneState(task, block) {
  if (task.state === 'DONE' || /^\s*[-*] \[x\]/i.test(block)) return 'CHECKED';
  return /\b(DONE|COMPLETED|IMPLEMENTED|CLOSED|RESOLVED)\b/.test(block.slice(0, 200))
    && !/\b(partial\w*|remain\w*|still|open|pending|not|un\w+)\b/i.test(block.replace(/^\s*[-*] \[.\]/, '')) ? 'STATED_DONE' : null;
}

/** The entries just before and after the task in the same tasks.md section: exact bytes, digests and line ranges. */
export function sectionContext(root, task, lines, { before = 700, after = 1800 } = {}) {
  const bytes = readFileSync(path.resolve(root, task.source));
  const first = task.line - 1;
  const last = first + taskBlock(lines, first).length;
  const heading = /^#{1,6}\s/;
  let top = first;
  while (top > 0 && !heading.test(lines[top])) top -= 1;
  let bottom = last;
  while (bottom < lines.length && !heading.test(lines[bottom])) bottom += 1;
  let from = first;
  for (let size = 0; from > top && size + lines[from - 1].length + 1 <= before; from -= 1) size += lines[from - 1].length + 1;
  const digest = sha256(bytes);
  const spans = [[from, first, before], [last, bottom, after]].flatMap(([a, b, budget]) => {
    if (a >= b || budget < 1) return [];
    const start = offsetOfLine(bytes, a + 1);
    const limit = b >= lines.length ? bytes.length : offsetOfLine(bytes, b + 1);
    let { end } = takeLines(bytes, start, limit, budget);
    // One entry can be longer than the budget: cut it at a character boundary and keep the exact span.
    if (end === start) for (end = Math.min(limit, start + budget); end > start && (bytes[end] & 0xc0) === 0x80;) end -= 1;
    return [[start, end]];
  });
  return spans.flatMap(([start, end]) => {
    const raw = bytes.subarray(start, end);
    const { text, redactions } = redactSecrets(raw.toString('utf8').replace(/\r\n/g, '\n'));
    if (!text.trim()) return [];
    const startLine = lineOf(bytes, start);
    return [{
      path: task.source, sourceRef: task.source, declaredPath: task.source, sha256: digest, sourceRevision: digest, workspaceRevision: null,
      startLine, endLine: startLine + text.replace(/\n$/, '').split('\n').length - 1, startByte: start, endByte: end, excerptSha256: sha256(raw), redactions,
      section: 'openspec', qualification: 'TASK_SECTION_NEIGHBOURS', recipeRevision: TASK_TEXT_RECIPE_REVISION, tokens: null, text,
    }];
  });
}

/** Real test commands for the given files: named or sibling tests, tests that name the file, and npm scripts running them. */
export function acceptanceCommands(repo, scripts, files, { limit = 8 } = {}) {
  const stems = [...new Set(files.filter((f) => !TEST_FILE.test(f)).map((f) => f.split('/').pop().replace(/\.[^.]+$/, '')))]
    .filter((s) => s.length > 5);
  const tests = new Set(files.filter((f) => TEST_FILE.test(f)));
  const tested = (f) => f.split('/').pop().replace(/^test_|\.(test|spec)\.[^.]+$|(_test)?\.(py|go)$/g, '');
  for (const f of repo.files) if (TEST_FILE.test(f) && stems.includes(tested(f))) tests.add(f);
  if (stems.length && tests.size < limit) {
    const escaped = stems.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    for (const h of repo.grep(`(${escaped})`, ['*.test.*', '*.spec.*', '*/test_*.py', '*_test.go'])) if (tests.size < limit) tests.add(h.path);
  }
  const out = [];
  for (const test of [...tests].slice(0, limit)) {
    const script = scripts.find((s) => s.command.includes(test.replace(s.dir, '')) && !/--apply\b/.test(s.command));
    if (script) out.push(script.run);
    else if (/\.py$/.test(test)) out.push(`py -3.13 -m pytest ${test}`);
    else if (/\.mjs$/.test(test) && test.includes('.test.')) out.push(`node --test ${test}`);
    else if (/_test\.go$/.test(test)) out.push(`go test ./${path.posix.dirname(test)}/...`);
    else if (test.startsWith('sveltekit-frontend/')) out.push(`npm --prefix sveltekit-frontend run test -- run ${test.slice('sveltekit-frontend/'.length)}`);
    else out.push(`npx vitest run ${test}`);
  }
  return [...new Set(out)];
}

/** npm scripts of the root and frontend packages. */
export function npmScripts(root) {
  return [['', 'npm run '], ['sveltekit-frontend/', 'npm --prefix sveltekit-frontend run ']].flatMap(([dir, run]) => {
    let pkg;
    try { pkg = JSON.parse(readFileSync(path.resolve(root, dir, 'package.json'), 'utf8')); } catch { return []; }
    return Object.entries(pkg.scripts ?? {}).map(([name, command]) => ({ name, command, dir, run: `${run}${name}` }));
  });
}

/** Null when the command runs a real npm script or a tracked test file, else the reason it does not. */
export function acceptanceCommandProblem(repo, scripts, command) {
  if (typeof command !== 'string' || !command.trim()) return 'ACCEPTANCE_COMMAND_MISSING';
  if (/[;&|<>`$\n]/.test(command)) return 'ACCEPTANCE_COMMAND_NOT_SINGLE';
  const script = /^npm (?:--prefix (\S+?)\/? )?(?:run |(?=test\b))(\S+)/.exec(command.trim());
  if (script) {
    const dir = script[1] ? `${script[1]}/` : '';
    const found = scripts.find((s) => s.name === script[2] && s.dir === dir);
    if (!found) return 'ACCEPTANCE_COMMAND_UNKNOWN_SCRIPT';
    if (command.split(/\s+/).some((w) => TEST_FILE.test(w) && !repo.tracked.has(`${dir}${w}`))) return 'ACCEPTANCE_COMMAND_NO_TEST_FILE';
    return /--apply\b/.test(`${found.command} ${command}`) ? 'ACCEPTANCE_COMMAND_WRITES' : null;
  }
  if (/--apply\b/.test(command)) return 'ACCEPTANCE_COMMAND_WRITES';
  const go = /^go test \.\/(\S+?)\/\.\.\.$/.exec(command.trim());
  if (go) return repo.files.some((f) => f.startsWith(`${go[1]}/`) && f.endsWith('_test.go')) ? null : 'ACCEPTANCE_COMMAND_NO_TEST_FILE';
  if (!/^(npx vitest|node --test|py |python |[\w./-]+$)/.test(command.trim())) return 'ACCEPTANCE_COMMAND_NOT_A_TEST_RUN';
  return command.trim().split(/\s+/).some((w) => TEST_FILE.test(w) && (repo.tracked.has(w) || repo.tracked.has(`sveltekit-frontend/${w}`)))
    ? null : 'ACCEPTANCE_COMMAND_NO_TEST_FILE';
}

const dependencyLines = ({ dependencies }) => (dependencies === null ? ['depends UNKNOWN (not declared)']
  : dependencies.length ? dependencies.map((d) => `depends ${d.id} state=${d.state}`) : ['depends none (declared)']);

/**
 * `resolution` ({files, symbols, ambiguities, gates, commands, exists}) switches the recommend request to v2. Without it
 * the packet and its checksums are exactly what stored rows and reviewed reports were built from.
 */
export function buildTaskContextPacket({
  task,
  lines,
  extraTuples = [],
  excerpts = [],
  mentioned = [],
  openspec = null,
  resolution = null,
  workstationLookups = null,
}) {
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
  if (resolution) {
    const v2 = recommendRequestV2({ packet, task, context, excerpts, params, declared: [...writes, ...reads], mentions, resolution, sourceRef });
    return workstationLookups ? enrichTaskPacketWithWorkstationMetadataV1(v2, workstationLookups) : v2;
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
  return workstationLookups ? enrichTaskPacketWithWorkstationMetadataV1(packet, workstationLookups) : packet;
}

/**
 * Same packet and upsert key as v1; only the request differs. Resolved files join only when the task declares none, so
 * the declared scope still wins. Unresolved extractor tuples stay in the packet but are not sent to the model.
 */
function recommendRequestV2({ packet, task, context, excerpts, params, declared, mentions, resolution, sourceRef }) {
  const { symbols, ambiguities, gates, commands, exists } = resolution;
  const files = declared.length ? [] : resolution.files.map((f) => f.path);
  const targets = [...new Set([...declared, ...mentions, ...files])].filter(exists);
  packet.taskTextResolution = { recipeRevision: TASK_TEXT_RECIPE_REVISION, files: resolution.files, symbols, ambiguities, unmetGates: gates };
  const taskContext = [
    context,
    `task box: ${/^\s*[-*] \[x\]/i.test(context) ? 'checked' : 'NOT checked, so work or reconciliation remains'}`,
    ...files.filter((f) => !mentions.includes(f)).map((f) => `mentions ${f} (unreviewed, from task text)`),
    ...symbols.map((s) => `symbol ${s.name} defined once at ${s.path}:${s.line}`),
    ...ambiguities.map((a) => `${a.kind} ${a.name} NOT RESOLVED (${a.matches === null ? 'not searched' : `${a.matches} matches`})`),
    ...gates.map((g) => `gate ${g.id} state=${g.state}`),
  ].join('\n');
  if (!targets.length) packet.recommendRequestOmitted = 'NO_FILE_EVIDENCE';
  else if (taskContext.length > 32_000) packet.recommendRequestOmitted = 'CONTEXT_TOO_LARGE';
  else {
    const body = {
      schema: 'atlas.dspy-recommend-request.v2',
      authority: 'PROPOSAL_ONLY',
      recipeRevision: TASK_TEXT_RECIPE_REVISION,
      taskId: packet.taskId,
      query: task.text,
      taskContext,
      params,
      keywords: packet.keywords,
      tuples: packet.tuples.filter((t) => t.basis !== 'feature_ontology_tuples')
        .map(({ subject, predicate, object, reviewed }) => ({ subject, predicate, object, reviewed })),
      excerpts: excerpts.map((e) => ({ path: e.path, sha256: e.sha256, startLine: e.startLine, endLine: e.endLine, text: e.text })),
      allowedTargetCandidateIds: targets,
      allowedEvidenceRefs: [...new Set([sourceRef, ...targets, ...excerpts.map((e) => `${e.path}#L${e.startLine}-L${e.endLine}`)])],
      acceptanceCommandCandidates: commands,
      blockers: gates.map((g) => `${g.id} ${g.state}`),
    };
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

/**
 * Read-only PG18 lookup (`REPEATABLE READ READ ONLY`, always rolled back) for ACEPKT-11 workstation metadata:
 * resolves `atlas_feature_map` (`feature_id`, `cluster_id`, `som_cluster`), `atlas_packets` (`domain_class`, `packet_key`),
 * and `atlas_topology_index` (exact `packet_key` join only).
 */
export async function queryWorkstationMetadataLookupsReadOnlyV1(client, repoPaths) {
  const ownerRefs = [
    ...new Set((repoPaths ?? []).flatMap((p) => candidateOwnerSourceRefsV1(p).map((c) => c.ownerRef))),
  ];
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const ident = (
      await client.query(
        `SELECT current_database() AS db, current_user AS usr, current_schema() AS schema_name,
                current_setting('search_path') AS search_path, current_setting('transaction_read_only') AS ro`,
      )
    ).rows[0];
    if (ident.ro !== 'on') throw new Error('READ_ONLY_GUARD_FAILED');

    const fmRows = ownerRefs.length
      ? (
          await client.query(
            `SELECT source_ref, feature_id, cluster_id, som_cluster, packet_id
               FROM atlas_feature_map
              WHERE source_ref = ANY($1)
              ORDER BY source_ref ASC`,
            [ownerRefs],
          )
        ).rows
      : [];

    const apRows = ownerRefs.length
      ? (
          await client.query(
            `SELECT DISTINCT ON (source_ref) source_ref, packet_key, domain_class
               FROM atlas_packets
              WHERE source_ref = ANY($1)
                AND COALESCE(metadata->'curation'->>'eligible', 'true') <> 'false'
              ORDER BY source_ref ASC, canonical DESC NULLS LAST, updated_at DESC NULLS LAST, packet_key ASC`,
            [ownerRefs],
          )
        ).rows
      : [];

    const keys = [
      ...new Set([...fmRows.map((r) => r.packet_id), ...apRows.map((r) => r.packet_key)].filter(Boolean)),
    ];
    const tpRows = keys.length
      ? (
          await client.query(
            `SELECT packet_key, community_id, kmeans_cluster_id, pagerank, authority_score
               FROM atlas_topology_index
              WHERE packet_key = ANY($1)
              ORDER BY packet_key ASC`,
            [keys],
          )
        ).rows
      : [];

    await client.query('ROLLBACK');
    return {
      pgIdentity: ident,
      ownerRefsQueried: ownerRefs.length,
      featureBySourceRef: new Map(fmRows.map((r) => [r.source_ref, r])),
      packetBySourceRef: new Map(apRows.map((r) => [r.source_ref, r])),
      topologyByPacketKey: new Map(tpRows.map((r) => [r.packet_key, r])),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

async function main(args) {
  const taskId = args.find((a) => !a.startsWith('--'));
  const proposalsFile = args.find((a) => a.startsWith('--mentioned='))?.slice('--mentioned='.length);
  const withWorkstation = args.includes('--workstation-metadata');
  if (!taskId) throw new Error('usage: build-task-context-packet-v1.mjs <task_id> [--openspec] [--workstation-metadata]');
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
  let workstationLookups = null;
  if (withWorkstation) {
    const [{ default: pg }, { loadRepoEnv, resolveDatabaseUrl }] = await Promise.all([
      import('pg'),
      import('./connection-config.mjs'),
    ]);
    const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1 });
    const client = await pool.connect();
    try {
      const excerptPaths = all.filter((e) => e.qualification === 'CURRENT_BYTES_DECLARED_SCOPE').map((e) => e.path);
      workstationLookups = await queryWorkstationMetadataLookupsReadOnlyV1(client, [...reads, ...writes, ...excerptPaths]);
    } finally {
      client.release();
      await pool.end();
    }
  }
  process.stdout.write(`${JSON.stringify(buildTaskContextPacket({ ...loaded, excerpts: all, mentioned, openspec, workstationLookups }), null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
