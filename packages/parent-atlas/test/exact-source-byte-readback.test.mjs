import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createWorkspaceExactPromotionSourceReader,
  readWorkspaceVerifiedSourceSpanV1,
} from '../src/core/exact-promotion-workspace-source-reader.ts';

const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
async function fixture(t, contents = 'const π = 3.14;\n') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-readback-v1-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'src'), { recursive: true });
  const bytes = Buffer.from(contents, 'utf8');
  await writeFile(path.join(root, 'src', 'math.ts'), bytes);
  const symbol = Buffer.from('π');
  const start = bytes.indexOf(symbol);
  return { root, bytes, req: {
    source_ref: 'src/math.ts',
    span_start: start, span_end: start + symbol.length,
    expected_source_revision: sha(bytes),
    expected_span_sha256: sha(symbol),
  }};
}

test('current source bytes are independently bound to file and span digests', async t => {
  const { root, bytes, req } = await fixture(t);
  const r = await readWorkspaceVerifiedSourceSpanV1(root, req);
  assert.equal(r.status, 'SOURCE_BYTES_VERIFIED_NOT_AUTHORIZED');
  assert.equal(r.spanText, 'π');
  assert.deepEqual(Buffer.from(r.spanBytes), Buffer.from('π'));
  assert.equal(r.sourceRevision, sha(bytes));
  assert.equal(r.authorized, false);
  assert.equal(r.writesPerformed, false);
});

test('source path hash cannot substitute for full file hash', async t => {
  const { root, req } = await fixture(t);
  const r = await readWorkspaceVerifiedSourceSpanV1(root, {
    ...req, expected_source_revision: sha(Buffer.from(req.source_ref))
  });
  assert.equal(r.reason, 'STALE_SOURCE_REVISION');
});

test('rejects stale file and wrong independently bound span', async t => {
  const { root, req } = await fixture(t);
  assert.equal((await readWorkspaceVerifiedSourceSpanV1(root, {
    ...req, expected_source_revision: sha('old')
  })).reason, 'STALE_SOURCE_REVISION');
  assert.equal((await readWorkspaceVerifiedSourceSpanV1(root, {
    ...req, expected_span_sha256: sha('wrong')
  })).reason, 'SPAN_DIGEST_MISMATCH');
});

test('rejects invalid digests, traversal, absolute paths and out-of-budget ranges', async t => {
  const { root, req } = await fixture(t);
  for (const bad of ['', 'invalid', 'sha256:'+'A'.repeat(64)]) {
    assert.equal((await readWorkspaceVerifiedSourceSpanV1(root, {
      ...req, expected_source_revision: bad
    })).reason, 'INVALID_EXPECTED_DIGEST');
  }
  for (const bad of ['../secret.ts', 'C:\\outside\\file.ts', '/etc/passwd']) {
    assert.equal((await readWorkspaceVerifiedSourceSpanV1(root, {
      ...req, source_ref: bad
    })).reason, 'INVALID_SOURCE_REF');
  }
  assert.equal((await readWorkspaceVerifiedSourceSpanV1(root, {
    ...req, span_end: 999999999
  })).reason, 'INVALID_SPAN_RANGE');
});

test('rejects a UTF-8 byte range splitting a code point', async t => {
  const { root, bytes, req } = await fixture(t);
  const firstByte = bytes.subarray(req.span_start, req.span_start + 1);
  const r = await readWorkspaceVerifiedSourceSpanV1(root, {
    ...req, span_end: req.span_start + 1, expected_span_sha256: sha(firstByte)
  });
  assert.equal(r.reason, 'INVALID_UTF8_SPAN');
});

test('legitimate zero data is not considered missing evidence', async t => {
  const { root } = await fixture(t);
  const bytes = Buffer.from('000000');
  await writeFile(path.join(root, 'src', 'zero.txt'), bytes);
  const r = await readWorkspaceVerifiedSourceSpanV1(root, {
    source_ref: 'src/zero.txt', span_start: 0, span_end: bytes.length,
    expected_source_revision: sha(bytes), expected_span_sha256: sha(bytes)
  });
  assert.equal(r.status, 'SOURCE_BYTES_VERIFIED_NOT_AUTHORIZED');
  assert.equal(r.spanText, '000000');
});

test('rejects symlink escape outside the admitted root', async t => {
  const { root, req } = await fixture(t);
  const outer = await mkdtemp(path.join(os.tmpdir(), 'atlas-outer-'));
  t.after(() => rm(outer, { recursive: true, force: true }));
  await writeFile(path.join(outer, 'outside.ts'), 'secret');
  try {
    await symlink(path.join(outer, 'outside.ts'), path.join(root, 'src', 'escape.ts'));
  } catch (e) {
    if (process.platform === 'win32' && e.code === 'EPERM') return;
    throw e;
  }
  const r = await readWorkspaceVerifiedSourceSpanV1(root, {
    ...req, source_ref: 'src/escape.ts', span_start: 0, span_end: 6,
    expected_source_revision: sha('secret'), expected_span_sha256: sha('secret')
  });
  assert.equal(r.reason, 'SOURCE_UNAVAILABLE_OR_OVERSIZE');
});

test('rejects files larger than the bounded 8 MiB source budget', async t => {
  const { root, req } = await fixture(t);
  const oversized = Buffer.alloc(8 * 1024 * 1024 + 1, 0x30);
  await writeFile(path.join(root, 'src', 'large.ts'), oversized);
  const r = await readWorkspaceVerifiedSourceSpanV1(root, {
    ...req, source_ref: 'src/large.ts', span_start: 0, span_end: 1,
    expected_source_revision: sha(oversized), expected_span_sha256: sha('0')
  });
  assert.equal(r.reason, 'SOURCE_UNAVAILABLE_OR_OVERSIZE');
});

test('original promotion reader still returns metadata, not source buffers', async t => {
  const { root, bytes, req } = await fixture(t);
  const reader = createWorkspaceExactPromotionSourceReader(root);
  const r = await reader({source_ref: req.source_ref, span_start: req.span_start, span_end: req.span_end});
  assert.equal(r.file_sha256, sha(bytes).slice(7));
  assert.equal(r.span_sha256, sha('π').slice(7));
  assert.equal(r.span_utf8_valid, true);
  assert.equal('spanBytes' in r, false);
});
