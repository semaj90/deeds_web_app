"""Bounded CPU E-means replay on the existing verified frozen matrix."""
import hashlib
import json
import os
import sys
import time
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
import numpy as np
from threadpoolctl import threadpool_limits
from atlas_compute.unsupervised_topology_tang_pipeline_v1 import fit_emeans_bounded_v1

sha = lambda b: hashlib.sha256(b).hexdigest()
folder = ROOT / '.tmp/review/wave35-topology-frozen-v2-qualified'
manifest_bytes = (folder / 'manifest.json').read_bytes()
manifest = json.loads(manifest_bytes)
readback = json.loads((folder / 'readback.json').read_bytes())
raw = (folder / 'matrix.f32le').read_bytes()
rows = manifest['rows']
if (readback['manifestSha256'] != sha(manifest_bytes) or readback['matrixSha256'] != sha(raw)
    or readback['checked'] != 2048 or readback['splitConflicts'] != 0 or len(rows) != 2048
    or len(raw) != 2048 * 768 * 4 or len(manifest['modelRevisions']) != 1
    or len({r['candidateId'] for r in rows}) != 2048):
    raise ValueError('FROZEN_MATRIX_BINDING')
for i, row in enumerate(rows):
    if row['ordinal'] != i or row['vectorSha256'] != sha(raw[i*3072:(i+1)*3072]):
        raise ValueError('ROW_BINDING')
x = np.frombuffer(raw, dtype='<f4').reshape(2048, 768)
if not np.isfinite(x).all() or np.any(np.linalg.norm(x, axis=1) == 0):
    raise ValueError('INVALID_VECTOR')
start = time.perf_counter()
with threadpool_limits(limits=2):
    result = fit_emeans_bounded_v1(x, k=64, max_iter=60)
elapsed = (time.perf_counter()-start)*1000
labels = np.asarray(result['labels'], dtype='<i8')
centers = np.asarray(result['centers'], dtype='<f8')
if labels.shape != (2048,) or centers.shape != (64,768) or not np.isfinite(centers).all():
    raise ValueError('OUTPUT_SHAPE')
if np.any(labels < 0) or np.any(labels >= 64):
    raise ValueError('LABEL_RANGE')
score = float(np.sum((x.astype('float64') / np.linalg.norm(x.astype('float64'),axis=1)[:,None]) * centers[labels],axis=1).mean())
if abs(score-result['mean_cosine']) > 0.00000051:
    raise ValueError('COSINE_READBACK')
report = {'schema':'atlas.wave48.emeans-diagnostic.v1','manifestSha256':sha(manifest_bytes),
          'matrixSha256':sha(raw),'orderedIdentitySha256':manifest['orderedIdentitySha256'],
          'rows':2048,'dimensions':768,'k':64,'maxIter':60,'iterations':len(result['trace']),
          'converged':result['converged'],'meanCosine':score,'elapsedMs':elapsed,
          'labelsSha256':sha(labels.tobytes()),'centersSha256':sha(centers.tobytes()),
          'occupiedClusters':int(len(np.unique(labels))),'backend':'CPU',
          'canonicalAuthority':False,'productionAdmission':False,'trainingEligible':False}
with (ROOT / '.tmp/review/wave48-emeans-diagnostic-v1.json').open('x', encoding='utf8') as f:
    json.dump(report, f, indent=2)
print(json.dumps(report))
