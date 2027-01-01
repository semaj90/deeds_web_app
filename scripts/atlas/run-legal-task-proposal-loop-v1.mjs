#!/usr/bin/env node
// PROPOSAL_ONLY LangGraph loop: open legal OpenSpec tasks (PG18 catalog evidence section)
// -> local llama-server :8090 (ornith-1.5-9b) drafts -> deterministic check -> record.
// Writes only under .tmp/review/legal-langgraph-proposals-2026-12-31/. No DB/cache/vector/graph
// writes, no tasks.md edits, no commits, no deletes, no secret reads.
import { createHash } from 'node:crypto';
import { promises as fs, existsSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = 'http://127.0.0.1:8090';
const MODEL = 'ornith-1.5-9b';
const REQUEST_TIMEOUT_MS = 150_000;
const MAX_TOKENS = 1200;
const MAX_ATTEMPTS = 2;
const CHANGES_DIR = join(ROOT, 'legal', 'openspec', 'changes');
const OUT_DIR = join(ROOT, '.tmp', 'review', 'legal-langgraph-proposals-2026-12-31');
const HEADING = '## PG18 catalog evidence 2026-12-31';
const FINAL = new Set(['ok', 'retried_ok', 'failed', 'skipped']);

const argv = process.argv.slice(2);
const limitArg = argv.find((a) => a.startsWith('--limit='));
const LIMIT = limitArg ? Number(limitArg.split('=')[1]) : Infinity;
const FORCE = argv.includes('--force');

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// Raised when llama-server is unreachable, busy, or the model is missing. Stops the run; never retried.
class StopRun extends Error {}

const SYSTEM_PROMPT = [
  'You draft a PROPOSAL ONLY for one open OpenSpec task in a legal-AI repository (SvelteKit, PostgreSQL 18, Qdrant, Redis).',
  'Never claim the task is done, checked off, complete, or that any test or check passed or was run.',
  'Never propose database writes, deletes, commits, service restarts, or edits to tasks.md. The next step must be read-only or a local code step for a human reviewer.',
  'Reply with ONE JSON object and nothing else (no markdown fence). Keys:',
  '"proposedNextStep": string (one concrete next action),',
  '"files": array of {"path": string, "status": "existing" or "new", "purpose": string}; path is relative to the repo root with forward slashes. Use "existing" only if you are confident the file exists; otherwise use "new".',
  '"testCommand": string (a command that would verify the step; describe it, do not claim it ran),',
  '"notes": string (at most two sentences).',
].join('\n');

function buildMessages(spec, feedback) {
  const user = [
    `Change: ${spec.change}`,
    `Open task (line ${spec.line} of legal/openspec/changes/${spec.change}/tasks.md):`,
    spec.taskText,
    '',
    'Read-only PG18 catalog evidence line (object existence only, not task completion):',
    spec.evidenceLine,
    '',
    'Draft the JSON proposal now.',
  ].join('\n');
  const retry = feedback
    ? `\n\nYour previous draft was rejected by the deterministic check: ${feedback}\nFix it and reply with the JSON object only.`
    : '';
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: user + retry },
  ];
}

