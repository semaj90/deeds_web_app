"""Independently verify frozen E-means output without refitting or GPU use."""
import hashlib
import json
import os
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
import numpy as np

folder = Path(__file__).resolve().parents[2] / '.tmp/review/wave35-topology-frozen-v2-qualified'
sha = lambda b: hashlib.sha256(b).hexdigest()
report_bytes = (folder / 'emeans-report.json').read_bytes()
report = json.loads(report_bytes)
readback = json.loads((folder / 'readback.json').read_bytes())
matrix_bytes = (folder / 'matrix.f32le').read_bytes()
label_bytes = (folder / 'labels.i64le').read_bytes()
center_bytes = (folder / 'centers.f64le').read_bytes()
if (sha(matrix_bytes) != readback['matrixSha256'] or sha(matrix_bytes) != report['matrixSha256'] or
        sha(label_bytes) != report['labelsSha256'] or sha(center_bytes) != report['centersSha256'] or
        report['manifestSha256'] != readback['manifestSha256'] or readback['checked'] != 2048):
    raise ValueError('ARTIFACT_BINDING')
matrix = np.frombuffer(matrix_bytes, dtype='<f4').reshape(2048, 768).astype('float64')
labels = np.frombuffer(label_bytes, dtype='<i8')
centers = np.frombuffer(center_bytes, dtype='<f8').reshape(64, 768)
if (len(labels) != 2048 or np.any(labels < 0) or np.any(labels >= 64) or
        not np.isfinite(matrix).all() or not np.isfinite(centers).all()):
    raise ValueError('INVALID_OUTPUT')
norms = np.linalg.norm(matrix, axis=1)
if np.any(norms <= 0) or not np.allclose(np.linalg.norm(centers, axis=1), 1, atol=1e-10):
    raise ValueError('INVALID_NORM')
cosine = np.sum((matrix / norms[:, None]) * centers[labels], axis=1).mean()
if abs(cosine - report['meanCosine']) > 0.00000051:
    raise ValueError('COSINE_MISMATCH')
result = {'schema': 'atlas.wave35.emeans-readback.v2', 'reportSha256': sha(report_bytes),
          'rows': 2048, 'clusters': 64, 'meanCosine': float(cosine),
          'occupiedClusters': int(len(np.unique(labels))), 'converged': report['converged'],
          'productionAdmission': False, 'trainingEligible': False, 'writesPerformed': False}
target = folder / 'emeans-readback.json'
if not target.exists():
    target.write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
print(json.dumps(result))
