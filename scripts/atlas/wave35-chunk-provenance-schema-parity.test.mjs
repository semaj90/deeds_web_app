import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');
const schema = read('sveltekit-frontend/src/lib/server/db/schema-postgres.ts');
const sidecar = JSON.parse(read('sveltekit-frontend/drizzle/sidecar-migrations.json'));
const forwardDraft = read('sveltekit-frontend/drizzle/manual/20261226_codebase_chunk_structural_provenance_DRAFT.sql');
const rollbackDraft = read('sveltekit-frontend/drizzle/manual/20261226_codebase_chunk_structural_provenance_ROLLBACK_DRAFT.sql');

test('existing metadata JSONB remains the structural provenance owner', () => {
  const start = schema.indexOf('export const codebaseChunkIndex = pgTable(');
  const end = schema.indexOf('\n});', start);
  const owner = schema.slice(start, end);
  assert.match(owner, /metadata:\s*jsonb\('metadata'\)/);
  for (const column of ['byte_start', 'byte_end', 'chunk_content_sha256', 'tokenizer_revision', 'extraction_recipe_revision']) {
    assert.doesNotMatch(owner, new RegExp(`['\"]${column}['\"]`));
  }
});

test('superseded DDL is not registered as an applicable sidecar migration', () => {
  const entry = sidecar.sidecars.find((item) => item.file === 'manual/20261226_codebase_chunk_structural_provenance_DRAFT.sql');
  assert.ok(entry);
  assert.equal(entry.status, 'superseded');
  assert.match(entry.reason, /DO NOT APPLY/);
  assert.match(entry.reason, /metadata\.source_span/);
  assert.match(forwardDraft, /^-- SUPERSEDED — DO NOT APPLY\./);
  assert.match(rollbackDraft, /^-- SUPERSEDED — DO NOT APPLY\./);
});

test('live JSONB audit measures span shape and row identity before any schema proposal', () => {
  const audit = read('scripts/atlas/audit-wave35-schema-gaps-v1.mjs');
  for (const predicate of ['source_span_objects', 'span_length_matches_content', 'span_digest_well_formed',
    'source_ref_matches', 'source_revision_matches', 'explicitly_unadmitted', 'tokenizer_revision_keys',
    'extraction_recipe_revision_keys']) {
    assert.match(audit, new RegExp(`AS ${predicate}`));
  }
});

test('index writer persists recipe provenance in metadata without separate SQL columns', () => {
  const writer = read('scripts/atlas/index-full-repo-for-search.mjs');
  assert.match(writer, /buildChunkExtractionRecipeRevisionV1\(/);
  assert.match(writer, /source_ref:\s*relPath,\s*\.\.\.buildChunkProvenanceMetadataV1\(/);
  assert.match(writer, /metadata\s*= EXCLUDED\.metadata/);
  assert.doesNotMatch(writer, /INSERT INTO codebase_chunk_index\s*\([^)]*byte_start/s);
});