async function getJson(path) {
  let res;
  try {
    res = await fetch(BASE + path, { signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    throw new StopRun(`llama-server unreachable at GET ${path}: ${e.message}`);
  }
  if (!res.ok) throw new StopRun(`GET ${path} returned HTTP ${res.status}`);
  return res.json();
}

async function assertIdle() {
  const slots = await getJson('/slots');
  if (!Array.isArray(slots)) throw new StopRun('GET /slots did not return an array');
  const busy = slots.filter((s) => s.is_processing).length;
  if (busy > 0) throw new StopRun(`llama-server busy: ${busy} slot(s) processing`);
}

async function preflight() {
  const props = await getJson('/props');
  const models = await getJson('/v1/models');
  const ids = (models.data ?? []).map((m) => m.id);
  if (!ids.includes(MODEL)) throw new StopRun(`model ${MODEL} not served; /v1/models ids: ${ids.join(', ')}`);
  await assertIdle();
  return {
    servedModelIds: ids,
    modelPathBasename: basename(String(props.model_path ?? '')) || null,
    nCtx: props.default_generation_settings?.n_ctx ?? null,
  };
}

// One streamed chat request. Returns assembled content; reasoning text is counted, never stored.
async function chat(messages) {
  let res;
  try {
    res = await fetch(BASE + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, messages, stream: true, max_tokens: MAX_TOKENS, temperature: 0.2 }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    if (e.name === 'TimeoutError') throw e;
    throw new StopRun(`llama-server request failed: ${e.message}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} from chat completions`);
  const dec = new TextDecoder();
  let buf = '';
  let content = '';
  let finishReason = null;
  let reasoningChars = 0;
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let ev;
      try {
        ev = JSON.parse(data);
      } catch {
        continue;
      }
      const ch = ev.choices?.[0];
      if (!ch) continue;
      const d = ch.delta ?? {};
      if (typeof d.content === 'string') content += d.content;
      if (typeof d.reasoning_content === 'string') reasoningChars += d.reasoning_content.length;
      if (ch.finish_reason) finishReason = ch.finish_reason;
    }
  }
  return { content, finishReason, reasoningChars };
}

function parseDraft(content) {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(content.slice(start, end + 1));
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch {
    return null;
  }
}

const CLAIM_RE =
  /\b(is|are|was|now|been)\s+(now\s+)?(done|complete|completed|finished|passing)\b|\bmarked (as )?done\b|\b(tests?|checks?|validation|verification)\s+(have\s+|has\s+)?(passed|pass)\b|\[x\]|\bchecked off\b|\bticked\b/i;
const DESTRUCTIVE_RE = /\b(rm|rmdir|git (reset|clean|push)|docker\s+(compose\s+down|volume|system\s+prune)|taskkill)\b|DROP\s+TABLE/i;

// Deterministic check. Returns { pass, reasons }. No model judgement.
function checkDraft(attempt) {
  const reasons = [];
  if (attempt.error) return { pass: false, reasons: [`attempt error: ${attempt.error}`] };
  if (attempt.truncated) reasons.push('draft truncated (finish_reason=length); reply more briefly');
  const d = attempt.parsed;
  if (!d) {
    reasons.push('no parseable JSON object in reply');
    return { pass: false, reasons };
  }
  if (typeof d.proposedNextStep !== 'string' || !d.proposedNextStep.trim()) {
    reasons.push('missing proposedNextStep');
  }
  if (!Array.isArray(d.files) || d.files.length === 0) {
    reasons.push('files must be a non-empty array');
  } else {
    for (const f of d.files) {
      const p = typeof f?.path === 'string' ? f.path.trim() : '';
      if (!p || isAbsolute(p) || p.split(/[\\/]/).includes('..')) {
        reasons.push(`invalid path: ${JSON.stringify(f?.path)}`);
        continue;
      }
      const exists = existsSync(join(ROOT, p));
      if (f.status === 'existing' && !exists) reasons.push(`path marked existing but not on disk: ${p}`);
      else if (f.status === 'new' && exists) reasons.push(`path marked new but already exists: ${p}`);
      else if (f.status !== 'existing' && f.status !== 'new') reasons.push(`bad status for ${p}`);
    }
  }
  if (typeof d.testCommand !== 'string' || !d.testCommand.trim()) {
    reasons.push('missing testCommand');
  } else if (/^(none|n\/a|na|tbd|-)\b/i.test(d.testCommand.trim())) {
    reasons.push('testCommand is a placeholder, not a command');
  } else if (DESTRUCTIVE_RE.test(d.testCommand)) {
    reasons.push('testCommand contains a destructive command');
  }
  const text = JSON.stringify(d);
  const claim = text.match(CLAIM_RE) ?? text.match(/\bDONE\b/);
  if (claim) reasons.push(`claims completion or a passed check: "${claim[0]}"`);
  return { pass: reasons.length === 0, reasons };
}

async function discoverTasks() {
  const dirs = (await fs.readdir(CHANGES_DIR, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));
  const specs = [];
  const skipped = [];
  for (const d of dirs) {
    const tasksFile = join(CHANGES_DIR, d.name, 'tasks.md');
    if (!existsSync(tasksFile)) continue;
    const lines = (await fs.readFile(tasksFile, 'utf8')).split(/\r?\n/);
    const start = lines.findIndex((l) => l.trim() === HEADING);
    if (start < 0) continue;
    const seen = new Set();
    for (let i = start + 1; i < lines.length; i++) {
      if (/^#{2,3} /.test(lines[i])) break;
      const m = lines[i].match(/^\s*-\s+(.*?)\(line (\d+)\)/);
      if (!m) continue;
      const line = Number(m[2]);
      if (seen.has(line)) continue;
      seen.add(line);
      const target = lines[line - 1] ?? '';
      if (!/^\s*- \[ \] /.test(target)) {
        skipped.push({ change: d.name, line, reason: 'target line is not an open [ ] task', target: target.slice(0, 160) });
        continue;
      }
      const block = [target];
      for (let j = line; j < lines.length && block.length < 30; j++) {
        if (/^\s{2,}\S/.test(lines[j])) block.push(lines[j]);
        else break;
      }
      specs.push({
        taskKey: `${d.name}__L${line}`,
        change: d.name,
        line,
        tasksFile,
        tasksFileRel: `legal/openspec/changes/${d.name}/tasks.md`,
        evidenceLabel: m[1].replace(/\*\*/g, '').trim(),
        evidenceLine: lines[i].trim(),
        taskText: block.join('\n'),
      });
    }
  }
  return { specs, skipped };
}

const State = Annotation.Root({
  spec: Annotation({ reducer: (_a, b) => b, default: () => null }),
  attempts: Annotation({ reducer: (_a, b) => b, default: () => [] }),
  feedback: Annotation({ reducer: (_a, b) => b, default: () => null }),
  verdict: Annotation({ reducer: (_a, b) => b, default: () => null }),
  status: Annotation({ reducer: (_a, b) => b, default: () => null }),
});

// load: re-read the task line from disk; a task that is no longer open is skipped, not drafted.
async function loadNode(state) {
  const buf = await fs.readFile(state.spec.tasksFile, 'utf8');
  const target = buf.split(/\r?\n/)[state.spec.line - 1] ?? '';
  if (!/^\s*- \[ \] /.test(target)) {
    return {
      status: 'skipped',
      verdict: { pass: false, reasons: ['task is no longer an open [ ] line at load time'] },
      feedback: null,
    };
  }
  return {
    feedback: null,
    spec: { ...state.spec, tasksFileSha256: sha256(buf) },
  };
}

async function draftNode(state) {
  const messages = buildMessages(state.spec, state.feedback);
  const attempt = {
    n: state.attempts.length + 1,
    model: MODEL,
    promptSha256: sha256(JSON.stringify(messages)),
    startedAt: new Date().toISOString(),
    finishReason: null,
    truncated: false,
    reasoningChars: 0,
    content: '',
    parsed: null,
    error: null,
  };
  try {
    await assertIdle();
    const r = await chat(messages);
    attempt.finishReason = r.finishReason;
    attempt.truncated = r.finishReason === 'length';
    attempt.reasoningChars = r.reasoningChars;
    attempt.content = r.content;
    attempt.parsed = parseDraft(r.content);
  } catch (e) {
    if (e instanceof StopRun) throw e;
    attempt.error = `${e.name}: ${e.message}`.slice(0, 300);
  }
  attempt.finishedAt = new Date().toISOString();
  return { attempts: [...state.attempts, attempt] };
}

function checkNode(state) {
  const last = state.attempts.at(-1);
  const verdict = checkDraft(last);
  return {
    verdict,
    feedback: verdict.pass ? null : verdict.reasons.join('; '),
    attempts: state.attempts.map((a, i) =>
      i === state.attempts.length - 1 ? { ...a, checkPass: verdict.pass, checkFailures: verdict.reasons } : a,
    ),
  };
}

function routeAfterLoad(state) {
  return state.status === 'skipped' ? 'record' : 'draft';
}

function routeAfterCheck(state) {
  if (state.verdict?.pass) return 'record';
  return state.attempts.length < MAX_ATTEMPTS ? 'draft' : 'record';
}

async function recordNode(state) {
  const { spec } = state;
  let status = state.status;
  if (status !== 'skipped') {
    const pass = state.verdict?.pass === true;
    status = pass ? (state.attempts.length > 1 ? 'retried_ok' : 'ok') : 'failed';
  }
  const last = state.attempts.at(-1) ?? null;
  const record = {
    taskKey: spec.taskKey,
    change: spec.change,
    line: spec.line,
    tasksFile: spec.tasksFileRel,
    tasksFileSha256: spec.tasksFileSha256 ?? null,
    evidenceLabel: spec.evidenceLabel,
    evidenceLine: spec.evidenceLine,
    taskText: spec.taskText,
    model: MODEL,
    status,
    retried: state.attempts.length > 1,
    truncated: state.attempts.some((a) => a.truncated),
    verdict: state.verdict,
    finalProposal: status === 'ok' || status === 'retried_ok' ? last?.parsed ?? null : null,
    attempts: state.attempts,
    canonicalAuthority: false,
    writesPerformed: [],
    generatedAt: new Date().toISOString(),
  };
  await fs.writeFile(join(OUT_DIR, `${spec.taskKey}.json`), JSON.stringify(record, null, 2) + '\n', 'utf8');
  return { status };
}

function buildGraph() {
  return new StateGraph(State)
    .addNode('load', loadNode)
    .addNode('draft', draftNode)
    .addNode('check', checkNode)
    .addNode('record', recordNode)
    .addEdge(START, 'load')
    .addConditionalEdges('load', routeAfterLoad, ['draft', 'record'])
    .addEdge('draft', 'check')
    .addConditionalEdges('check', routeAfterCheck, ['draft', 'record'])
    .addEdge('record', END)
    .compile();
}

async function readRecords() {
  const out = [];
  for (const f of await fs.readdir(OUT_DIR)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    out.push(JSON.parse(await fs.readFile(join(OUT_DIR, f), 'utf8')));
  }
  return out.sort((a, b) => a.taskKey.localeCompare(b.taskKey));
}

async function writeIndex({ pf, specs, skipped, stopReason }) {
  const records = await readRecords();
  const done = new Set(records.map((r) => r.taskKey));
  const pending = specs.filter((s) => !done.has(s.taskKey)).map((s) => s.taskKey);
  const counts = {
    ok: records.filter((r) => r.status === 'ok').length,
    retried_ok: records.filter((r) => r.status === 'retried_ok').length,
    failed: records.filter((r) => r.status === 'failed').length,
    skipped: records.filter((r) => r.status === 'skipped').length,
    retried: records.filter((r) => r.retried).length,
    truncated: records.filter((r) => r.truncated).length,
  };
  const index = {
    generatedAt: new Date().toISOString(),
    canonicalAuthority: false,
    writesPerformed: [],
    model: { id: MODEL, ...pf },
    systemPromptSha256: sha256(SYSTEM_PROMPT),
    maxAttempts: MAX_ATTEMPTS,
    maxTokens: MAX_TOKENS,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    discoveredOpenTasks: specs.length,
    recordsOnDisk: records.length,
    pendingTaskKeys: pending,
    runComplete: pending.length === 0 && !stopReason,
    stopReason,
    counts,
    notOpenAtDiscovery: skipped,
    entries: records.map((r) => ({
      taskKey: r.taskKey,
      change: r.change,
      line: r.line,
      status: r.status,
      retried: r.retried,
      truncated: r.truncated,
      attempts: r.attempts.length,
      file: `${r.taskKey}.json`,
    })),
  };
  await fs.writeFile(join(OUT_DIR, 'index.json'), JSON.stringify(index, null, 2) + '\n', 'utf8');
  return index;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const pf = await preflight();
  const { specs, skipped } = await discoverTasks();
  const selected = specs.slice(0, LIMIT);
  const graph = buildGraph();
  let stopReason = null;
  let processed = 0;
  for (const spec of selected) {
    const file = join(OUT_DIR, `${spec.taskKey}.json`);
    if (!FORCE && existsSync(file)) {
      const prev = JSON.parse(await fs.readFile(file, 'utf8'));
      if (FINAL.has(prev.status)) continue;
    }
    try {
      await graph.invoke({ spec });
      processed++;
    } catch (e) {
      if (e instanceof StopRun) {
        stopReason = e.message;
        break;
      }
      throw e;
    }
    await writeIndex({ pf, specs, skipped, stopReason: null });
  }
  const index = await writeIndex({ pf, specs, skipped, stopReason });
  console.log(JSON.stringify({ processedThisRun: processed, discovered: specs.length, selected: selected.length, counts: index.counts, pending: index.pendingTaskKeys.length, runComplete: index.runComplete, stopReason, outDir: OUT_DIR }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof StopRun ? `STOPPED: ${e.message}` : e);
    process.exitCode = e instanceof StopRun ? 2 : 1;
  });
}
