"""Run the requested bounded CPU E-means diagnostic on the verified frozen matrix."""
import hashlib
import json
import os
import sys
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
import numpy as np
from threadpoolctl import threadpool_limits
from atlas_compute.unsupervised_topology_tang_pipeline_v1 import fit_emeans_bounded_v1

root = Path(__file__).resolve().parents[2]
allowed = {'v1': '.tmp/review/wave35-topology-frozen-v1',
           'v2': '.tmp/review/wave35-topology-frozen-v2-qualified'}
version = sys.argv[1] if len(sys.argv) == 2 else 'v1' if len(sys.argv) == 1 else None
if version not in allowed:
    raise ValueError('EXPECTED_COHORT_VERSION_V1_OR_V2')
folder = root / allowed[version]
manifest = json.loads((folder / 'manifest.json').read_text(encoding='utf-8'))
sha = lambda data: hashlib.sha256(data).hexdigest()
raw = (folder / 'matrix.f32le').read_bytes()
if version == 'v2':
    readback = json.loads((folder / 'readback.json').read_text(encoding='utf-8'))
    if (readback['manifestSha256'] != sha((folder / 'manifest.json').read_bytes()) or
            readback['matrixSha256'] != sha(raw) or readback['checked'] != 2048 or
            readback['splitConflicts'] != 0 or readback['replacementCount'] != 22):
        raise ValueError('COHORT_READBACK_MISMATCH')
rows = manifest['rows']
comparable = manifest.get('comparable', version == 'v2' and len(manifest['modelRevisions']) == 1)
if (not comparable or len(rows) != manifest['acceptedRows'] or
        len({r['candidateId'] for r in rows}) != len(rows) or
        sha(raw) != manifest['matrixSha256'] or len(raw) != len(rows) * 768 * 4):
    raise ValueError('FROZEN_MATRIX_BINDING_MISMATCH')
for i, row in enumerate(rows):
    if row['ordinal'] != i or sha(raw[i * 3072:(i + 1) * 3072]) != row['vectorSha256']:
        raise ValueError('FROZEN_ROW_BINDING_MISMATCH')
matrix = np.frombuffer(raw, dtype='<f4').reshape(len(rows), 768)
if not np.isfinite(matrix).all() or np.any(np.linalg.norm(matrix, axis=1) == 0):
    raise ValueError('INVALID_VECTOR')
with threadpool_limits(limits=2):
    result = fit_emeans_bounded_v1(matrix, k=64, max_iter=60)
if version == 'v2':
    for name, values, dtype in [('labels.i64le', result['labels'], '<i8'),
                                ('centers.f64le', result['centers'], '<f8')]:
        data = np.asarray(values, dtype=dtype).tobytes()
        target = folder / name
        if target.exists() and target.read_bytes() != data:
            raise ValueError('EXISTING_ARTIFACT_DIFFERS:' + name)
        if not target.exists():
            target.write_bytes(data)
report = {
    'cohortVersion': version,
    'schema': 'atlas.wave35-frozen-emeans.v1', 'status': 'DIAGNOSTIC_PROPOSAL_ONLY',
    'manifestSha256': sha((folder / 'manifest.json').read_bytes()),
    'matrixSha256': sha(raw), 'orderedIdentitySha256': manifest['orderedIdentitySha256'],
    'rows': len(rows), 'requestedRows': manifest['requestedRows'], 'dimensions': 768,
    'modelRevisions': manifest['modelRevisions'], 'k': result['k'], 'maxIter': 60,
    'converged': result['converged'], 'meanCosine': result['mean_cosine'],
    'iterations': len(result['trace']), 'trace': result['trace'],
    'labelsSha256': sha(np.asarray(result['labels'], dtype='<i8').tobytes()),
    'centersSha256': sha(np.asarray(result['centers'], dtype='<f8').tobytes()),
    'somComparison': 'BLOCKED_EXISTING_CODEBOOK_INPUT_AND_REPRESENTATION_NOT_BOUND_TO_THIS_MATRIX',
    'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False,
}
(folder / 'emeans-report.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps({k: report[k] for k in ('rows', 'converged', 'meanCosine', 'iterations', 'matrixSha256')}))
