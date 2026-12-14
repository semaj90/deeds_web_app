import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyEg2Turbo8ProjectionInputV1,
  requireExplicitDatabaseUrl,
} from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const fp32Input = {
  projection_input_owner: 'public.codebase_chunk_eg2_embeddings.embedding_fp32',
  projection_input_precision: 'FP32',
};

test('Turbo8 registration requires explicit database configuration', () => {
  assert.throws(
    () => requireExplicitDatabaseUrl({}),
    /DATABASE_URL_REQUIRED_FOR_EG2_TURBO8_REGISTRATION/,
  );
  assert.equal(
    requireExplicitDatabaseUrl({ DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/fixture' }),
    'postgresql://fixture:fixture@127.0.0.1/fixture',
  );
});

test('Turbo8 precision gate accepts only the canonical FP32 projection input', () => {
  assert.equal(classifyEg2Turbo8ProjectionInputV1(fp32Input), 'QUALIFIED_FP32');
  assert.equal(classifyEg2Turbo8ProjectionInputV1(null), 'MISSING');
  assert.equal(classifyEg2Turbo8ProjectionInputV1({}), 'MISSING');
  assert.equal(classifyEg2Turbo8ProjectionInputV1({
    ...fp32Input,
    projection_input_precision: 'FP16',
  }), 'MISMATCH');
  assert.equal(classifyEg2Turbo8ProjectionInputV1({
    ...fp32Input,
    projection_input_owner: 'public.codebase_chunk_index.content_embedding_768',
  }), 'MISMATCH');
});
