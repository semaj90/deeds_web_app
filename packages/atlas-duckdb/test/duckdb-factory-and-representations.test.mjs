import test from 'node:test';
import assert from 'node:assert/strict';

import { createAtlasDuckDB } from '../dist/database.js';
import { buildVectorSnapshot } from '../dist/vector-snapshots.js';

const BLOCKED_EG2_AND_LATENT_IDS = [
  'semantic_768_eg2_trt_rtx_v1',
  'embeddinggemma2-q8-challenger',
  'semantic_mrl_512',
  'semantic_mrl_256',
  'semantic_mrl_128',
  'latent_256',
  'latent_128',
  'latent_64',
];

test('createAtlasDuckDB opens in-memory native DuckDB and computes array_cosine_similarity', async () => {
  const db = await createAtlasDuckDB({ databasePath: ':memory:' });
  try {
    const basic = await db.connection.query('SELECT 42 AS ok');
    assert.equal(basic[0]?.ok, 42);

    const cos = await db.connection.query(
      'SELECT array_cosine_similarity([1.0, 0.0, 0.0, 0.0]::FLOAT[4], [1.0, 0.0, 0.0, 0.0]::FLOAT[4]) AS sim',
    );
    assert.ok(Math.abs(Number(cos[0]?.sim) - 1.0) < 1e-6);
  } finally {
    await db.close();
  }
});

test('createAtlasDuckDB refuses readOnly with :memory:', async () => {
  await assert.rejects(
    () => createAtlasDuckDB({ readOnly: true, databasePath: ':memory:' }),
    /DUCKDB_READ_ONLY_IN_MEMORY_UNSUPPORTED/,
  );
});

test('buildVectorSnapshot refuses all 8 blocked EG2/MRL/latent representations and dimension mismatches', async () => {
  const db = await createAtlasDuckDB({ databasePath: ':memory:' });
  try {
    for (const repId of BLOCKED_EG2_AND_LATENT_IDS) {
      await assert.rejects(
        () => buildVectorSnapshot(db.connection, 'canonical_pg', { representationId: repId }),
        new RegExp(`DUCKDB_VECTOR_REPRESENTATION_NOT_QUALIFIED:${repId}`),
      );
    }

    await assert.rejects(
      () => buildVectorSnapshot(db.connection, 'canonical_pg', { representationId: 'unknown_rep_999' }),
      /DUCKDB_VECTOR_REPRESENTATION_UNSUPPORTED:unknown_rep_999/,
    );

    await assert.rejects(
      () =>
        buildVectorSnapshot(db.connection, 'canonical_pg', {
          representationId: 'semantic_768',
          expectedDimension: 384,
        }),
      /DUCKDB_VECTOR_DIMENSION_REPRESENTATION_MISMATCH/,
    );
  } finally {
    await db.close();
  }
});
