import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatWorkspaceLocatorV1,
  resolveCanonicalSourceRefV1,
} from './canonical-source-ref-resolver-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('formatWorkspaceLocatorV1 rejects escaping and absolute paths', () => {
  assert.equal(formatWorkspaceLocatorV1(ROOT, '../outside.ts'), null);
  assert.equal(formatWorkspaceLocatorV1(ROOT, 'C:/outside.ts'), null);
  const ok = formatWorkspaceLocatorV1(ROOT, 'scripts/atlas/lib/canonical-source-ref-resolver-v1.mjs');
  assert.equal(ok?.locator, 'workspace:scripts/atlas/lib/canonical-source-ref-resolver-v1.mjs');
});

test('resolveCanonicalSourceRefV1 leaves unbound or stale bindings unqualified with sourceRef=null', async () => {
  const target = 'scripts/atlas/lib/canonical-source-ref-resolver-v1.mjs';
  const unbound = await resolveCanonicalSourceRefV1(ROOT, target, async () => []);
  assert.equal(unbound.qualified, false);
  assert.equal(unbound.status, 'UNQUALIFIED_NO_BINDING');
  assert.equal(unbound.sourceRef, null);

  const stale = await resolveCanonicalSourceRefV1(ROOT, target, async (locator) => [{
    repo_id: 'repo-1',
    workspace_revision: 'ws-1',
    canonical_source_ref: locator,
    source_revision: 'sha256:0000',
    content_digest: '0000',
  }]);
  assert.equal(stale.qualified, false);
  assert.equal(stale.status, 'UNQUALIFIED_STALE_OR_INCOMPLETE_BINDING');
  assert.equal(stale.sourceRef, null);

  const matched = await resolveCanonicalSourceRefV1(ROOT, target, async (locator) => {
    const fs = await import('node:fs/promises');
    const crypto = await import('node:crypto');
    const bytes = await fs.readFile(path.join(ROOT, target));
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    return [{
      repo_id: 'repo-1',
      workspace_revision: 'ws-1',
      canonical_source_ref: locator,
      source_revision: `sha256:${digest}`,
      content_digest: digest,
      binding_checksum: 'sha256:abc',
    }];
  });
  assert.equal(matched.qualified, true);
  assert.equal(matched.status, 'QUALIFIED_ADMITTED_BINDING');
  assert.equal(matched.sourceRef, `workspace:${target}`);
});
