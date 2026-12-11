#!/usr/bin/env node
// Speculative-decoding benchmark for llama-server: target-only baseline vs n-gram/draft lanes.
//
// Read-only client. It never starts, stops or restarts a server. The operator launches each
// lane (same binary, same model, same -c/-ctk/-ctv/template flags) and passes its URL here.
// Example candidate flags for the current stock build (b8757), verify with `llama-server -h`:
//   --spec-type ngram-simple --draft-max 4 --draft-min 1
//   --spec-type ngram-cache  --draft-max 4 --draft-min 1
// Usage:
//   node scripts/bench-llama-spec-ngram-v1.mjs --baseline=http://127.0.0.1:8090 \
//        --lane=ngram-simple@http://127.0.0.1:8093 [--lane=name@url ...] [--repeats=2] [--max-tokens=256]
// Pass condition (reported, not enforced): identical greedy output on every prompt and a
// median decode speedup >= 1.3x over baseline. A pass is a benchmark result, not approval to
// change :8090; the 3-point startup contract must still be re-proven on the chosen lane.

import { writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PROMPTS = [
  'Summarize the elements a plaintiff must prove for breach of contract, in five bullet points.',
  'Explain the difference between a warranty deed and a quitclaim deed in plain language.',
  'Rewrite this clause more clearly: "The party of the first part shall indemnify and hold harmless the party of the second part from any and all claims."',
  'List the steps to record a deed with a county recorder, numbered.',
  'Given this TypeScript: `export function add(a: number, b: number) { return a + b; }` write a Vitest test for it.',
  'Quote back this text exactly, then summarize it in one sentence: "The grantor conveys and warrants to the grantee the following described real estate, free of encumbrances except those of record."',
  'What is adverse possession? Give the usual required elements.',
  'Convert to JSON with keys grantor, grantee, county: John Smith conveys to Jane Doe property in Travis County.',
];
const TOOL_PROMPT = {
  prompt: 'Look up the statute for burglary in Texas.',
  tools: [{ type: 'function', function: { name: 'search_statutes', description: 'Search statutes by jurisdiction and topic',
    parameters: { type: 'object', properties: { jurisdiction: { type: 'string' }, topic: { type: 'string' } }, required: ['jurisdiction', 'topic'] } } }],
};

function parseArgs(argv) {
  const out = { lanes: [], repeats: 2, maxTokens: 256, baseline: null };
  for (const a of argv) {
    const [k, ...rest] = a.replace(/^--/, '').split('=');
    const v = rest.join('=');
    if (k === 'baseline') out.baseline = v.replace(/\/$/, '');
    else if (k === 'lane') { const i = v.indexOf('@'); if (i < 1) throw new Error(`BAD_LANE ${v} (expected name@url)`); out.lanes.push({ name: v.slice(0, i), url: v.slice(i + 1).replace(/\/$/, '') }); }
    else if (k === 'repeats') out.repeats = Math.max(1, Number(v));
    else if (k === 'max-tokens') out.maxTokens = Math.max(16, Number(v));
    else throw new Error(`UNKNOWN_ARG ${k}`);
  }
  if (!out.baseline || out.lanes.length === 0) throw new Error('REQUIRED: --baseline=<url> and at least one --lane=name@url');
  return out;
}

async function getJson(url, ms = 5000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP_${r.status} ${url}`);
  return r.json();
}

async function preflight(url) {
  const models = await getJson(`${url}/v1/models`);
  const slots = await getJson(`${url}/slots`).catch(() => null);
  if (Array.isArray(slots) && slots.some((s) => s.is_processing)) throw new Error(`SLOT_BUSY ${url}: refusing to benchmark a server that is serving traffic`);
  const m = models.data?.[0] ?? {};
  return { modelId: m.id ?? null, meta: m.meta ?? null, speculativeSlot: Array.isArray(slots) ? slots[0]?.speculative ?? null : null };
}

async function runOnce(url, modelId, body, maxTokens) {
  const t0 = performance.now();
  const r = await fetch(`${url}/v1/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(180000),
    body: JSON.stringify({ model: modelId, stream: true, temperature: 0, top_k: 1, seed: 1, max_tokens: maxTokens, cache_prompt: false, ...body }),
  });
  if (!r.ok || !r.body) throw new Error(`HTTP_${r.status}`);
  let text = '', toolArgs = '', toolName = '', timings = null, firstTokenMs = null, buf = '';
  const dec = new TextDecoder();
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      const j = JSON.parse(data);
      if (j.timings) timings = j.timings;
      const d = j.choices?.[0]?.delta ?? {};
      if ((d.content || d.tool_calls) && firstTokenMs === null) firstTokenMs = performance.now() - t0;
      if (d.content) text += d.content;
      for (const tc of d.tool_calls ?? []) { if (tc.function?.name) toolName += tc.function.name; if (tc.function?.arguments) toolArgs += tc.function.arguments; }
    }
  }
  return {
    wallMs: Math.round(performance.now() - t0), firstTokenMs: firstTokenMs === null ? null : Math.round(firstTokenMs),
    predictedN: timings?.predicted_n ?? null, decodeTokPerSec: timings?.predicted_per_second ?? null,
    draftN: timings?.draft_n ?? null, draftAccepted: timings?.draft_n_accepted ?? null,
    outputSha256: createHash('sha256').update(JSON.stringify({ text, toolName, toolArgs })).digest('hex'),
    toolCall: toolName ? { name: toolName, argsParse: (() => { try { JSON.parse(toolArgs); return 'OK'; } catch { return 'INVALID_JSON'; } })() } : null,
    controlTokenLeak: /<\|think\|>|<thinking>|<\|channel>/.test(text),
  };
}

