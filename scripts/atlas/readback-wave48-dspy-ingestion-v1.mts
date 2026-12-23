import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { classifyPageAdmission, loadLivePageState } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-admission-plan-v1.js';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const dir = '.tmp/review/wave48-dspy-ingestion-v2';
const sha = (b: Buffer | string) => 'sha256:' + createHash('sha256').update(b).digest('hex');
const receipt = JSON.parse(readFileSync(dir + '/receipt.json', 'utf8'));
const bytes = readFileSync(dir + '/pages.ndjson');
if (sha(bytes) !== receipt.pagesSha256) throw Error('PROPOSAL_DIGEST');
const inputs = bytes.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
if (inputs.length !== receipt.pages || inputs.reduce((n, x) => n + x.chunks.length, 0) !== receipt.chunks)
  throw Error('PROPOSAL_COUNT');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 15000 });
const results: { url: string; classification: string; reasons: string[] }[] = [];
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (const input of inputs) {
    const state = await loadLivePageState(db, input);
    results.push({ url: input.page.url, ...classifyPageAdmission(input, state) });
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const counts = Object.fromEntries(['MISSING', 'CONFLICT', 'ALREADY_ADMITTED_EXACT']
  .map(status => [status, results.filter(r => r.classification === status).length]));
const report = { schema: 'atlas.wave48.dspy-ingestion-readback.v1', proposalSha256: sha(bytes),
  pages: inputs.length, chunks: receipt.chunks, counts, results, databaseMode: 'READ_ONLY',
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, persistentWrites: false };
writeFileSync('.tmp/review/wave48-dspy-ingestion-readback-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(counts));
