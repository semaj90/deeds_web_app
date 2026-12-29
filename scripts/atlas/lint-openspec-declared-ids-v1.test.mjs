import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runLint, scanTasksMarkdownForDuplicates } from './lint-openspec-declared-ids-v1.mjs';

test('detects same-file duplicate alnum and numeric declared_ids', () => {
  const md = [
    '- [ ] ABC-01 first task',
    '- [x] **ABC-01** duplicate task',
    '- [ ] 15.1 first numeric',
    '- [ ] 15.1 second numeric',
    '- [ ] UNIQUE-99 fine',
    '  - plain prose bullet without id',
  ].join('\n');
  const dups = scanTasksMarkdownForDuplicates('openspec/changes/demo/tasks.md', md);
  assert.deepEqual(
    dups.map((d) => ({ id: d.declared_id, lines: d.lines })),
    [
      { id: '15.1', lines: [3, 4] },
      { id: 'ABC-01', lines: [1, 2] },
    ]
  );
});

test('ratchet baseline allows known pairs and fails only on new duplicates', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'decl-lint-'));
  try {
    const dir = path.join(tmp, 'openspec', 'changes', 'alpha');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tasks.md'),
      ['- [ ] OLD-01 a', '- [ ] OLD-01 b', '- [ ] NEW-02 a', '- [ ] NEW-02 b'].join('\n'),
      'utf8'
    );
    const baseline = path.join(tmp, 'baseline.json');
    fs.writeFileSync(
      baseline,
      JSON.stringify({ pairs: [{ change_id: 'alpha', declared_id: 'OLD-01' }] }),
      'utf8'
    );

    const ratchet = runLint({ rootDir: tmp, baselinePath: baseline });
    assert.equal(ratchet.ok, false);
    assert.equal(ratchet.totalDuplicatePairs, 2);
    assert.equal(ratchet.newDuplicatePairs, 1);
    assert.equal(ratchet.newDuplicates[0].declared_id, 'NEW-02');

    fs.writeFileSync(path.join(dir, 'tasks.md'), ['- [ ] OLD-01 a', '- [ ] OLD-01 b'].join('\n'), 'utf8');
    assert.equal(runLint({ rootDir: tmp, baselinePath: baseline }).ok, true);
    assert.equal(runLint({ rootDir: tmp, strict: true }).ok, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
