"""Check proposed splits against source identities and all cosine-near pairs."""
import hashlib
import json
import os
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
import numpy as np
from threadpoolctl import threadpool_limits

folder = Path(__file__).resolve().parents[2] / '.tmp/review/wave35-topology-frozen-v2-qualified'
sha = lambda b: hashlib.sha256(b).hexdigest()
manifest_raw = (folder / 'manifest.json').read_bytes()
manifest = json.loads(manifest_raw)
proposal_raw = (folder / 'split-proposal.json').read_bytes()
proposal = json.loads(proposal_raw)
raw = (folder / 'matrix.f32le').read_bytes()
if sha(manifest_raw) != proposal['manifestSha256'] or sha(raw) != proposal['matrixSha256']:
    raise ValueError('INPUT_BINDING')
rows, assignments = manifest['rows'], proposal['assignments']
if len(rows) != 2048 or len(assignments) != 2048:
    raise ValueError('COUNT')
groups = {}
for i, (r, a) in enumerate(zip(rows, assignments)):
    if a['ordinal'] != i or a['candidateId'] != r['candidateId'] or a['sourceRevision'] != r['sourceRevision']:
        raise ValueError('ORDINAL_IDENTITY')
    for key in ['path:' + r['sourceRef'].replace('\\', '/').lower(), 'revision:' + r['sourceRevision'],
                'content:' + r['contentSha256'], 'group:' + a['groupId']]:
        if key in groups and groups[key] != a['split']:
            raise ValueError('CROSS_SPLIT_IDENTITY')
        groups[key] = a['split']
matrix = np.frombuffer(raw, dtype='<f4').reshape(2048, 768).astype('float64')
matrix /= np.linalg.norm(matrix, axis=1)[:, None]
observed = set()
with threadpool_limits(limits=2):
    for start in range(0, 2048, 64):
        similarity = matrix[start:start + 64] @ matrix.T
        for local, j in zip(*np.where(similarity >= proposal['threshold'])):
            i = start + int(local)
            if j > i:
                if assignments[i]['split'] != assignments[j]['split']:
                    raise ValueError('CROSS_SPLIT_NEAR_PAIR')
                observed.add((i, int(j)))
if observed != {(p[0], p[1]) for p in proposal['nearPairs']}:
    raise ValueError('NEAR_PAIR_MISMATCH')
result = {'schema': 'atlas.wave35.topology-split-readback.v2', 'proposalSha256': sha(proposal_raw),
          'rows': 2048, 'nearPairsVerified': len(observed), 'crossSplitConflicts': 0,
          'semanticReviewComplete': False, 'trainingEligible': False, 'productionAdmission': False}
target = folder / 'split-readback.json'
with target.open('x', encoding='utf-8') as f:
    json.dump(result, f, indent=2)
    f.write('\n')
print(json.dumps(result))
