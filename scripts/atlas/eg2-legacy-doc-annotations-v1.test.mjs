import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ROOT, BEGIN, END, EG1_TERMS, EG2_LEGACY_DOCS, annotate, stripAnnotation, supersededLines, verifyDoc,
} from './eg2-legacy-doc-annotations-v1.mjs';
import { extractDocumentGovernanceFrontmatterV1 } from './document-governance-frontmatter-v1.mjs';

const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

test('annotation is idempotent and preserves the original body', () => {
  const body = '# Old\n\nUse `embeddinggemma:latest` via Ollama.\nOther text.\n';
  const once = annotate('docs/x.md', body);
  assert.equal(annotate('docs/x.md', once), once);
  assert.equal(stripAnnotation(once), body);
  assert.deepEqual(verifyDoc('docs/x.md', once), []);
});

test('a new EG1 line added to the body makes the block stale', () => {
  const once = annotate('docs/x.md', '# Old\nplain\n');
  assert.deepEqual(verifyDoc('docs/x.md', once + '\ncall http://127.0.0.1:11434/api/embed\n'), ['EG2_UPDATE_BLOCK_STALE']);
  assert.deepEqual(verifyDoc('docs/x.md', '# Old\n'), ['MISSING_LEGACY_FRONTMATTER', 'MISSING_EG2_UPDATE_BLOCK']);
});

for (const doc of EG2_LEGACY_DOCS) {
  test(`EG2 update applied: ${doc}`, () => {
    const text = read(doc);
    assert.deepEqual(verifyDoc(doc, text), [], 'run: node scripts/atlas/eg2-legacy-doc-annotations-v1.mjs --apply');

    const gov = extractDocumentGovernanceFrontmatterV1(text);
    assert.equal(gov.status, 'LEGACY_REFERENCE');
    assert.deepEqual(gov.topicIds, ['embedding.eg2-migration']);
    assert.equal(gov.validationStatus, 'NOT_CHECKED');

    const block = text.slice(text.indexOf(BEGIN), text.indexOf(END));
    for (const fact of ['google/embeddinggemma-2', 'semantic_768_eg2_trt_rtx_v1', 'frozen legacy', 'No new callers', 'content_embedding_768']) {
      assert.ok(block.includes(fact), `block states: ${fact}`);
    }
    // Every EG1 statement in the body is quoted as superseded in the block.
    const body = stripAnnotation(text);
    for (const line of supersededLines(body)) assert.ok(block.includes(`> - ${line}`), `superseded line listed: ${line}`);
    assert.ok(body.split('\n').filter((l) => EG1_TERMS.test(l)).length === 0 || supersededLines(body).length > 0);
  });
}

test('ONNX/LiteRT open items live in the OpenSpec change', () => {
  const tasks = read('openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md');
  for (const id of ['ONNX-CARRY-01', 'ONNX-CARRY-02', 'ONNX-CARRY-03', 'ONNX-CARRY-04', 'LITERT-01']) {
    assert.match(tasks, new RegExp(`- \\[[ x]\\] ${id} `), id);
  }
});
