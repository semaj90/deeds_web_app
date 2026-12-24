#!/usr/bin/env node
/**
 * Read-only. Builds one task's context packet from the OpenSpec workboard, including the `p.name=value`
 * parameters declared in its `wfu:` comment, keywords, unreviewed tuples, and two DSPy requests
 * (atlas.dspy-repair-request.v1 and atlas.dspy-recommend-request.v1).
 * Nothing is written and nothing is sent to a model. The packet is not an admitted ContextManifest.
 *
 *   node scripts/atlas/build-task-context-packet-v1.mjs <task_id>
 *
 * Run build-openspec-workboard-v1.mjs first so the workboard matches tasks.md.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256, stripWfuComment, taskBlock } from './lib/wfu-metadata.mjs';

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

/** The window of each declared file with the most distinct keyword hits. Bounded; anything else is reported, not read. */
export function readExcerpts(root, paths, keywords, { perFile = 3000, total = 12000 } = {}) {
  const excerpts = [];
  const omitted = [];
  let used = 0;
  const base = realpathSync(root);
  for (const ref of [...new Set(paths)]) {
    const skip = (reason) => omitted.push({ path: ref, reason });
    let file;
    try {
      file = realpathSync(path.resolve(base, ref));
    } catch { skip('NOT_FOUND'); continue; }
    const relative = path.relative(base, file).replace(/\\/g, '/');
    if (relative.startsWith('..') || path.isAbsolute(relative)) { skip('OUTSIDE_REPOSITORY'); continue; }
    if (SECRET_PATH.test(relative) || SECRET_PATH.test(ref)) { skip('SECRET_PATH'); continue; }
    const stat = statSync(file);
    if (!stat.isFile()) { skip('NOT_A_FILE'); continue; }
    if (stat.size > 2_000_000) { skip('TOO_LARGE'); continue; }
    const bytes = readFileSync(file);
    if (bytes.includes(0)) { skip('BINARY'); continue; }
    const budget = Math.min(perFile, total - used);
    if (budget < 200 || excerpts.length >= 8) { skip('BUDGET'); continue; }
    const lines = bytes.toString('utf8').split(/\r?\n/);
    let best = { start: 0, score: -1 };
    for (let start = 0; start < lines.length; start += WINDOW / 2) {
      const chunk = lines.slice(start, start + WINDOW).join('\n').toLowerCase();
      const score = keywords.filter((k) => chunk.includes(k)).length;
      if (score > best.score) best = { start, score };
    }
    const picked = [];
    let size = 0;
    for (const line of lines.slice(best.start, best.start + WINDOW)) {
      if (size + line.length + 1 > budget) break;
      picked.push(line);
      size += line.length + 1;
    }
    if (!picked.join('').trim()) { skip('NO_TEXT_WITHIN_BUDGET'); continue; }
    used += size;
    excerpts.push({ path: ref, sha256: sha256(bytes), startLine: best.start + 1, endLine: best.start + picked.length, text: picked.join('\n') });
  }
  return { excerpts, omitted };
}

export function buildTaskContextPacket({ task, lines, extraTuples = [], excerpts = [] }) {
  const sourceRef = `${task.source}#L${task.line}`;
  const params = task.declared?.params ?? {};
  const reads = task.declared?.reads ?? [];
  const writes = task.declared?.writes ?? [];
  const instruction = stripWfuComment(taskBlock(lines, task.line - 1).join('\n'));
  const context = [
    instruction,
    ...Object.keys(params).sort().map((name) => `param ${name}=${params[name]}`),
    ...reads.map((p) => `reads ${p}`),
    ...writes.map((p) => `writes ${p}`),
  ].join('\n');
  const packet = {
    schema: 'atlas.task-context-packet.v1',
    canonicalAuthority: false,
    taskId: task.stableKey,
    taskRevision: task.blockHash,
    sourceRef,
    params,
    reads,
    writes,
    contextChecksum: sha256(context),
    keywords: taskKeywords({ text: task.text, params, paths: [...reads, ...writes] }),
    tuples: [...declaredTuples({ taskId: task.stableKey, params, reads, writes }), ...extraTuples].slice(0, 128),
    excerpts: excerpts.map(({ text, ...ref }) => ref),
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
  // Recommendation targets are the declared writes, else the declared reads. Never invented.
  const recommendTargets = [...new Set(writes.length ? writes : reads)];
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
      excerpts,
      allowedTargetCandidateIds: recommendTargets,
      allowedEvidenceRefs: [...new Set([sourceRef, ...reads, ...excerpts.map((e) => `${e.path}#L${e.startLine}-L${e.endLine}`)])],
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

function main(taskId) {
  if (!taskId) throw new Error('usage: build-task-context-packet-v1.mjs <task_id>');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const workboard = JSON.parse(readFileSync(path.join(root, 'docs/reports/openspec-workboard-v1.json')));
  const loaded = loadTask(root, workboard, taskId);
  const { params = {}, reads = [], writes = [] } = loaded.task.declared ?? {};
  const { excerpts } = readExcerpts(root, [...reads, ...writes], taskKeywords({ text: loaded.task.text, params, paths: [...reads, ...writes] }));
  process.stdout.write(`${JSON.stringify(buildTaskContextPacket({ ...loaded, excerpts }), null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2]);
