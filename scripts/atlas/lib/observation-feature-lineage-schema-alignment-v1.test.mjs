import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (relativePath) => readFile(path.join(root, relativePath), 'utf8');

test('lineage migration stays additive, nullable, and explicitly unapplied', async () => {
  const [migration, registryText, drizzleschema, ownerAudit] = await Promise.all([
    read('sveltekit-frontend/drizzle/manual/20261008_atlas_observation_feature_lineage_v1.sql'),
    read('sveltekit-frontend/drizzle/sidecar-migrations.json'),
    read('sveltekit-frontend/src/lib/server/db/schema/atlas-observation-feature-rows.ts'),
    read('scripts/atlas/audit-atlas-migration-owners.mjs'),
  ]);
  const registry = JSON.parse(registryText);
  const entry = registry.sidecars.find(({ file }) => file === 'manual/20261008_atlas_observation_feature_lineage_v1.sql');

  assert.match(migration, /ADD COLUMN IF NOT EXISTS source_revision text/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS registry_revision text/i);
  assert.doesNotMatch(migration, /NOT NULL|DEFAULT\s+|UPDATE\s+public\.atlas_observation_feature_rows/i);
  assert.doesNotMatch(migration, /workspace_revision/i);
  assert.equal(entry?.status, 'planned_sidecar');
  assert.equal(entry?.appliedBy, null);
  assert.equal(entry?.appliedAt, null);
  assert.match(drizzleschema, /sourceRevision:\s*text\('source_revision'\)/);
  assert.match(drizzleschema, /registryRevision:\s*text\('registry_revision'\)/);
  assert.match(ownerAudit, /20261008_atlas_observation_feature_lineage_v1\.sql/);
});

test('ORF row identity proposal matches Drizzle and rollback preserves recorded data', async () => {
  const [up, down, schema, registryText] = await Promise.all([
    read('sveltekit-frontend/drizzle/manual/20261229_atlas_observation_row_identity_v1_PROPOSAL.sql'),
    read('sveltekit-frontend/drizzle/manual/20261229_atlas_observation_row_identity_v1_PROPOSAL.rollback.sql'),
    read('sveltekit-frontend/src/lib/server/db/schema/atlas-observation-feature-rows.ts'),
    read('sveltekit-frontend/drizzle/sidecar-migrations.json'),
  ]);
  const proposal = JSON.parse(registryText).sidecars.find(({ file }) =>
    file === 'manual/20261229_atlas_observation_row_identity_v1_PROPOSAL.sql');
  assert.equal(proposal?.status, 'proposal_only');
  assert.equal(proposal?.appliedAt, null);
  assert.match(up, /ADD COLUMN row_ordinal bigint,\s*ADD COLUMN row_identity_checksum text/);
  assert.match(schema, /rowOrdinal: bigint\('row_ordinal', \{ mode: 'number' \}\)/);
  assert.match(schema, /rowIdentityChecksum: text\('row_identity_checksum'\)/);
  for (const name of [
    'atlas_observation_feature_rows_row_ordinal_uint32',
    'atlas_observation_feature_rows_row_identity_checksum_len',
  ]) {
    assert.ok(up.includes(name));
    assert.ok(schema.includes(name));
  }
  assert.doesNotMatch(up, /\b(?:CREATE INDEX|UPDATE|INSERT|DELETE|BACKFILL)\b/i);
  assert.match(down, /LOCK TABLE public\.atlas_observation_feature_rows IN ACCESS EXCLUSIVE MODE;[\s\S]+WHERE row_ordinal IS NOT NULL OR row_identity_checksum IS NOT NULL[\s\S]+ORF_ROW_IDENTITY_PRESENT_ROLLBACK_REFUSED[\s\S]+DROP COLUMN row_identity_checksum,\s*DROP COLUMN row_ordinal/);
  assert.doesNotMatch(down, /\bCASCADE\b/i);
});

test('all existing ORF writers persist and update both lineage revisions', async () => {
  const writers = [
    {
      file: 'scripts/atlas/materialize-observation-feature-rows.mjs',
      sourceBinding: 'projection.sourceRevision',
      registryBinding: 'projection.registryRevision',
      digestBinding: 'projection.inputDigest',
    },
    {
      file: 'sveltekit-frontend/src/lib/server/atlas/materializers/observation-feature-materializer.ts',
      sourceBinding: 'projection.sourceRevision',
      registryBinding: 'projection.registryRevision',
      digestBinding: 'projection.inputDigest',
    },
    {
      file: 'packages/parent-atlas/src/core/observation-feature-repository.ts',
      sourceBinding: 'row.source_revision',
      registryBinding: 'row.registry_revision',
      digestBinding: 'featureRowChecksum',
    },
  ];

  for (const writer of writers) {
    const source = await read(writer.file);
    assert.match(source, /source_revision/);
    assert.match(source, /registry_revision/);
    assert.ok(source.includes(writer.sourceBinding), `${writer.file} binds source revision`);
    assert.ok(source.includes(writer.registryBinding), `${writer.file} binds registry revision`);
    assert.ok(source.includes(writer.digestBinding), `${writer.file} binds feature digest`);
  }

  const legacyCli = await read('scripts/atlas/materialize-observation-feature-rows.mjs');
  assert.match(legacyCli, /SOURCE_RECEIPT_VERIFIER_WIRED\s*=\s*false/);
  assert.match(legacyCli, /SOURCE_VERSION_RECEIPT_VERIFIER_UNAVAILABLE/);
  assert.match(legacyCli, /'source_version_receipt_id',[\s\S]*?'row_ordinal',[\s\S]*?'row_identity_checksum'/);
  assert.match(legacyCli, /ORF_STORAGE_LINEAGE_CONTRACT_INCOMPLETE/);
});