const median = (xs) => { const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };

async function benchLane(name, url, opts) {
  const pre = await preflight(url);
  const cases = [...PROMPTS.map((p) => ({ id: createHash('sha256').update(p).digest('hex').slice(0, 12), body: { messages: [{ role: 'user', content: p }] } })),
    { id: 'tool-call', body: { messages: [{ role: 'user', content: TOOL_PROMPT.prompt }], tools: TOOL_PROMPT.tools } }];
  const results = [];
  for (const c of cases) for (let i = 0; i < opts.repeats; i++) {
    try { results.push({ case: c.id, repeat: i, ...(await runOnce(url, pre.modelId, c.body, opts.maxTokens)) }); }
    catch (e) { results.push({ case: c.id, repeat: i, error: String(e.message ?? e) }); }
  }
  const ok = results.filter((r) => !r.error);
  const dn = ok.reduce((s, r) => s + (r.draftN ?? 0), 0), da = ok.reduce((s, r) => s + (r.draftAccepted ?? 0), 0);
  return { name, url, preflight: pre, results, summary: {
    runs: results.length, errors: results.length - ok.length, medianDecodeTokPerSec: median(ok.map((r) => r.decodeTokPerSec)),
    medianWallMs: median(ok.map((r) => r.wallMs)), draftAcceptance: dn ? da / dn : null, controlTokenLeaks: ok.filter((r) => r.controlTokenLeak).length,
  } };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const baseline = await benchLane('baseline', opts.baseline, opts);
  const lanes = [];
  for (const l of opts.lanes) {
    const lane = await benchLane(l.name, l.url, opts);
    const baseOut = new Map(baseline.results.filter((r) => !r.error && r.repeat === 0).map((r) => [r.case, r.outputSha256]));
    const mismatches = lane.results.filter((r) => !r.error && r.repeat === 0 && baseOut.has(r.case) && baseOut.get(r.case) !== r.outputSha256).map((r) => r.case);
    const speedup = lane.summary.medianDecodeTokPerSec && baseline.summary.medianDecodeTokPerSec ? lane.summary.medianDecodeTokPerSec / baseline.summary.medianDecodeTokPerSec : null;
    const sameModel = JSON.stringify(lane.preflight.meta) === JSON.stringify(baseline.preflight.meta);
    lane.comparison = { sameModelMeta: sameModel, outputMismatches: mismatches, medianDecodeSpeedup: speedup,
      verdict: !sameModel ? 'INVALID_DIFFERENT_MODEL' : lane.summary.errors || baseline.summary.errors ? 'INCOMPLETE_ERRORS'
        : mismatches.length ? 'FAIL_OUTPUT_MISMATCH' : speedup !== null && speedup >= 1.3 ? 'PASS_BENCHMARK_ONLY' : 'NO_MEANINGFUL_GAIN' };
    lanes.push(lane);
  }
  const receipt = { schema: 'atlas.llama-spec-ngram-benchmark.v1', generatedAt: new Date().toISOString(), writesPerformed: false, lifecycleActions: 'NONE',
    settings: { repeats: opts.repeats, maxTokens: opts.maxTokens, temperature: 0, topK: 1, cachePrompt: false, promptCount: PROMPTS.length + 1 }, baseline, lanes };
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = path.join(root, '.tmp', 'atlas');
  mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `llama-spec-ngram-benchmark-v1.${receipt.generatedAt.replace(/[:.]/g, '-')}.json`);
  writeFileSync(out, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(`baseline ${baseline.summary.medianDecodeTokPerSec ?? 'n/a'} tok/s`);
  for (const l of lanes) console.log(`${l.name}: ${l.summary.medianDecodeTokPerSec ?? 'n/a'} tok/s, acceptance ${l.summary.draftAcceptance ?? 'n/a'}, speedup ${l.comparison.medianDecodeSpeedup?.toFixed(2) ?? 'n/a'}, ${l.comparison.verdict}`);
  console.log(`receipt ${path.relative(root, out)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
