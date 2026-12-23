"""Propose grouped splits for the qualified 2048-row matrix; no training admission."""
import hashlib
import json
import os
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
import numpy as np
from threadpoolctl import threadpool_limits

root = Path(__file__).resolve().parents[2]
folder = root / '.tmp/review/wave35-topology-frozen-v2-qualified'
sha = lambda b: hashlib.sha256(b).hexdigest()
manifest_bytes = (folder / 'manifest.json').read_bytes()
manifest = json.loads(manifest_bytes)
readback = json.loads((folder / 'readback.json').read_bytes())
raw = (folder / 'matrix.f32le').read_bytes()
if sha(manifest_bytes) != readback['manifestSha256'] or sha(raw) != readback['matrixSha256'] or readback['checked'] != 2048:
    raise ValueError('UNVERIFIED_COHORT')
rows = manifest['rows']
matrix = np.frombuffer(raw, dtype='<f4').reshape(2048, 768).astype('float64')
norms = np.linalg.norm(matrix, axis=1)
if not np.isfinite(matrix).all() or np.any(norms <= 0):
    raise ValueError('INVALID_VECTOR')
unit = matrix / norms[:, None]
prior_bytes = (root / '.tmp/review/wave35-split-proposal-v2.json').read_bytes()
prior = json.loads(prior_bytes)
prior_by_id = {r['canonicalId']: r for r in prior['assignments']}
parent = list(range(len(rows)))
def find(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]
        i = parent[i]
    return i
def union(a, b):
    a, b = find(a), find(b)
    if a != b:
        parent[max(a, b)] = min(a, b)

seen = {}
for i, row in enumerate(rows):
    keys = ['path:' + row['sourceRef'].replace('\\', '/').lower(), 'revision:' + row['sourceRevision'],
            'content:' + row['contentSha256']]
    old = prior_by_id.get(row['canonicalId'])
    if old and old['sourceRevision'] == row['sourceRevision'] and old['contentSha256'] == row['contentSha256']:
        keys.append('prior-group:' + old['groupId'])
    for key in keys:
        if key in seen:
            union(i, seen[key])
        else:
            seen[key] = i

threshold = 0.95
near_pairs = []
with threadpool_limits(limits=2):
    for start in range(0, len(rows), 128):
        scores = unit[start:start + 128] @ unit.T
        for local, j in zip(*np.where(scores >= threshold)):
            i = start + int(local)
            if j > i:
                union(i, int(j))
                near_pairs.append([i, int(j), round(float(scores[local, j]), 8)])
groups = {}
for i in range(len(rows)):
    groups.setdefault(find(i), []).append(i)
assignments = [None] * len(rows)
for members in groups.values():
    group_id = sha(json.dumps(sorted(rows[i]['candidateId'] for i in members), separators=(',', ':')).encode())
    bucket = int(group_id[:8], 16) % 100
    split = 'TRAIN' if bucket < 70 else 'VALIDATION' if bucket < 85 else 'HELD_OUT'
    for i in members:
        assignments[i] = {'ordinal': i, 'candidateId': rows[i]['candidateId'], 'sourceRevision': rows[i]['sourceRevision'],
                          'groupId': group_id, 'split': split}
report = {'schema': 'atlas.wave35.topology-splits.v2', 'manifestSha256': sha(manifest_bytes),
          'matrixSha256': sha(raw), 'priorSplitSha256': sha(prior_bytes), 'threshold': threshold,
          'similarity': 'COSINE_DIAGNOSTIC_NOT_REVIEWED_DUPLICATE_LABEL', 'nearPairs': near_pairs,
          'components': len(groups), 'assignments': assignments, 'trainingEligible': False, 'productionAdmission': False}
target = folder / 'split-proposal.json'
with target.open('x', encoding='utf-8') as f:
    json.dump(report, f, indent=2)
    f.write('\n')
print(json.dumps({'rows': len(rows), 'components': len(groups), 'nearPairs': len(near_pairs)}))
