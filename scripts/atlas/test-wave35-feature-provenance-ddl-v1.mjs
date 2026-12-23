import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// Proposal only. Evaluate the proposed CHECK expression with read-only SELECTs.
const source = readFileSync('sveltekit-frontend/src/lib/server/atlas/features/contextual-25-to-rank-13-v1.ts', 'utf8');
const block = /export const ATLAS_RANK_FEATURE_NAMES_V1 = \[([\s\S]*?)\] as const/.exec(source);
if (!block) throw Error('FEATURE_ABI_MISSING');
const names = [...block[1].matchAll(/'([a-z0-9_]+)'/g)].map(m => m[1]);
if (names.length !== 13 || new Set(names).size !== 13) throw Error('FEATURE_ABI_INVALID');
const checks = names.map((name, i) => {
  const path = field => "'{observations," + name + "," + field + "}'";
  const value = field => 'feature_provenance #> ' + path(field);
  const text = field => 'feature_provenance #>> ' + path(field);
  return 'CASE WHEN (feature_mask_u16 & ' + (1 << i) + ') <> 0 THEN (' +
    'jsonb_typeof(' + value('producerRevision') + ") = 'string' AND length(btrim(" + text('producerRevision') + ')) > 0 AND ' +
    'jsonb_typeof(' + value('normalizationRevision') + ") = 'string' AND length(btrim(" + text('normalizationRevision') + ')) > 0 AND ' +
    'jsonb_typeof(' + value('evidenceRefs') + ") = 'array' AND jsonb_array_length(CASE WHEN jsonb_typeof(" +
    value('evidenceRefs') + ") = 'array' THEN " + value('evidenceRefs') + " ELSE '[]'::jsonb END) > 0 AND " +
    'NOT jsonb_path_exists(feature_provenance, \'$.observations.' + name + '.evidenceRefs[*] ? (@.type() != "string" || @ == "")\') AND ' +
    value('refusalReason') + " = 'null'::jsonb) ELSE true END";
});
const expr = "(query_sha256 IS NULL OR (feature_mask_u16 IS NOT NULL AND " +
  "feature_provenance ->> 'schema' = 'atlas.query-rank-feature-provenance.v1' AND " +
  checks.join(' AND ') + ') IS TRUE)';
const up = '-- PROPOSAL ONLY. Requires existing query-feature migration.\nALTER TABLE public.atlas_observation_feature_rows\n' +
  '  ADD CONSTRAINT atlas_observation_feature_evidence_v1_check CHECK ' + expr + ';\n';
const down = '-- PROPOSAL ONLY.\nALTER TABLE public.atlas_observation_feature_rows\n' +
  '  DROP CONSTRAINT atlas_observation_feature_evidence_v1_check;\n';
const sha = s => createHash('sha256').update(s).digest('hex');
const observation = { producerRevision: 'producer:1', normalizationRevision: 'norm:1', evidenceRefs: ['receipt:1'], refusalReason: null };
const base = { query_sha256: 'sha256:' + 'a'.repeat(64), feature_mask_u16: 1,
  feature_provenance: { schema: 'atlas.query-rank-feature-provenance.v1', observations: { [names[0]]: observation } } };
const altered = o => ({ ...base, feature_provenance: { ...base.feature_provenance, observations: { [names[0]]: o } } });
const cases = [
  ['static', { query_sha256: null, feature_mask_u16: null, feature_provenance: null }, true],
  ['valid-zero-observation', base, true],
  ['empty-object', { ...base, feature_provenance: {} }, false],
  ['missing-observation', altered({}), false],
  ['empty-evidence', altered({ ...observation, evidenceRefs: [] }), false],
  ['non-string-evidence', altered({ ...observation, evidenceRefs: [12] }), false],
  ['missing-producer', altered({ ...observation, producerRevision: null }), false],
  ['refusal-on-available', altered({ ...observation, refusalReason: 'missing' }), false],
  ['different-bit', { ...base, feature_mask_u16: 2 }, false],
  ['no-available-bits', { ...base, feature_mask_u16: 0 }, true],
  ...names.flatMap((name, i) => [
    ['valid-bit-' + i, { ...base, feature_mask_u16: 1 << i,
      feature_provenance: { ...base.feature_provenance, observations: { [name]: observation } } }, true],
    ['missing-bit-' + i, { ...base, feature_mask_u16: 1 << i,
      feature_provenance: { ...base.feature_provenance, observations: {} } }, false],
  ]),
];
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
const results = [];
let existing;
await db.connect();
try {
  await db.query('BEGIN READ ONLY');
  for (const [name, row, expected] of cases) {
    const { rows } = await db.query('SELECT COALESCE((' + expr + '), false) AS accepted FROM ' +
      'jsonb_to_record($1::jsonb) AS x(query_sha256 text, feature_mask_u16 integer, feature_provenance jsonb)',
      [JSON.stringify(row)]);
    if (rows[0].accepted !== expected) throw Error('PROVENANCE_CHECK_FAILED:' + name);
    results.push({ name, accepted: rows[0].accepted });
  }
  const catalog = await db.query("SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='atlas_observation_feature_rows' AND column_name='feature_provenance') AS present");
  if (!catalog.rows[0].present) throw Error('QUERY_FEATURE_MIGRATION_REQUIRED');
  const coverage = await db.query('SELECT count(*)::text AS query_rows, count(*) FILTER (WHERE NOT (' +
    expr + '))::text AS rejected FROM public.atlas_observation_feature_rows WHERE query_sha256 IS NOT NULL');
  existing = coverage.rows[0];
  await db.query('ROLLBACK');
} finally { await db.end(); }
writeFileSync('.tmp/review/wave35-feature-evidence-proposed-up.sql', up);
writeFileSync('.tmp/review/wave35-feature-evidence-proposed-down.sql', down);
writeFileSync('.tmp/review/wave35-feature-evidence-ddl-test-v3.json', JSON.stringify({
  schema: 'atlas.wave35.feature-evidence-ddl-test.v1', cases: results, upSha256: sha(up), downSha256: sha(down),
  existing, ddlApplied: false, writesPerformed: false, limitations: ['Checks evidence shape only. Independent source verification remains required.'],
}, null, 2) + '\n');
console.log(JSON.stringify({ passed: results.length, ddlApplied: false }));
