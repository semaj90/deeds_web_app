import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { buildSparseFeatureSnapshotV1 } from '../../../sveltekit-frontend/src/lib/server/atlas/recommendations/sparse-feature-snapshot-v1.js';

test('TypeScript sparse snapshot is accepted by the Python CPU recommender', () => {
  const rev = `sha256:${'a'.repeat(64)}`;
  const snapshot = buildSparseFeatureSnapshotV1({ schema: 'atlas.sparse-feature-snapshot-input.v1',
    sourceSnapshotRef: 'fixture:é', sourceSnapshotRevision: rev, candidateCatalogSnapshotSha256: 'b'.repeat(64),
    observations: [
      { contextRef: 'context:é', contextRevision: rev, candidateFeatureKey: 'feature:α', candidateSourceRef: 'src:α', candidateSourceRevision: rev,
        polarity: 'OBSERVED_ASSOCIATION', evidenceClaimIds: ['123e4567-e89b-42d3-a456-426614174000'], evidenceSourceRef: 'evidence:é', evidenceSourceRevision: rev, evidenceSha256: 'a'.repeat(64) },
      { contextRef: 'context:β', contextRevision: rev, candidateFeatureKey: 'feature:α', candidateSourceRef: 'src:α', candidateSourceRevision: rev,
        polarity: 'EXPLICIT_NEGATIVE', evidenceClaimIds: ['123e4567-e89b-42d3-a456-426614174001'], evidenceSourceRef: 'evidence:é', evidenceSourceRevision: rev, evidenceSha256: 'a'.repeat(64) },
    ] });
  const python = process.env.ATLAS_TEST_PYTHON ?? (process.platform === 'win32' ? '.venv/Scripts/python.exe' : 'python3');
  const result = spawnSync(python, ['-c', 'import json,sys; sys.path.insert(0,"python"); from atlas_compute.sparse_feature_svd_recommender_v1 import validate_sparse_feature_snapshot; _, digest=validate_sparse_feature_snapshot(json.loads(sys.stdin.buffer.read().decode("utf-8"))); print(digest)'],
    { input: JSON.stringify(snapshot), encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(result.stdout.trim(), snapshot.snapshotSha256);
});
