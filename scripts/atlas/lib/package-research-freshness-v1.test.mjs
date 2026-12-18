import test from 'node:test';
import assert from 'node:assert/strict';
import { assessPackageResearchFreshnessV1 as assess } from './documentation-demand-v1.mjs';

const input = { installedVersion: '3.5.0', lockedVersion: '3.5.0', documentationVersion: '3.5.0',
  sourceRevision: 'sha256:abc', retrievedAt: '2026-12-01', publishedAt: '2026-11-10', now: '2026-12-18' };
test('checks capture freshness separately from publication and version identity', () => {
  assert.equal(assess(input).status, 'CAPTURE_WITHIN_WINDOW');
  assert.equal(assess(input).installedMatchesLock, true);
  assert.equal(assess({ ...input, documentationVersion: '3.1.0' }).documentationMatchesInstalled, false);
  assert.equal(assess({ ...input, publishedAt: null }).publicationWithinWindow, null);
  assert.equal(assess({ ...input, retrievedAt: '2026-01-01' }).status, 'STALE_CAPTURE');
});
test('unknown and future evidence cannot qualify', () => {
  assert.equal(assess({ ...input, retrievedAt: '2027-01-01' }).status, 'UNQUALIFIED');
  assert.equal(assess({ ...input, sourceRevision: null }).status, 'UNQUALIFIED');
  assert.throws(() => assess({ ...input, windowMonths: 1 }), /RESEARCH_WINDOW/);
});
