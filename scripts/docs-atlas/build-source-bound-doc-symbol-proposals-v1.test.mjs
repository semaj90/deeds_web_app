import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { buildSourceBoundDocSymbolProposalsV1 as build } from './build-source-bound-doc-symbol-proposals-v1.mjs';

test('joins exact UTF-8 symbol bytes and quarantines changed captures', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-doc-symbol-'));
  try {
    const text = 'é\nfunction hello() {}\n';
    const digest = createHash('sha256').update(text).digest('hex');
    const put = (path, data) => writeFile(join(root, path), data);
    await put('doc.md', text);
    await put('bad.md', 'changed');
    await put('taxonomy.yaml', '- group_id: api\n');
    await put('corpus.jsonl', [
      { source_id: 's', source_ref: 's:1', markdown_path: 'doc.md', content_hash: digest, url: 'https://example.org/doc' },
      { source_id: 's', source_ref: 's:2', markdown_path: 'bad.md', content_hash: digest, url: 'https://example.org/bad' }
    ].map(x => JSON.stringify(x)).join('\n'));
    await put('symbols.jsonl', JSON.stringify({ markdown_path: 'doc.md', source_revision: digest,
      markdown_line: 2, symbol_name: 'hello', symbol_kind: 'function', language: 'typescript',
      evidence_methods: ['ast-grep-napi'] }));
    const result = await build({ root, corpus: join(root, 'corpus.jsonl'), symbols: join(root, 'symbols.jsonl'),
      sourceId: 's', domainId: 'api', taxonomy: 'taxonomy.yaml' });
    assert.equal(result.quarantined.length, 1);
    const p = result.proposals[0];
    assert.equal(Buffer.from(text).subarray(p.byteStart, p.byteEnd).toString(), 'hello');
    assert.equal(p.canonicalAuthority, false);
    await assert.rejects(build({ root, corpus: join(root, 'corpus.jsonl'), symbols: join(root, 'symbols.jsonl'),
      sourceId: 's', domainId: 'invented', taxonomy: 'taxonomy.yaml' }), /UNKNOWN_TAXONOMY_DOMAIN/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
