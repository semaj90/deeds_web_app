import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLASSIFICATIONS, STAGES, VERDICTS, buildReport, renderMarkdown, searchToken } from './runtime-ownership-gap-proposals-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const report = buildReport();

test('covers exactly the 11 unowned stages and none is already in the registry', () => {
  assert.equal(report.stages.length, 11);
  for (const s of report.stages) assert.equal(s.inRegistry, false, s.stage);
});

test('proposal only: registry file is not touched and status says so', () => {
  assert.equal(report.status, 'PROPOSAL_ONLY');
  assert.equal(report.registryEdited, false);
});

test('every candidate exists and uses registry vocabulary', () => {
  for (const s of report.stages) {
    assert.ok(VERDICTS.includes(s.verdict), s.stage);
    for (const c of s.candidates) {
      assert.ok(c.exists, c.file);
      assert.ok(CLASSIFICATIONS.includes(c.classification), `${c.file}: ${c.classification}`);
    }
  }
});

test('PROPOSED_OWNER means exactly one canonical candidate; UNRESOLVED stays unresolved', () => {
  for (const s of report.stages) {
    const owners = s.candidates.filter((c) => c.classification === 'CANONICAL_OWNER').length;
    if (s.verdict === 'PROPOSED_OWNER') assert.equal(owners, 1, s.stage);
  }
  assert.equal(report.stages.find((s) => s.stage === 'materializer').verdict, 'UNRESOLVED');
});

test('search tokens: routes use URL path, shared export names are overridden', () => {
  assert.equal(searchToken('sveltekit-frontend/src/routes/api/v1/chat/completions/+server.ts', 'POST'), 'api/v1/chat/completions');
  const toks = STAGES.flatMap(([, , , c]) => c.map(([f, e, , , o]) => searchToken(f, e, o)));
  assert.ok(!toks.includes('assembleACEContext'), 'shared export name must not be a search token');
});

// Importer/test counts depend on the live working tree (other sessions edit it), so the test compares only the
// static proposal; run the generator with --check to compare counts.
test('committed report carries the same proposal (stages, verdicts, candidates, classes)', () => {
  const committed = JSON.parse(readFileSync(path.join(ROOT, 'docs/reports/runtime-ownership-gap-proposals-v1.json'), 'utf8'));
  const shape = (r) => r.stages.map((s) => [s.stage, s.verdict, s.candidates.map((c) => [c.file, c.classification, c.searchToken])]);
  assert.deepEqual(shape(committed), shape(report));
  assert.equal(typeof renderMarkdown(report), 'string');
});
