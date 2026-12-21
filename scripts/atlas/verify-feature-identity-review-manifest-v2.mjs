import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = path.join(root, '.tmp/atlas');
const digest = value => `sha256:${createHash('sha256').update(value).digest('hex')}`;
if (process.argv.length > 2) {
  const match = /^--math-review=([a-zA-Z0-9_-]{1,96}\.json)$/.exec(process.argv[2]);
  const pin = process.argv[3];
  if (!match || process.argv.length !== 4 || !/^sha256:[0-9a-f]{64}$/.test(pin)) throw Error('MATH_REVIEW_PIN_REQUIRED');
  const payload = fs.readFileSync(path.join(root, '.tmp/review', match[1]));
  assert.equal(digest(payload), pin, 'MATH_REVIEW_PIN_MISMATCH');
  const report = JSON.parse(payload);
  assert.equal(report.schema, 'atlas.identity-review-math-evidence.v1');
  assert.equal(report.scope, 'MATH_HELPER_SOURCE_REVIEW');
  assert.equal(report.gitHead, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim());
  assert.equal(report.database.readOnly, 'on');
  assert.equal(report.canonicalAuthority, false);
  assert.equal(report.canonicalIdsMinted, 0);
  assert.equal(report.trainingEligible, false);
  assert.equal(report.manifestChecksum, digest(JSON.stringify(report.reviews)));
  assert.ok(report.reviews.length && report.reviews.length <= 64);
  assert.equal(report.sparqlRows, report.reviews.length);
  const { OBSERVATION_FEATURE_SOURCE_MAP_V1 } = await import('./lib/observation-feature-registry-census-v1.mjs');
  const sources = new Set(), exact = new Set(), declarations = new Set();
  const { validateCurrentSourceAuthorityInputsV1 } = await import('./lib/current-source-lineage-readback-v1.mjs');
  const load = (filename) => {
    const file = fs.realpathSync(path.resolve(root, filename));
    assert.ok(file.startsWith(fs.realpathSync(root) + path.sep));
    const bytes = fs.readFileSync(file);
    return { data: JSON.parse(bytes), sha: digest(bytes) };
  };
  const admission = load('docs/reports/workspace-revision-tournament-admission-v1.json');
  const preflight = load(admission.data.preflightPath);
  const manifest = load(admission.data.manifestPath);
  const frame = validateCurrentSourceAuthorityInputsV1({ admission: admission.data, preflight: preflight.data,
    manifest: manifest.data, admissionReceiptSha256: admission.sha, preflightSha256: preflight.sha,
    manifestSha256: manifest.sha });
  assert.equal(frame.valid, true, frame.reasons.join(','));
  const head = report.database.heads?.find(h => h.workspace_id === frame.workspaceId);
  const headMatches = new Set(), tournamentBindings = new Set();
  const membership = { exact: [], changed: [], absent: [] };
  for (const r of report.reviews) {
    assert.match(r.sourceRef, /^python\/[a-zA-Z0-9_/]+\.py$/);
    const file = fs.realpathSync(path.resolve(root, r.sourceRef));
    assert.ok(file.startsWith(fs.realpathSync(root) + path.sep));
    const bytes = fs.readFileSync(file);
    assert.equal(digest(bytes), r.sourceRevision);
    assert.ok(Number.isSafeInteger(r.byteStart) && Number.isSafeInteger(r.byteEnd) &&
      r.byteStart >= 0 && r.byteEnd > r.byteStart && r.byteEnd <= bytes.length);
    const span = bytes.subarray(r.byteStart, r.byteEnd);
    assert.equal(digest(span), r.spanSha256);
    assert.equal(/^(?:def|class)\s+(\w+)\b/.exec(span.toString('utf8'))?.[1], r.symbol);
    declarations.add([r.sourceRef, r.symbol].join('#'));
    if (!sources.has(r.sourceRef)) {
      const rows = manifest.data.sources.filter(s => s.repositoryId === 'repo:root' && s.sourceRef === r.sourceRef);
      assert.ok(rows.length <= 1, 'AMBIGUOUS_SNAPSHOT_SOURCE');
      const source = rows[0];
      if (!source) membership.absent.push(r.sourceRef);
      else if (source.sourceRevision === r.sourceRevision && source.byteLength === bytes.length &&
               source.contentDigest === r.sourceRevision.slice(7)) membership.exact.push(r.sourceRef);
      else membership.changed.push(r.sourceRef);
      sources.add(r.sourceRef);
    }
    const observation = OBSERVATION_FEATURE_SOURCE_MAP_V1.find(f =>
      !f.dynamic && f.producerField && f.producerField === r.producerField);
    assert.equal(r.observationKeyHint, observation?.prefix ?? null);
    assert.equal(r.populatedProducerRows, observation ? report.database.observations[r.producerField] : null);
    assert.equal(r.resolution.canonicalAuthority, false);
    assert.equal(r.workspaceAdmitted, false);
    assert.equal(r.canonicalFeatureId, null);
    assert.equal(r.mappingDecision, 'NOT_MAPPED');
    if (report.database.registryRows === 0) assert.equal(r.resolution.state, 'UNRESOLVED');
    for (const b of r.matchingBindings) {
      assert.equal(b.sourceRef, r.sourceRef);
      assert.equal(b.sourceRevision, r.sourceRevision);
      assert.equal(b.contentDigest, r.sourceRevision);
      assert.equal(b.byteLength, bytes.length);
      assert.equal(b.canonicalAuthority, false);
      exact.add(r.sourceRef);
      if (head && head.workspace_head_revision === b.workspaceRevision) headMatches.add(r.sourceRef);
      if (frame.workspaceRevision === b.workspaceRevision) tournamentBindings.add(r.sourceRef);
    }
  }
  assert.equal(declarations.size, report.sparqlRows);
  assert.equal(sources.size, report.sources);
  console.log(JSON.stringify({ status: 'LOCAL_SOURCE_READBACK_PASS', manifest: pin,
    declarations: declarations.size, sources: sources.size, matchingSources: exact.size,
    admissionReceiptSha256: admission.sha, workspaceRevision: frame.workspaceRevision,
    snapshotRevision: frame.snapshotRevision, manifestSha256: manifest.sha, membership,
    tournamentBindings: tournamentBindings.size, eventHead: head?.workspace_head_revision ?? null,
    headMatches: head ? headMatches.size : null, canonicalAuthority: false, writesPerformed: false }));
  process.exit(0);
}
const census = JSON.parse(fs.readFileSync(path.join(directory, 'identity-review-census-input-v2.json'), 'utf8'));
const summary = JSON.parse(fs.readFileSync(path.join(directory, 'identity-review-manifest-summary-v2.json'), 'utf8'));
const bytes = fs.readFileSync(path.join(directory, 'identity-review-manifest-v2.jsonl'));
const records = bytes.toString('utf8').trim().split('\n').map(line => JSON.parse(line));
assert.equal(digest(bytes), summary.manifestChecksum);
assert.equal(digest(JSON.stringify(census)), summary.inputChecksum);
const expected = new Map();
for (const occurrence of census.mappingRows) {
  if (!occurrence.feature_id) continue;
  if (!expected.has(occurrence.feature_id)) expected.set(occurrence.feature_id, []);
  expected.get(occurrence.feature_id).push(occurrence);
}
for (const [key, occurrences] of expected) {
  if (new Set(occurrences.map(row => row.source_ref).filter(Boolean)).size < 2) expected.delete(key);
}
const localRecords = records.filter(record => record.recordKind === 'MULTI_SOURCE_LOCAL_ID');
assert.equal(localRecords.length, expected.size);
assert.equal(new Set(localRecords.map(record => record.localFeatureId)).size, expected.size);
for (const record of localRecords) {
  assert.deepEqual(record.occurrences, expected.get(record.localFeatureId));
  assert.deepEqual(record.sourceRefs, [...new Set(record.occurrences.map(row => row.source_ref).filter(Boolean))].sort());
  assert.equal(record.equivalenceStatus, 'UNKNOWN');
  assert.equal(record.canonicalFeatureId, null);
  assert.equal(record.mappingDecision, 'NOT_MAPPED');
  assert.equal(record.reviewPriority, record.localFeatureId.includes('.') ? 'HIGH' : 'NORMAL');
}
assert.deepEqual(records.filter(record => record.recordKind === 'PRODUCT_FEATURE_CANDIDATE').map(record => record.candidate), census.productCandidates);
assert.equal(localRecords.length, summary.multiSourceIdsCovered);
assert.equal(localRecords.filter(record => record.reviewPriority === 'HIGH').length, summary.dottedIdsPrioritized);
const receipt = { schema: 'atlas.identity-review-manifest-readback.v1', status: 'PASS',
  observedAt: new Date().toISOString(), manifestChecksum: summary.manifestChecksum,
  localIdsVerified: localRecords.length, candidatesVerified: census.productCandidates.length,
  productionWritesPerformed: 0, canonicalAuthority: false };
fs.writeFileSync(path.join(directory, 'identity-review-manifest-readback-v2.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
