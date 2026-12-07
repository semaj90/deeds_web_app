import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertNonDestructiveInventoryInvariantV1,
  buildAtlasSourceInventoryRecordV1,
  classifyAtlasSourceAssetV1,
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

test('classifies FilmCraft seeds, scene assets, binaries, and exclusions with preserveOriginal=true', () => {
  const seed = buildAtlasSourceInventoryRecordV1({
    repositoryId: 'deeds-web-app',
    sourceRef: '.tmp/filmcraft-seed-001.json',
    sourceRevision: null,
    relativePath: '.tmp/filmcraft-seed-001.json',
    byteLength: 512,
    sourceSha256: 'sha256:' + 'a'.repeat(64),
  });
  assert.equal(seed.sourceClass, 'FILMCRAFT_SEED');
  assert.equal(seed.preserveOriginal, true);

  const binary = buildAtlasSourceInventoryRecordV1({
    repositoryId: 'deeds-web-app',
    sourceRef: 'models/eg2.onnx',
    sourceRevision: 'sha256:' + 'b'.repeat(64),
    relativePath: 'models/eg2.onnx',
    byteLength: 1024,
    sourceSha256: 'sha256:' + 'b'.repeat(64),
  });
  assert.equal(binary.sourceClass, 'BINARY');
  assert.equal(binary.indexingState, 'METADATA_INDEXED');
  assert.equal(binary.preserveOriginal, true);

  const dep = classifyAtlasSourceAssetV1('node_modules/pkg/index.js');
  assert.equal(dep.sourceClass, 'DEPENDENCY');
  assert.equal(dep.defaultState, 'DEFERRED');
  assert.equal(dep.exclusionReason, 'DEPENDENCY_TREE:node_modules');
});

test('enforces S_after === S_before non-destructive inventory invariant and catches missing/altered sources', () => {
  const before = [
    buildAtlasSourceInventoryRecordV1({
      repositoryId: 'deeds-web-app',
      sourceRef: 'src/lib/server/courtroom/filmcraft-cli-adapter-v1.ts',
      sourceRevision: 'sha256:' + 'c'.repeat(64),
      relativePath: 'src/lib/server/courtroom/filmcraft-cli-adapter-v1.ts',
      byteLength: 2048,
      sourceSha256: 'sha256:' + 'c'.repeat(64),
    }),
  ];
  assert.doesNotThrow(() => assertNonDestructiveInventoryInvariantV1(before, before));
  assert.throws(
    () => assertNonDestructiveInventoryInvariantV1(before, []),
    /NON_DESTRUCTIVE_INVARIANT_MISSING_SOURCE/,
  );
  assert.throws(
    () => assertNonDestructiveInventoryInvariantV1(before, [{ ...before[0], sourceSha256: 'sha256:' + 'd'.repeat(64) }]),
    /NON_DESTRUCTIVE_INVARIANT_CHECKSUM_DRIFT/,
  );
});
