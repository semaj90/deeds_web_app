import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertAllowedEg2CollectionV1,
  buildEg2Turbo8FanoutPayloadV1,
  fanoutBatchToQdrantV1,
} from './project-eg2-turbo8-lexical-ast-symbol-fanout-v1.mjs';

const WS = `sha256:${'a'.repeat(64)}`;
const SRC_REV = `sha256:${'b'.repeat(64)}`;

test('refuses EG1 or unknown Qdrant collections', () => {
  assert.throws(() => assertAllowedEg2CollectionV1('codebase_chunks_768'), /UNALLOWED_OR_NON_EG2_COLLECTION/);
  assert.throws(() => assertAllowedEg2CollectionV1('unknown_col'), /UNALLOWED_OR_NON_EG2_COLLECTION/);
  assert.equal(assertAllowedEg2CollectionV1('codebase_chunks_eg2_768_turbo8'), 'codebase_chunks_eg2_768_turbo8');
  assert.equal(assertAllowedEg2CollectionV1('codebase_chunks_eg2_mrl512_turbo8'), 'codebase_chunks_eg2_mrl512_turbo8');
});

test('refuses invalid workspace revision, wrong model revision, and wrong representation', () => {
  const baseChunk = {
    source_id: '0000136c-8cbb-4188-a860-28dce80d3b87',
    model_revision: 'eg2-trt-epcontext@sha256:actual',
    source_ref: 'a.ts',
    source_revision: SRC_REV,
    content_hash: 'h1',
  };
  assert.throws(() => buildEg2Turbo8FanoutPayloadV1({ chunk: baseChunk, workspaceRevision: 'bad' }), /INVALID_WORKSPACE_REVISION/);
  assert.throws(
    () => buildEg2Turbo8FanoutPayloadV1({ chunk: baseChunk, workspaceRevision: WS, expectedModelRevision: 'eg2-trt-epcontext@sha256:other' }),
    /MODEL_REVISION_MISMATCH/,
  );
  assert.throws(
    () => buildEg2Turbo8FanoutPayloadV1({ chunk: { ...baseChunk, representation_id: 'semantic_768' }, workspaceRevision: WS }),
    /REPRESENTATION_MISMATCH/,
  );
});

test('supports multiple packet memberships and clears removed symbol fields explicitly', () => {
  const payload = buildEg2Turbo8FanoutPayloadV1({
    workspaceRevision: WS,
    chunk: {
      source_id: '0000136c-8cbb-4188-a860-28dce80d3b87',
      model_revision: 'eg2-trt-epcontext@sha256:ca64164a',
      source_ref: 'sveltekit-frontend/src/lib/server/search.ts',
      source_revision: SRC_REV,
      content_hash: 'cafebabe',
      language: 'typescript',
      domain_id: 'retrieval',
      has_pg_fts: true,
      ast_symbols: [],
    },
    lineages: [
      { packet_key: 'pkt:b', canonical_chunk_id: 'chk:2' },
      { packet_key: 'pkt:a', canonical_chunk_id: 'chk:1' },
    ],
    symbols: [],
  });

  assert.deepEqual(payload.packet_keys, ['pkt:a', 'pkt:b']);
  assert.equal(payload.packet_key, 'pkt:a');
  assert.deepEqual(payload.stable_symbol_ids, []);
  assert.deepEqual(payload.symbol_version_ids, []);
  assert.deepEqual(payload.ast_symbols, []);
  assert.equal(payload.canonical_symbol_count, 0);
  assert.equal(payload.chunk_id, 'chk:1');
  assert.equal(payload.projection_revision, null);
  assert.equal(payload.mrl_transform_revision, null);
  assert.equal(payload.ordinal_epoch, null);
  assert.equal(payload.ordinal_map_sha256, null);
  assert.equal(payload.feature_label, null);
  assert.deepEqual(payload.ontology_concept_ids, []);
  assert.match(payload.payload_projection_sha256, /^sha256:[0-9a-f]{64}$/);
});

