import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { splitCodeIdentifierUnicodeV1 } from './unicode-identifier-split-v1.mjs';

const fixture = JSON.parse(
  readFileSync(resolve('scripts/atlas/fixtures/sk12-unicode-identifier-fixtures-v1.json'), 'utf8'),
);

test('SK-12 JS/TS Unicode identifier splitter matches all shared fixtures', () => {
  for (const row of fixture.cases) {
    assert.deepEqual(
      splitCodeIdentifierUnicodeV1(row.input),
      row.expected,
      `Mismatch for input: ${row.input}`,
    );
  }
});
