import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildChecks, evaluateReports, parseWorkspaceRevision } from './test-graphify-embedding-alignment.mjs';

const REVISION = `sha256:${'a'.repeat(64)}`;
const options = { workspaceRevision: REVISION, startedAtMs: 1000 };

function reports(canonical = {}, canonicalMtime = 1001) {
  const fresh = (data) => ({ data, mtimeMs: 1001 });
  const lanes = ['semantic_768', 'bm25', 'ast', 'error_embedding', 'signature_embedding', 'pagerank', 'feature_pagerank', 'centroid', 'latent_64', 'qdrant'];
  return {
    canonical: { mtimeMs: canonicalMtime, data: { status: 'DRY_RUN_CANONICAL_LINEAGE_EMPTY', apply: false, scope: { workspaceRevision: REVISION, declaredType: 'halfvec(768)' }, ...canonical } },
    rff: fresh({ status: 'DRY_RUN' }),
    content: fresh({ sourceColumn: 'content_embedding_768', qdrant: { vectorName: 'content', projectionRevision: 'r' }, payloadFields: ['canonical_id'] }),
    signature: fresh({ sourceColumn: 'signature_embedding', qdrant: { vectorName: 'signature', projectionRevision: 'r' } }),
    alignment: fresh({ readOnly: true, coverage: Object.fromEntries(lanes.map((lane) => [lane, {}])) }),
    lexical: fresh({ readOnly: true, owner: 'POSTGRES_FTS_TSVECTOR_TS_RANK_CD' }),
  };
}

test('requires an explicit, well-formed admitted revision', () => {
  assert.equal(parseWorkspaceRevision([`--workspace-revision=${REVISION}`]), REVISION);
  for (const argv of [[], ['--workspace-revision='], ['--workspace-revision=0'], ['--workspace-revision=undefined']]) {
    assert.throws(() => parseWorkspaceRevision(argv), /ALIGNMENT_REQUIRES_ADMITTED_WORKSPACE_REVISION/);
  }
});

test('passes the revision to the canonical plan and never requests a write', () => {
  const checks = buildChecks(REVISION);
  assert.ok(checks[0][2].includes(`--workspace-revision=${REVISION}`));
  assert.ok(checks.every(([, , args]) => !args.some((arg) => arg.startsWith('--apply'))));
});

test('accepts fresh, matching reports', () => assert.deepEqual(evaluateReports(reports(), options), []));

test('rejects a stale report, a failed plan, another revision and a missing report', () => {
  assert.match(evaluateReports(reports({}, 999), options).join(), /stale report/);
  assert.match(evaluateReports(reports({ status: 'FAIL' }), options).join(), /canonical plan status: FAIL/);
  assert.match(evaluateReports(reports({ scope: { workspaceRevision: 'sha256:other', declaredType: 'halfvec(768)' } }), options).join(), /workspace revision/);
  assert.match(evaluateReports({ ...reports(), lexical: null }, options).join(), /missing or invalid/);
});

test('the daily wrapper passes the admitted revision', () => {
  const startup = readFileSync(new URL('../startup/run-graphify-daily-startup.mjs', import.meta.url), 'utf8');
  assert.ok(startup.includes('test-graphify-embedding-alignment.mjs --workspace-revision=${admittedSnapshotBinding.admission.workspaceRevision}'));
});
