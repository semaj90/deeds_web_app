import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const raw = readFileSync('.tmp/review/wave35-feature-observations-proposed-up.sql');
const match = /ADD CONSTRAINT atlas_observation_query_features_v1_check CHECK \(([\s\S]*?)\n  \);/.exec(raw.toString());
if (!match || /;|\b(?:INSERT|UPDATE|DELETE|ALTER|DROP)\b/i.test(match[1])) throw Error('CHECK_EXPRESSION_INVALID');
const expr = match[1];
const digest = 'sha256:' + 'a'.repeat(64);
const base = { query_sha256: digest, query_vector_sha256: digest, feature_abi_revision: 'atlas-rank-features-v1',
  feature_mask_u16: 1, ordinal_epoch: 'epoch-test', ordinal_map_sha256: digest,
  source_revision: digest, workspace_revision: digest, representation_revision: 'test',
  feature_values: [0, ...Array(12).fill(null)], feature_provenance: { test: true } };
const empty = { ...base, query_sha256: null, query_vector_sha256: null, feature_abi_revision: null,
  feature_mask_u16: null, ordinal_epoch: null, ordinal_map_sha256: null, feature_values: null, feature_provenance: null };
const cases = [
  ['static', empty, true], ['valid-zero', base, true],
  ['missing-value', { ...base, feature_values: Array(13).fill(null) }, false],
  ['unmasked-value', { ...base, feature_values: Array(13).fill(0) }, false],
  ['missing-query-vector', { ...base, query_vector_sha256: null }, false],
  ['wrong-abi', { ...base, feature_abi_revision: 'other' }, false],
  ['null-abi', { ...base, feature_abi_revision: null }, false],
  ['out-of-range-mask', { ...base, feature_mask_u16: 8192 }, false],
  ['short-vector', { ...base, feature_values: [0] }, false],
  ['partial-static', { ...empty, query_vector_sha256: digest }, false],
];
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
const results = [];
await db.connect();
try {
  await db.query('BEGIN READ ONLY');
  for (const [name, row, expected] of cases) {
    const { rows } = await db.query(`SELECT COALESCE((${expr}), false) AS accepted FROM
      jsonb_to_record($1::jsonb) AS x(query_sha256 text, query_vector_sha256 text, feature_abi_revision text,
      feature_mask_u16 integer, ordinal_epoch text, ordinal_map_sha256 text, source_revision text,
      workspace_revision text, representation_revision text, feature_values jsonb, feature_provenance jsonb)`,
      [JSON.stringify(row)]);
    if (rows[0].accepted !== expected) throw Error('CHECK_CASE_FAILED:' + name);
    results.push({ name, accepted: rows[0].accepted });
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const report = { schema: 'atlas.wave35.feature-ddl-expression-test.v1',
  proposalSha256: createHash('sha256').update(raw).digest('hex'), cases: results,
  liveDdlApplied: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-feature-ddl-expression-test-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ cases: results.length, passed: true, ddlApplied: false }));
