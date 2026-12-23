"""CPU-only diagnostic projections of the frozen Wave 35 query proposal.

Only columns observed for every row enter this comparison. No missing value is imputed.
"""
import hashlib
import json
import os
import time
from pathlib import Path

os.environ.setdefault('CUDA_VISIBLE_DEVICES', '')
os.environ.setdefault('NUMBA_NUM_THREADS', '2')
import numpy as np
from sklearn.decomposition import PCA, TruncatedSVD
from sklearn.metrics import pairwise_distances
from sklearn.manifold import trustworthiness

ROOT = Path(__file__).resolve().parents[2]
INPUT = ROOT / '.tmp/review/wave35-query-feature-proposal-v2-source-bound.json'
OUTPUT = ROOT / '.tmp/review/wave48-13d-projection-diagnostic-v1.json'
raw = INPUT.read_bytes()
data = json.loads(raw)
names, rows = data['featureNames'], data['rows']
if len(names) != 13 or len(rows) < 20 or data['status'] != 'PROPOSAL_ONLY':
    raise ValueError('UNQUALIFIED_INPUT')
for row in rows:
    mask = row['featureMaskU16']
    if mask & ~0x1fff or any(bool(mask & (1 << i)) != (row['observations'].get(n) is not None)
                             for i, n in enumerate(names)):
        raise ValueError('MASK_OBSERVATION_MISMATCH')
cols = [i for i, n in enumerate(names) if all(r['featureMaskU16'] & (1 << i) for r in rows)]
if len(cols) < 5:
    raise ValueError('INSUFFICIENT_COMMON_FEATURES')
groups = sorted({r['sourceRef'] for r in rows}, key=lambda s: hashlib.sha256(s.encode()).digest())
holdout = set(groups[:max(1, len(groups)//4)])
train = [r for r in rows if r['sourceRef'] not in holdout]
test = [r for r in rows if r['sourceRef'] in holdout]
def matrix(rs):
    x = np.array([[r['observations'][names[i]] for i in cols] for r in rs], dtype=np.float64)
    if not np.isfinite(x).all(): raise ValueError('NONFINITE')
    return x
xt, xv = matrix(train), matrix(test)
baseline = np.argsort(pairwise_distances(xv, xt), axis=1, kind='stable')[:, :10]
def metrics(model, reconstruct):
    start = time.perf_counter()
    zt, zv = model.fit_transform(xt), None
    zv = model.transform(xv)
    elapsed = (time.perf_counter()-start)*1000
    nearest = np.argsort(pairwise_distances(zv, zt), axis=1, kind='stable')[:, :10]
    recall = np.mean([len(set(a)&set(b))/len(a) for a,b in zip(baseline, nearest)])
    # Rank agreement against exact observed-feature neighbors, not human relevance.
    discounts = 1 / np.log2(np.arange(2, 12))
    ndcg = np.mean([sum(discounts[j] for j, ix in enumerate(b) if ix in set(a))/sum(discounts)
                    for a,b in zip(baseline, nearest)])
    return {'neighborRecallAt10': float(recall), 'neighborNdcgAt10': float(ndcg), 'fitTransformMs': elapsed,
            'reconstructionMse': float(np.mean((model.inverse_transform(zv)-xv)**2)) if reconstruct else None,
            'explainedVariance': float(sum(model.explained_variance_ratio_)) if reconstruct else None}
results = {'pca': metrics(PCA(n_components=5, random_state=48), True),
           'svd': metrics(TruncatedSVD(n_components=5, random_state=48), True)}
try:
    import umap
    results['umap'] = metrics(umap.UMAP(n_components=5, n_neighbors=min(10, len(train)-1),
                                       random_state=48, transform_seed=48, n_jobs=1), False)
except ImportError:
    results['umap'] = {'status': 'DEPENDENCY_UNAVAILABLE'}
report = {'schema': 'atlas.wave48.projection-diagnostic.v1', 'inputSha256': hashlib.sha256(raw).hexdigest(),
          'identity': data['identity'], 'rows': len(rows), 'train': len(train), 'holdout': len(test),
          'sourceGroupOverlap': 0, 'columnsUsed': [names[i] for i in cols],
          'excludedColumns': [n for i,n in enumerate(names) if i not in cols],
          'baseline': 'EUCLIDEAN_COMMON_OBSERVED_COLUMNS', 'metrics': results,
          'relevanceNdcg': None, 'relevanceRecall': None, 'status': 'DIAGNOSTIC_ONLY',
          'productionAdmission': False, 'trainingEligible': False}
with OUTPUT.open('x', encoding='utf8') as f: json.dump(report, f, indent=2)
print(json.dumps({'rows': len(rows), 'columns': len(cols), 'metrics': results, 'out': str(OUTPUT)}))