test('approval generator withholds executable requests for deployed, partial, and incompatible schema', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'atlas-orf-approval-'));
  try {
    const catalogPath = '.tmp/review/wave35-pg18-catalog-bounded-readonly-v1.json';
    const writeJson = async (relativePath, value) => {
      const target = path.join(cwd, relativePath);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, JSON.stringify(value));
    };
    const table = 'atlas_observation_feature_rows';
    const columns = Object.entries({
      query_sha256: 'text', query_vector_sha256: 'text', feature_abi_revision: 'text',
      feature_mask_u16: 'int4', ordinal_epoch: 'text', ordinal_map_sha256: 'text',
      feature_values: 'jsonb', feature_provenance: 'jsonb',
    }).map(([column_name, udt_name]) => ({ table_name: table, column_name, udt_name }));
    const catalog = {
      mode: 'READ_ONLY', writesPerformed: false, tables: [table], columns,
      constraints: [{ table_name: table, conname: 'atlas_observation_query_features_v1_check' }],
    };
    await writeJson(catalogPath, catalog);
    await writeJson('.tmp/review/wave48-exact-lineage-canaries-admitted-v8.json', {
      mode: 'PROPOSAL_ONLY', writesPerformed: false, workspace: 'sha256:' + 'a'.repeat(64), proposals: [],
    });
    await writeJson('.tmp/review/wave35-persist03-source-receipt-owner-audit-20261229-v1.json', {
      writesPerformed: false, verifierWired: false,
    });
    for (const suffix of ['.sql', '.rollback.sql']) {
      const relativePath = 'sveltekit-frontend/drizzle/manual/20261229_atlas_observation_row_identity_v1_PROPOSAL' + suffix;
      const target = path.join(cwd, relativePath);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, await read(relativePath));
    }
    const run = () => {
      const output = JSON.parse(execFileSync(process.execPath,
        [path.join(root, 'scripts/atlas/prepare-wave35-operator-approvals-v1.mjs')], { cwd, encoding: 'utf8' }));
      assert.equal(output.authorized, false);
      assert.equal(output.writesPerformed, false);
      return Object.fromEntries(output.requests.map(request => [request.operation, request]));
    };
    const result = run();
    assert.equal(result.QUERY_FEATURE_SCHEMA_MIGRATION.status, 'PRESENT_AT_CATALOG_READBACK');
    assert.equal(result.QUERY_FEATURE_SCHEMA_MIGRATION.up, undefined);
    assert.equal(result.ORF_ROW_IDENTITY_SCHEMA_MIGRATION.status, 'PROPOSAL_REVIEW');
    assert.equal(result.ORF_ROW_IDENTITY_SCHEMA_MIGRATION.applyEligible, false);
    assert.equal(result.LINEAGE_CAS.status, 'BLOCKED');
    assert.equal(result.LINEAGE_CAS.proposedRows, 0);

    columns.push({ table_name: table, column_name: 'row_ordinal', udt_name: 'int8' });
    await writeJson(catalogPath, catalog);
    assert.equal(run().ORF_ROW_IDENTITY_SCHEMA_MIGRATION.status, 'BLOCKED_SCHEMA_RECONCILIATION');

    columns.find(column => column.column_name === 'feature_mask_u16').udt_name = 'text';
    await writeJson(catalogPath, catalog);
    const incompatible = run().QUERY_FEATURE_SCHEMA_MIGRATION;
    assert.equal(incompatible.status, 'BLOCKED_SCHEMA_RECONCILIATION');
    assert.deepEqual(incompatible.incompatibleFields,
      [{ column: 'feature_mask_u16', expected: 'int4', observed: 'text' }]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('AST prefill reads packet source_revision without substituting content or workspace hashes', async () => {
  const source = await read('scripts/atlas/run-ast-entity-prefill-yaml.mjs');
  const aggregation = await read('scripts/atlas/aggregate-observation-feature-plan.mjs');
  const compiler = await read('packages/parent-atlas/src/core/observation-feature-compiler.ts');
  const projection = await read('sveltekit-frontend/src/lib/server/atlas/contracts/observation-feature-projection-v1.ts');
  const packetQuery = source.match(/const sql = `SELECT packet_key, source_ref,[\s\S]*?FROM atlas_packets/);

  assert.ok(packetQuery, 'AST packet query exists');
  assert.match(packetQuery[0], /\n\s*source_revision,/);
  assert.doesNotMatch(packetQuery[0], /COALESCE|content_hash|sha256\s*,|workspace_revision.*source_revision/i);
  assert.match(source, /sourceBytesMatchRevisionV1\(sourceBytes, packet\.source_revision\)/);
  assert.match(source, /isSha256SourceRevisionV1\(packet\.source_revision\)/);
  assert.match(source, /revisionQualifiedFiles\s*\+=\s*1/);
  assert.ok(aggregation.includes('return !/^sha256:[a-f0-9]{64}$/.test(revision);'));
  assert.match(compiler, /registry_revision:\s*revision/);
  assert.match(projection, /featureRevision:\s*z\.string\(\)\.min\(1\)/);
  assert.match(projection, /registryRevision:\s*z\.string\(\)\.min\(1\)/);
});

test('live profile readback never substitutes producer revision for feature or ontology revision', async () => {
  const source = await read('scripts/atlas/audit-chunk-retrieval-profile-live-readback-v1.mjs');

  assert.match(source, /const featureRevision = row\.observation_feature_revision \|\| null;/);
  assert.doesNotMatch(source, /observation_feature_revision \|\| row\.observation_producer_revision/);
  assert.doesNotMatch(source, /ontologyRevision:\s*row\.observation_producer_revision/);
  assert.match(source, /ontology:\s*undefined,/);
});
