import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './eg2-legacy-doc-annotations-v1.mjs';
import { STATUSES, buildReport, classify, renderMarkdown } from './eg2-legacy-doc-reconciliation-v1.mjs';

const report = buildReport();

test('every extracted item gets one of the seven P1 statuses', () => {
  assert.equal(report.unclassified.length, 0, JSON.stringify(report.unclassified.slice(0, 5)));
  for (const d of report.docs) for (const i of d.items) assert.ok(STATUSES.includes(i.status), `${d.doc}: ${i.text}`);
  assert.equal(report.docs.length, 25);
});

test('rule order: a 384-or-768 choice is not a retired 384 lane', () => {
  assert.equal(classify('Canonical dimension chosen (384 OR 768)').rule, 'primary-selection');
  assert.equal(classify('`docs/DIMENSION-POLICY.md` is finalized with concrete dimension (384 or 768)').rule, 'primary-selection');
  assert.equal(classify('RETRIEVAL_ABLATION_RUN — 384 vs 512 vs 768').status, 'EG2_REVALIDATION_REQUIRED');
  assert.equal(classify('ONNX_384_ENDPOINT_RESPONDS — Health check passes').status, 'SUPERSEDED');
});

test('EG1 Ollama checks never count as EG2 evidence by themselves', () => {
  assert.equal(classify('OLLAMA_MODEL_IDENTITY_PROBED — Model available').status, 'SUPERSEDED');
  assert.equal(classify('coderef:scripts/x.mjs:eg1').status, 'HISTORICALLY_VERIFIED');
  assert.equal(classify('coderef:scripts/gone.mjs:missing').status, 'SUPERSEDED');
  assert.equal(classify('coderef:src/lib/ai/mediapipe-embed.ts:missing').rule, 'coderef-missing');
  assert.equal(classify('PHASE110_PRODUCTION_READY — All gates pass').status, 'BLOCKED');
});

test('open EG2 work names an OpenSpec owner that exists', () => {
  for (const d of report.docs) {
    for (const i of d.items.filter((x) => ['EG2_REVALIDATION_REQUIRED', 'BLOCKED', 'EG2_LIVE_VERIFIED', 'EG2_IMPLEMENTED'].includes(x.status))) {
      assert.ok(i.owner && existsSync(path.join(ROOT, i.owner)), `${d.doc}: ${i.text} -> ${i.owner}`);
    }
  }
});

test('committed report matches the generator', () => {
  const json = readFileSync(path.join(ROOT, 'docs/reports/eg2-legacy-doc-reconciliation-v1.json'), 'utf8').replace(/\r\n/g, '\n');
  const md = readFileSync(path.join(ROOT, 'docs/reports/eg2-legacy-doc-reconciliation-v1.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(json, JSON.stringify(report, null, 2) + '\n');
  assert.equal(md, renderMarkdown(report));
});
