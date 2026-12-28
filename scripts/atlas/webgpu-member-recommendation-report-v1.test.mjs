import test from 'node:test';
import assert from 'node:assert/strict';
import { fileMembers, recommend, leaveOneOut } from './webgpu-member-recommendation-report-v1.mjs';

test('fileMembers excludes tests whether flagged by isTest or file path', () => {
  const files = fileMembers([
    { subject: 'src/a.ts#1', object: 'GPUDevice.createBuffer' },
    { file: 'src/a.ts', subject: 'src/a.ts#2', object: 'GPUDevice.createShaderModule' },
    { file: 'src/a.spec.ts', subject: 'src/a.spec.ts#1', object: 'GPUDevice.destroy' },
    { file: 'src/b.ts', subject: 'src/b.ts#1', object: 'GPUBuffer.mapAsync', isTest: true },
  ]);
  assert.deepEqual([...files.keys()], ['src/a.ts']);
  assert.deepEqual([...files.get('src/a.ts')].sort(), ['GPUDevice.createBuffer', 'GPUDevice.createShaderModule']);
});

test('recommend suggests co-occurring member from similar files', () => {
  const files = new Map([
    ['a.ts', new Set(['m1', 'm2', 'm3'])],
    ['b.ts', new Set(['m1', 'm2', 'm3', 'm4'])],
    ['c.ts', new Set(['m5', 'm6', 'm7'])],
  ]);
  const out = recommend(files, 'a.ts', files.get('a.ts'), 2);
  assert.equal(out.cosine[0].member, 'm4');
  assert.deepEqual(out.cosine[0].because, ['b.ts']);
});

test('leaveOneOut reports skippedFiles and hit rates', () => {
  const files = new Map([
    ['small.ts', new Set(['m1', 'm2'])],
    ['a.ts', new Set(['m1', 'm2', 'm3'])],
    ['b.ts', new Set(['m1', 'm2', 'm3'])],
  ]);
  const ev = leaveOneOut(files, 2);
  assert.equal(ev.skippedFiles, 1);
  assert.equal(ev.trials, 6);
  assert.equal(ev.cosineHitRate, 1);
  assert.equal(ev.popularHitRate, 1);
});

test('leaveOneOut returns null rates when no eligible files exist', () => {
  const ev = leaveOneOut(new Map([['tiny.ts', new Set(['m1'])]]), 5);
  assert.equal(ev.trials, 0);
  assert.equal(ev.skippedFiles, 1);
  assert.equal(ev.cosineHitRate, null);
  assert.equal(ev.popularHitRate, null);
});