test('emits optional provenance payload fields deterministically when provided', () => {
  const mapSha = `sha256:${'c'.repeat(64)}`;
  const payload = buildEg2Turbo8FanoutPayloadV1({
    workspaceRevision: WS,
    projectionRevision: 'proj:eg2-turbo8-v2',
    mrlTransformRevision: 'eg2-mrl-prefix-l2-f32-v1',
    ordinalEpoch: 1,
    ordinalMapSha256: mapSha,
    chunk: {
      source_id: '0000136c-8cbb-4188-a860-28dce80d3b87',
      chunk_id: 'fullrepo:search.ts:0',
      model_revision: 'eg2-trt-epcontext@sha256:ca64164a',
      source_ref: 'sveltekit-frontend/src/lib/server/search.ts',
      source_revision: SRC_REV,
      content_hash: 'cafebabe',
      feature_label: 'db.postgresql.indexing',
      ontology_concept_ids: ['ATLASDOM:retrieval', 'ATLASDOM:database', 'ATLASDOM:retrieval'],
    },
  });

  assert.equal(payload.chunk_id, 'fullrepo:search.ts:0');
  assert.equal(payload.projection_revision, 'proj:eg2-turbo8-v2');
  assert.equal(payload.mrl_transform_revision, 'eg2-mrl-prefix-l2-f32-v1');
  assert.equal(payload.ordinal_epoch, 1);
  assert.equal(payload.ordinal_map_sha256, mapSha);
  assert.equal(payload.feature_label, 'db.postgresql.indexing');
  assert.deepEqual(payload.ontology_concept_ids, ['ATLASDOM:database', 'ATLASDOM:retrieval']);
  assert.match(payload.payload_projection_sha256, /^sha256:[0-9a-f]{64}$/);
});

test('fanoutBatchToQdrantV1 preserves 64-bit numeric IDs, skips missing/unchanged, and runs post-write readback', async () => {
  const largeId = '1844674407370955161';
  const recA = buildEg2Turbo8FanoutPayloadV1({
    workspaceRevision: WS,
    chunk: { source_id: '11111111-1111-1111-1111-111111111111', model_revision: 'm1', source_ref: 'a.ts', source_revision: SRC_REV, content_hash: 'h1', has_pg_fts: true },
  });
  const recLarge = buildEg2Turbo8FanoutPayloadV1({
    workspaceRevision: WS,
    chunk: { source_id: largeId, model_revision: 'm1', source_ref: 'b.ts', source_revision: SRC_REV, content_hash: 'h2', has_pg_fts: false },
  });
  const recMissing = buildEg2Turbo8FanoutPayloadV1({
    workspaceRevision: WS,
    chunk: { source_id: '33333333-3333-3333-3333-333333333333', model_revision: 'm1', source_ref: 'c.ts', source_revision: SRC_REV, content_hash: 'h3', has_pg_fts: false },
  });

  await assert.rejects(
    () => fanoutBatchToQdrantV1({ qdrantUrl: 'http://127.0.0.1:6333', collection: 'codebase_chunks_eg2_768_turbo8', records: [recA], apply: true, authorized: false }),
    /FANOUT_APPLY_UNAUTHORIZED/,
  );

  const stored = new Map([
    [recA.pg_id, { payload_projection_sha256: recA.payload_projection_sha256 }],
    [largeId, { payload_projection_sha256: 'sha256:old' }],
  ]);
  const bodies = [];
  const fetchImpl = async (url, init) => {
    bodies.push({ url, body: init.body });
    if (url.endsWith('/points')) {
      const items = [...stored.entries()].map(([id, payload]) =>
        /^\d+$/.test(id) ? `{"id":${id},"payload":${JSON.stringify(payload)}}` : `{"id":${JSON.stringify(id)},"payload":${JSON.stringify(payload)}}`,
      );
      return new Response(`{"result":[${items.join(',')}],"status":"ok"}`, { status: 200 });
    }
    const parsed = JSON.parse(init.body.replace(/"points":\[(\d{16,})\]/g, '"points":["$1"]'));
    stored.set(String(parsed.points[0]), { payload_projection_sha256: parsed.payload.payload_projection_sha256 });
    return new Response('{"result":{"status":"completed"},"status":"ok"}', { status: 200 });
  };

  const dry = await fanoutBatchToQdrantV1({
    qdrantUrl: 'http://127.0.0.1:6333',
    collection: 'codebase_chunks_eg2_768_turbo8',
    records: [recA, recLarge, recMissing],
    apply: false,
    fetchImpl,
  });
  assert.deepEqual(dry, { examined: 3, patched: 0, unchanged: 1, missing: 1, dryRunReady: 1, readbackVerified: 0, readbackMismatched: 0 });

  const applied = await fanoutBatchToQdrantV1({
    qdrantUrl: 'http://127.0.0.1:6333',
    collection: 'codebase_chunks_eg2_768_turbo8',
    records: [recA, recLarge, recMissing],
    apply: true,
    authorized: true,
    fetchImpl,
  });
  assert.deepEqual(applied, { examined: 3, patched: 1, unchanged: 1, missing: 1, dryRunReady: 0, readbackVerified: 1, readbackMismatched: 0 });
  assert.ok(bodies.some((b) => b.url.includes('/points/payload') && b.body.includes(`"points":[${largeId}]`)), '64-bit numeric ID rounded');
});
