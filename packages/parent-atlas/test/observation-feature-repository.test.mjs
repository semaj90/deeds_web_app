import assert from 'node:assert/strict';
import test from 'node:test';

import { createObservationFeatureRepository } from '../dist/index.js';

const schema = { schema: 'PACKET_KEY_ORF_V1' };
const checksum = 'a'.repeat(64);

function row(workspaceRevision = '17') {
  return {
    schema: 'atlas.observation-feature-row.v1',
    candidate_id: 'candidate-1',
    row_ordinal: 0,
    source_ref: 'src/example.ts',
    source_revision: 'source-r1',
    workspace_revision: workspaceRevision,
    row_identity_checksum: checksum,
    registry_revision: 'registry-r1',
    ast_features: [],
    ontology_features: [],
    langextract_features: [],
    graph_features: [],
    cluster_features: [],
    context_features: [],
    qdrant_tags: [],
    observation_refs: ['observation-1'],
    canonical_authority: false,
  };
}

test('repository requires an explicit packet-key schema opt-in', () => {
  assert.throws(() => createObservationFeatureRepository({}), /SCHEMA_OPT_IN_REQUIRED/);
  assert.throws(() => createObservationFeatureRepository({}, { schema: 'LEGACY_CANDIDATE_VECTOR_V1' }), /SCHEMA_OPT_IN_REQUIRED/);
});

test('writer preserves opaque workspace revision strings exactly', async () => {
  const calls = [];
  const client = {
    query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes('information_schema.columns')) return { rows: [{ column_name: 'row_ordinal' }, { column_name: 'row_identity_checksum' }] };
      if (sql.includes('INSERT INTO atlas_observation_feature_rows')) return { rows: [{ packet_key: 'packet-1' }], rowCount: 1 };
      return { rows: [], rowCount: null };
    },
    release() {},
  };
  let verified;
  const repository = createObservationFeatureRepository({
    connect: async () => client,
  }, {
    ...schema,
    verifySourceReceipt: async (input) => { verified = input; return true; },
  });

  await repository.upsertFeatureRow({
    row: row('workspace-r1'),
    packetKey: 'packet-1',
    featureRevision: 'features-r1',
    sourceVersionReceiptId: 'receipt-1',
  });
  const insert = calls.find(({ sql }) => sql.includes('INSERT INTO atlas_observation_feature_rows'));
  assert.equal(insert.values[2], 0);
  assert.equal(insert.values[3], checksum);
  assert.equal(insert.values[5], 'source-r1');
  assert.equal(insert.values[6], 'registry-r1');
  assert.equal(insert.values[7], 'receipt-1');
  assert.equal(insert.values[8], 'workspace-r1');
  assert.equal(verified.sourceVersionReceiptId, 'receipt-1');
  assert.equal(verified.packetKey, 'packet-1');
  assert.equal(calls.some(({ sql }) => sql === 'BEGIN'), true);
  assert.equal(calls.some(({ sql }) => sql === 'COMMIT'), true);
  const statement = insert.sql;
  for (const column of [
    'row_ordinal',
    'row_identity_checksum',
    'source_revision',
    'registry_revision',
    'source_version_receipt_id',
    'workspace_revision',
    'representation_id',
    'representation_revision',
    'tree_node_id',
  ]) {
    assert.match(statement, new RegExp(`${column} = EXCLUDED\\.${column}`));
  }
});

test('writer refuses to connect without an independent source-receipt verifier', async () => {
  let connects = 0;
  const repository = createObservationFeatureRepository({ connect: async () => { connects += 1; throw new Error('unexpected connect'); } }, schema);
  await assert.rejects(repository.upsertFeatureRow({
    row: row('workspace-r1'), packetKey: 'packet-1', featureRevision: 'features-r1', sourceVersionReceiptId: 'receipt-1',
  }), /SOURCE_RECEIPT_VERIFIER_UNAVAILABLE/);
  assert.equal(connects, 0);
});

test('writer requires both row-identity columns before the upsert', async () => {
  const calls = [];
  const repository = createObservationFeatureRepository({
    connect: async () => ({
      query: async (sql) => {
        calls.push(sql);
        if (sql.includes('information_schema.columns')) return { rows: [{ column_name: 'row_ordinal' }] };
        return { rows: [], rowCount: 1 };
      },
      release() {},
    }),
  }, { ...schema, verifySourceReceipt: async () => true });

  await assert.rejects(repository.upsertFeatureRow({
    row: row('workspace-r1'), packetKey: 'packet-1', featureRevision: 'features-r1', sourceVersionReceiptId: 'receipt-1',
  }), /LINEAGE_SCHEMA_V2_NOT_DEPLOYED/);
  assert.equal(calls.some((sql) => sql.includes('INSERT INTO atlas_observation_feature_rows')), false);
  assert.equal(calls.at(-1), 'ROLLBACK');
});

test('candidate lookup rejects an empty explicit revision instead of dropping the filter', async () => {
  let calls = 0;
  const repository = createObservationFeatureRepository({ query: async () => { calls += 1; return { rows: [] }; } }, schema);

  await assert.rejects(repository.findCandidates({
    featureRevision: 'features-r1',
    workspaceRevision: '   ',
  }), /WORKSPACE_REVISION_REQUIRED/);
  assert.equal(calls, 0);
});

test('candidate lookup binds an opaque workspace revision exactly as text', async () => {
  let captured;
  const repository = createObservationFeatureRepository({
    query: async (_sql, values) => {
      captured = values;
      return { rows: [] };
    },
  }, schema);

  await repository.findCandidates({ featureRevision: 'features-r1', workspaceRevision: 'workspace-r1' });
  assert.equal(captured[1], 'workspace-r1');
});

test('semantic search remains owned by the canonical vector lane', async () => {
  const repository = createObservationFeatureRepository({ query: async () => ({ rows: [] }) }, schema);
  await assert.rejects(repository.exactSemanticSearch(), /OWNED_BY_CANONICAL_VECTOR_LANE/);
});
