// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { excludeLegacyDuplicateChunkSql } from './legacy-duplicate-chunk-filter-v1.js';

describe('excludeLegacyDuplicateChunkSql', () => {
  it('excludes legacy duplicate twins and retired obsidian-vault mirrors using relative_path', () => {
    const sql = excludeLegacyDuplicateChunkSql('c');
    expect(sql).toContain("c.relative_path NOT LIKE 'sveltekit-frontend/docs/obsidian-vault/%'");
    expect(sql).toContain("c.relative_path NOT LIKE 'docs/obsidian-vault/%'");
    expect(sql).toContain("legacy_twin.relative_path = 'sveltekit-frontend/' || c.relative_path");
    expect(sql).not.toContain('file_path');
  });

  it('rejects unsafe SQL aliases', () => {
    expect(() => excludeLegacyDuplicateChunkSql('c; DROP TABLE x')).toThrow('INVALID_SQL_ALIAS');
  });
});
