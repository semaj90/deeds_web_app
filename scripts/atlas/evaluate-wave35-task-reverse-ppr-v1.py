"""Task-seeded bounded traversal over independently verified static import witnesses."""
import hashlib
import json
import os
import sys
from collections import deque
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
sys.path.insert(0, str(Path.cwd() / 'python'))
sys.path.insert(0, str(Path.cwd()))
import networkx as nx
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1

root = Path('.tmp/review')
def sha(b):
    return hashlib.sha256(b).hexdigest()
def load(name):
    raw = (root / name).read_bytes()
    return raw, json.loads(raw)

forward_raw, forward = load('wave35-triage-import-graph-v1.json')
reverse_raw, reverse = load('wave35-task-reverse-imports-v1.json')
_, check = load('wave35-task-reverse-import-readback-v1.json')
if sha(forward_raw) != reverse['inputGraphSha256'] or sha(reverse_raw) != check['inputSha256']:
    raise ValueError('GRAPH_BINDING')
seed = forward['seed']
adj = {}
for e in reverse['edges']:
    adj.setdefault(e['to'], []).append((e['from'], 'REVERSE', e))
for e in forward['edges']:
    adj.setdefault(e['from'], []).append((e['to'], 'FORWARD', e))
queue = deque([(seed, [])])
paths = {seed: []}
edges = {}
while queue:
    node, path = queue.popleft()
    if len(path) >= 2:
        continue
    used = set()
    for dest, direction, edge in sorted(adj.get(node, []), key=lambda x: (x[0], x[1])):
        if dest in used or len(used) >= 8 or (dest not in paths and len(paths) >= 512):
            continue
        used.add(dest)
        edges[(edge['from'], edge['to'])] = edge
        if dest not in paths:
            paths[dest] = path + [{'from': node, 'to': dest, 'direction': direction, 'witness': edge}]
            queue.append((dest, paths[dest]))
directed = sorted(set(edges) | {(b, a) for a, b in edges})
g = nx.DiGraph()
g.add_nodes_from(paths)
g.add_edges_from(directed)
scores = personalized_pagerank_topk_v1(sorted(paths), directed, {seed: 1.0}, iters=200, top_k=len(paths))
oracle = nx.pagerank(g, alpha=.85, personalization={n: float(n == seed) for n in paths}, tol=1e-13, max_iter=1000)
error = max(abs(r['pprScore'] - oracle[r['nodeId']]) for r in scores)
if error > 1e-8:
    raise ValueError('PPR_PARITY')
report = {'schema': 'atlas.wave35.task-reverse-ppr.v1', 'taskKey': forward['taskKey'],
          'forwardSha256': sha(forward_raw), 'reverseSha256': sha(reverse_raw), 'seed': seed,
          'policy': {'depth': 2, 'fanout': 8, 'cap': 512}, 'networkxMaxAbsError': error,
          'nodes': len(paths), 'edges': len(edges), 'reversePaths': sum(any(s['direction'] == 'REVERSE' for s in p) for p in paths.values()),
          'scores': scores, 'paths': paths, 'graphAdmission': False, 'productionAdmission': False}
(root / 'wave35-task-reverse-ppr-v1.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf8')
print(json.dumps({k: v for k, v in report.items() if k not in ('scores', 'paths')}))
