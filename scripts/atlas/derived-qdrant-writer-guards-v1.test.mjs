import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WRITERS = [
  '../../sveltekit-frontend/src/routes/api/codebase-index/index-stream/+server.ts',
  '../../sveltekit-frontend/scripts/batch-upsert-codeintel.mjs',
  '../../sveltekit-frontend/scripts/mirror-qdrant-to-postgres.ts',
];

const INVALIDATED_COLS = [
  'content_hash',
  'source_revision',
  'workspace_revision',
  'representation_revision',
  'lineage_binding_checksum',
  'lineage_producer_revision',
];

for (const rel of WRITERS) {
  test(`derived Qdrant writer protects canonical authority and invalidates revisions: ${rel}`, () => {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    // Must invalidate all 6 revision/binding columns to NULL when incoming content differs
    for (const col of INVALIDATED_COLS) {
      const re = new RegExp(
        `${col}\\s*=\\s*CASE\\s+WHEN\\s+EXCLUDED\\.content\\s+IS\\s+DISTINCT\\s+FROM\\s+codebase_chunk_index\\.content\\s+THEN\\s+NULL\\s+ELSE`,
      );
      assert.match(src, re, `missing NULL invalidation for ${col} in ${rel}`);
    }
    // Must refuse overwriting content on canonical source_revision-bound or EG2-owned rows
    assert.match(
      src,
      /WHERE\s+codebase_chunk_index\.content\s+IS\s+NOT\s+DISTINCT\s+FROM\s+EXCLUDED\.content\s+OR\s+\(codebase_chunk_index\.source_revision\s+IS\s+NULL\s+AND\s+NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+codebase_chunk_eg2_embeddings\s+e\s+WHERE\s+e\.source_id\s*=\s*codebase_chunk_index\.id\s*\)\)/,
      `missing canonical-authority WHERE guard in ${rel}`,
    );
  });
}

test('mirror-qdrant-to-postgres never writes unverified derived content_hash on changed content', () => {
  const src = readFileSync(
    new URL('../../sveltekit-frontend/scripts/mirror-qdrant-to-postgres.ts', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(
    src,
    /content_hash\s*=\s*CASE\s+WHEN\s+EXCLUDED\.content\s+IS\s+DISTINCT\s+FROM\s+codebase_chunk_index\.content\s+THEN\s+EXCLUDED\.content_hash/,
  );
});
