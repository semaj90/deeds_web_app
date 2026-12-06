import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyInventoryPath,
  SOURCE_INVENTORY_HYGIENE_POLICY_REVISION,
} from './canonical-source-inventory-hygiene-v1.mts';

test('excludes repository .archive trees from active source inventory', () => {
  assert.equal(
    classifyInventoryPath('.archive/production-hardening/ace-packet.json'),
    'BACKUP_OR_ARCHIVE',
  );
  assert.equal(
    classifyInventoryPath('.archive/knn-contract/knn_contract.py'),
    'BACKUP_OR_ARCHIVE',
  );
});

test('does not exclude ordinary source directories named archive', () => {
  assert.equal(classifyInventoryPath('src/archive/reader.ts'), 'CANONICAL_SOURCE');
});

test('excludes tracked CMake build output from the canonical source inventory', () => {
  assert.equal(classifyInventoryPath('simd-bridge/cpp/build-x64-cuda/CMakeFiles/CMakeConfigureLog.yaml'), 'BUILD_OUTPUT');
  assert.equal(classifyInventoryPath('native/build-other/CMakeFiles/CMakeConfigureLog.yaml'), 'BUILD_OUTPUT');
});

test('versions the changed inventory exclusion policy', () => {
  assert.equal(
    SOURCE_INVENTORY_HYGIENE_POLICY_REVISION,
    'atlas.canonical-source-inventory-hygiene-policy.2026-12-05.v4',
  );
});

test('excludes named virtual environments without excluding similar source names', () => {
  for (const name of ['.venv-cu130', '.venv-eg2-gpu', '.venv_turbovec']) {
    assert.equal(classifyInventoryPath(`nested/${name}/Lib/site-packages/example.py`), 'VENDORED_RUNTIME');
  }
  assert.equal(classifyInventoryPath('src/.venv-docs.md'), 'CANONICAL_SOURCE');
  assert.equal(classifyInventoryPath('src/venv-helper/example.py'), 'CANONICAL_SOURCE');
});
