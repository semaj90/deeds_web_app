// Run: node --test scripts/semantic-valkey/seed-opencode-rules.test.mjs
// Static guards: the seeder must embed only through the EG2 worker and never call Ollama.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'seed-opencode-rules.mjs'), 'utf8');
const pkg = JSON.parse(readFileSync(join(here, '..', '..', 'package.json'), 'utf8'));

// Only fetch targets and URL literals count; prose in rule text is allowed.
const fetchTargets = [...source.matchAll(/fetch\(\s*([^,)]+)/g)].map((m) => m[1].trim());

test('seeder never calls Ollama or the legacy /api/embed route', () => {
  // Rule-card prose may mention Ollama; only the embed helper and fetch targets are checked.
  const embedBody = source.split('async function embedText')[1]?.split('\n// ── Seed')[0] ?? '';
  assert.ok(embedBody.length > 0, 'embedText found');
  for (const target of [embedBody, ...fetchTargets]) {
    assert.equal(/11434/.test(target), false, 'no Ollama port');
    assert.equal(/api\/embeddings?\b/.test(target), false, 'no Ollama embed route');
    assert.equal(/:5173/.test(target), false, 'no dev-server embed route');
    assert.equal(/embeddinggemma:latest/.test(target), false, 'no EG1 model tag');
  }
});

test('seeder embeds through the EG2 worker /embed only', () => {
  assert.ok(source.includes("'/embed'"), 'calls the worker /embed route');
  assert.ok(source.includes('http://127.0.0.1:18094'), 'defaults to the EG2 worker port');
  assert.equal(fetchTargets.length, 1, 'exactly one fetch call in the seeder');
});

test('embedding stays fail-closed (null, no placeholder vector)', () => {
  assert.ok(/if \(!res\.ok\) return null;/.test(source));
  assert.ok(/vector\.length !== 768/.test(source));
  assert.ok(source.includes("d?.model_id !== EG2_WORKER_MODEL_ID"), 'worker model is pinned');
  assert.ok(source.includes("d.execution_providers.includes('NvTensorRTRTXExecutionProvider')"), 'RTX provider is required');
  assert.ok(source.includes("d?.gpu_lease_id == null"), 'lease identity is required');
  assert.ok(source.includes('tokenizer_sha256'), 'tokenizer digest is required');
  assert.ok(source.includes('expectedInputSha256'), 'formatted input digest is checked');
  assert.equal(/fill|placeholder|hash.*vector/i.test(source.split('async function embedText')[1] ?? ''), false);
});

test('EG2 cache writes stay blocked until the query embedding lane is migrated', () => {
  assert.ok(source.includes('EG2_PROMPT_CACHE_QUERY_PATH_NOT_MIGRATED'));
  assert.ok(source.includes('if (WITH_EMBED && !DRY_RUN)'));
  assert.equal(source.includes('ATLAS_EG2_PROMPT_CACHE_QUERY_READY'), false, 'no environment bypass');
});

test('EG2 npm script passes --embed so its name matches behaviour', () => {
  assert.equal(
    pkg.scripts['valkey:seed:rules:eg2'],
    'node scripts/semantic-valkey/seed-opencode-rules.mjs --embed',
  );
  assert.ok(pkg.scripts['valkey:seed:rules:embed'], 'legacy alias kept for docs and OpenSpec references');
});
