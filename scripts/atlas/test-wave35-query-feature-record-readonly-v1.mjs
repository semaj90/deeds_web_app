import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// Exercise PostgreSQL's actual record conversion without inserting any rows.
const digest = 'sha256:' + 'a'.repeat(64);
const fixture = { packet_key: 'fixture:read-only', feature_revision: digest, source_ref: 'fixture.ts',
  source_revision: digest, workspace_revision: digest, representation_revision: digest,
  ontology_classes: ['ATLASDOM:retrieval'], evidence_refs: ['fixture:evidence'],
  structural_flags: { hasCall: true }, query_sha256: digest, query_vector_sha256: null,
  feature_abi_revision: 'atlas-rank-features-v1', feature_mask_u16: 4096, ordinal_epoch: 'fixture:epoch',
  ordinal_map_sha256: digest, feature_values: [...Array(12).fill(null), 0],
  feature_provenance: { fixture: true } };
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 10000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS db, current_setting('transaction_read_only') AS ro")).rows[0];
  if (identity.db !== 'legal_ai_db' || identity.ro !== 'on') throw Error('READ_ONLY_DATABASE_REQUIRED');
  const result = (await db.query(`SELECT to_jsonb(r) AS row FROM
    jsonb_populate_record(NULL::public.atlas_observation_feature_rows, $1::jsonb) AS r`, [JSON.stringify(fixture)])).rows[0].row;
  for (const [key, value] of Object.entries(fixture)) {
    if (JSON.stringify(result[key]) !== JSON.stringify(value)) throw Error('RECORD_CONVERSION_MISMATCH:' + key);
  }
  await db.query('ROLLBACK');
  const receipt = { schema: 'atlas.wave35.query-feature-record-readonly.v1', fieldsVerified: Object.keys(fixture).length,
    fixtureSha256: 'sha256:' + createHash('sha256').update(JSON.stringify(fixture)).digest('hex'),
    validZeroPreserved: result.feature_values[12] === 0, nullPreserved: result.feature_values[0] === null,
    writesPerformed: false, insertExecutionProven: false, productionAdmission: false };
  writeFileSync('.tmp/review/wave35-query-feature-record-readonly-v1.json', JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
