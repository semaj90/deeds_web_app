import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessPackageResearchFreshnessV1 } from './lib/documentation-demand-v1.mjs';

const output = process.argv[2];
if (!output || !/^\.tmp\/review\/[a-zA-Z0-9._-]+\.json$/.test(output)) throw Error('SCRATCH_OUTPUT_REQUIRED');
const response = await fetch('https://api.github.com/repos/stanfordnlp/dspy/releases/tags/3.5.0',
  { headers: { 'User-Agent': 'atlas-research-audit' }, signal: AbortSignal.timeout(15000) });
if (!response.ok) throw Error('DSPY_RELEASE_READ_FAILED');
const release = await response.json();
if (release.tag_name !== '3.5.0' || release.draft || release.prerelease) throw Error('DSPY_RELEASE_IDENTITY_INVALID');
const installed = JSON.parse(execFileSync('.tmp/atlas/dspy-gepa-proof-venv/Scripts/python.exe', ['-c',
  'import json; from importlib.metadata import version; print(json.dumps({k:version(k) for k in ("dspy","gepa")}))'],
  { encoding: 'utf8', timeout: 10000 }));
const corpus = readFileSync('.okf/docs/dspy/corpus-3.5.0.json');
const snapshot = JSON.parse(corpus);
const capture = JSON.parse(readFileSync('.okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d/manifest.json', 'utf8'));
if (capture.versionChannel !== snapshot.versionChannel) throw Error('DSPY_CAPTURE_VERSION_MISMATCH');
const now = new Date().toISOString();
const freshness = assessPackageResearchFreshnessV1({
  installedVersion: installed.dspy, lockedVersion: null, upstreamVersion: release.tag_name,
  documentationVersion: snapshot.versionChannel, publishedAt: release.published_at, retrievedAt: capture.generatedAt,
  sourceRevision: 'sha256:' + createHash('sha256').update(corpus).digest('hex'), now, windowMonths: 3,
});
const receipt = { schema: 'atlas.package-research-freshness-observation.v1', package: 'dspy',
  environment: 'isolated-gepa-proof-venv', installed, releaseUrl: release.html_url,
  documentationUrl: 'https://dspy.ai/3.5.0/', freshness,
  historicalSnapshotModified: false, canonicalAuthority: false, datastoreWrites: false };
writeFileSync(output, JSON.stringify(receipt, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ installed, status: freshness.status, matches: freshness.documentationMatchesInstalled }));
