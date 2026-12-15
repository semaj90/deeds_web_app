import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildIndex } from './openspec-task-fts-index-v1.mjs';
import { buildSymbolDomainFixtureCorpusV1, verifySymbolDomainFixtureCorpusV1,
  SYMBOL_DOMAIN_FIXTURE_ROOT_V1 as root } from './lib/symbol-domain-fixture-corpus-v1.mjs';

// Proposed expectations for review. The frozen eight-query release stays unchanged.
const cases = [
  ['lexical', 'retry_failed_job', 'python/retry_policy.py'],
  ['lexical', 'retryFailedJob', 'typescript/jobs.ts'],
  ['lexical', 'feature_label domain_class', 'sql/feature_label_registry.sql'],
  ['lexical', 'fixedNumericOrder', 'typescript/error_fix.ts'],
  ['semantic', 'retry failed backend jobs', 'python/retry_policy.py'],
  ['semantic', 'interactive retry panel', 'svelte/RetryPanel.svelte'],
  ['semantic', 'correct numeric sort ordering', 'typescript/error_fix.ts'],
  ['semantic', 'database domain label registry', 'sql/feature_label_registry.sql'],
  ['ast', 'Python function definition retry_failed_job', 'python/retry_policy.py'],
  ['ast', 'Svelte snippet retryButton', 'svelte/RetryPanel.svelte'],
  ['ast', 'SQL index idx_fixture_feature_domain_index', 'sql/feature_label_registry.sql'],
  ['ast', 'TypeScript function fixedNumericOrder', 'typescript/error_fix.ts'],
  ['symbol', 'repo-a resolveTask', 'repo-a/src/retry.ts'],
  ['symbol', 'repo-b resolveTask', 'repo-b/src/retry.ts'],
  ['symbol', 'RetryPanel retryNow', 'svelte/RetryPanel.svelte'],
  ['symbol', 'jobs.ts retryFailedJob declaration', 'typescript/jobs.ts'],
  ['ontology', 'ATLASLANG python', 'python/retry_policy.py'],
  ['ontology', 'frontend Svelte domain', 'svelte/RetryPanel.svelte'],
  ['ontology', 'database feature label concept', 'sql/feature_label_registry.sql'],
  ['ontology', 'ranking numeric order domain', 'typescript/error_fix.ts'],
  ['nary', 'Svelte call site to retry declaration', 'svelte/RetryPanel.svelte'],
  ['nary', 'retry call resolved declaration', 'typescript/jobs.ts'],
  ['nary', 'numeric ordering bug and corrected implementation', 'typescript/error_fix.ts'],
  ['nary', 'retry trigger call site declaration', 'svelte/RetryPanel.svelte'],
  ...['fictional nebula compiler', 'unseen lunar payment processor', 'missing quantum linker',
    'unregistered orbital scheduler', 'nonexistent plasma renderer', 'unknown asteroid database',
    'unrecorded stellar optimizer', 'unavailable imaginary service'].map(q => ['abstention', q, null]),
];
const receipt = await verifySymbolDomainFixtureCorpusV1();
const corpus = await buildSymbolDomainFixtureCorpusV1();
const docs = await Promise.all(corpus.files.map(async f => ({ id: f.path,
  text: `${f.path} ${(await readFile(path.join(root, f.path), 'utf8'))}` })));
const index = buildIndex(docs);
const results = cases.map(([lane, query, expected]) => {
  if (expected && !docs.some(d => d.id === expected)) throw new Error('CANARY_UNKNOWN_SOURCE');
  const hits = index.search(query, 3);
  return { lane, query, expected, lexicalTop3: hits.map(h => h.id),
    rank: expected ? hits.findIndex(h => h.id === expected) + 1 : null,
    requestedLaneAvailable: lane === 'lexical' ? true : false };
});
const byLane = Object.fromEntries([...new Set(results.map(r => r.lane))].map(lane => {
  const rows = results.filter(r => r.lane === lane);
  const positive = rows.filter(r => r.expected);
  return [lane, { queries: rows.length, requestedLaneAvailable: lane === 'lexical',
    lexicalHitsAt3: positive.filter(r => r.rank > 0).length,
    lexicalMrrAt3: positive.length ? positive.reduce((s, r) => s + (r.rank ? 1 / r.rank : 0), 0) / positive.length : null,
    negativeQueriesWithLexicalHits: rows.filter(r => !r.expected && r.lexicalTop3.length).length }];
}));
const digest = createHash('sha256').update(JSON.stringify(cases)).digest('hex');
console.log(JSON.stringify({ schema: 'atlas.symbol-domain-canary-proposal.v1',
  fixtureManifestSha256: receipt.manifestSha256, casesSha256: digest, fixtureOnly: true,
  trainingEligible: false, productionAdmission: false, writesPerformed: false, byLane, results }, null, 2));
