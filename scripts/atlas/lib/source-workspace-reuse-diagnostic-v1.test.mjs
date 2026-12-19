import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assessSourceWorkspaceReuseV1 } from './source-workspace-reuse-diagnostic-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
function fixture() {
  const sourceBytes = Buffer.from('éclair\r\nexport const value = 1;\r\n');
  const sourceRef = 'src/test.ts', targetWorkspace = 'sha256:' + 'a'.repeat(64);
  const revision = 'sha256:' + sha(sourceBytes), producer = 'binding-v1';
  const binding = { canonical_source_ref: sourceRef, workspace_revision: targetWorkspace,
    source_revision: revision, content_digest: sha(sourceBytes), byte_length: sourceBytes.length,
    producer_revision: producer };
  binding.binding_checksum = sha(['deeds-web-app', targetWorkspace, sourceRef, revision,
    sha(sourceBytes), sourceBytes.length, producer].join(':'));
  const chunk = { source_ref: sourceRef, source_revision: revision, file_content_hash: sha(sourceBytes),
    workspace_revision: 'historical', content: 'export const value = 1;' };
  return { sourceBytes, sourceRef, targetWorkspace, binding, chunk };
}
test('matching bytes and verified target binding produce a proposal only', () => {
  const result = assessSourceWorkspaceReuseV1(fixture());
  assert.equal(result.disposition, 'BIND_PROPOSAL');
  assert.equal(result.canonicalAuthority, false);
  assert.equal(result.writesPerformed, false);
});
test('tampered binding, stale source and ambiguous spans require review', () => {
  for (const mutate of [
    f => { f.binding.binding_checksum = 'bad'; },
    f => { f.chunk.source_revision = 'sha256:' + 'b'.repeat(64); },
    f => { f.chunk.content = 'not in source'; },
    f => { f.binding.workspace_revision = 'other'; },
  ]) {
    const f = fixture(); mutate(f);
    assert.equal(assessSourceWorkspaceReuseV1(f).disposition, 'REVIEW');
  }
});
test('repeated source text cannot establish a unique chunk occurrence', () => {
  const f = fixture();
  f.chunk.content = 'e';
  const result = assessSourceWorkspaceReuseV1(f);
  assert.equal(result.disposition, 'REVIEW');
  assert.ok(result.reasons.includes('CHUNK_SPAN_UNPROVEN'));
});
