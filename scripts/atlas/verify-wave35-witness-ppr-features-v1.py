"""Independently check that only source-bound PPR cells changed."""
import hashlib
import json
from pathlib import Path

import numpy as np
import pyarrow.ipc as ipc

root = Path('.tmp/review')
def sha(b):
    return hashlib.sha256(b).hexdigest()
def read(name):
    return (root / name).read_bytes()

report = json.loads(read('wave35-triage-witness-ppr-features-v1.json'))
before = read('wave35-triage-features-v1.arrow')
after = read('wave35-triage-witness-ppr-features-v1.arrow')
graph_raw = read('wave35-bidirectional-source-graph-v1.json')
ppr_raw = read('wave35-bidirectional-ppr-v1.json')
graph, ppr = json.loads(graph_raw), json.loads(ppr_raw)
if (sha(before) != report['inputArrowSha256'] or sha(after) != report['outputArrowSha256']
        or sha(graph_raw) != report['graphSha256'] or sha(ppr_raw) != report['pprSha256']
        or ppr['inputSha256'] != sha(graph_raw) or graph['querySha256'] != report['querySha256']):
    raise ValueError('DIGEST')
a = ipc.open_stream(before).read_next_batch()
b = ipc.open_stream(after).read_next_batch()
for name in ('ordinal', 'canonical_id', 'source_revision', 'workspace_revision'):
    if not a.column(name).equals(b.column(name)):
        raise ValueError('IDENTITY')
av = a.column('rank_features_13d').values.to_numpy().reshape(-1, 13)
bv = b.column('rank_features_13d').values.to_numpy().reshape(-1, 13)
am, bm = a.column('feature_mask_u16').to_numpy(), b.column('feature_mask_u16').to_numpy()
if not np.array_equal(np.delete(av, 8, axis=1).view('u4'), np.delete(bv, 8, axis=1).view('u4')):
    raise ValueError('OTHER_FEATURE_CHANGED')
nodes = {n['id']: n for n in graph['nodes']}
scores = {s['nodeId']: s['pprScore'] for s in ppr['scores']}
count = 0
for i, cid in enumerate(a.column('canonical_id').to_pylist()):
    n = nodes.get(cid)
    if n and cid in scores and scores[cid] > 0:
        if (n['sourceRevision'] != a.column('source_revision')[i].as_py()
                or n['workspaceRevision'] != a.column('workspace_revision')[i].as_py()
                or int(am[i]) & 256 or int(bm[i]) != int(am[i]) | 256
                or abs(float(bv[i, 8]) - scores[cid]) > 1e-7):
            raise ValueError('PPR_CELL')
        count += 1
    elif am[i] != bm[i] or av[i, 8] != bv[i, 8]:
        raise ValueError('UNBOUND_CELL_CHANGED')
if count != report['availablePprCells']:
    raise ValueError('COUNT')
result = {'schema': 'atlas.wave35.witness-ppr-readback.v1', 'rows': len(am), 'verifiedPprCells': count,
          'beforeAvailableCells': sum(int(v).bit_count() for v in am),
          'afterAvailableCells': sum(int(v).bit_count() for v in bm),
          'maskHistogram': {hex(int(m)): int((bm == m).sum()) for m in np.unique(bm)},
          'outputArrowSha256': sha(after), 'graphAdmission': False, 'productionAdmission': False}
(root / 'wave35-triage-witness-ppr-readback-v1.json').write_text(json.dumps(result, indent=2)+'\n', encoding='utf8')
print(json.dumps(result))
