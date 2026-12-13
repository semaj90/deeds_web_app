import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('langextract-canonical-pipeline fails closed instead of incrementing fake writtenCount', () => {
  const src = fs.readFileSync(path.join(root, 'scripts/phase85/langextract-canonical-pipeline.mjs'), 'utf8');
  assert.match(src, /CANONICAL_EXTRACTION_WRITER_NOT_WIRED/);
  assert.doesNotMatch(src, /writtenCount\+\+/);
});

test('restore-mirrors-from-postgres uses wait=true, avoids dry-run false upserts, and does not duplicate content_embedding', () => {
  const src = fs.readFileSync(path.join(root, 'scripts/atlas/restore-mirrors-from-postgres.mjs'), 'utf8');
  assert.doesNotMatch(src, /\?wait=false/);
  assert.match(src, /\?wait=true/);
  assert.doesNotMatch(src, /qdrantUpserted \|\| postgresRows/);
  assert.doesNotMatch(src, /error:\s*parsePgVector\(row\.content_embedding\)/);
  assert.doesNotMatch(src, /signature:\s*parsePgVector\(row\.content_embedding\)/);
});
