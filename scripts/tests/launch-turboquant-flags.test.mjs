import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');

test('launch-turboquant.ps1 gates FlashAttention, continuous batching, optional mlock, and ornith-1.5', () => {
  const ps1 = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'launch-turboquant.ps1'), 'utf8');
  assert.match(ps1, /'ornith-1\.5'/);
  assert.match(ps1, /'-fa',\s*'on'/);
  assert.match(ps1, /Test-LlamaFlag \$llama '--cont-batching'/);
  assert.match(ps1, /TURBO_MLOCK.*Test-LlamaFlag \$llama '--mlock'/s);
  assert.match(ps1, /Test-LlamaFlag \$llama '--jinja'/);
  assert.match(ps1, /Test-LlamaFlag \$llama '--cache-reuse'/);
});
