"""Rank source-witness paths from the bitmap-filtered diagnostic graph on CPU."""
import hashlib
import json
import os
import sys
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
sys.path.insert(0, str(Path.cwd() / 'python'))
sys.path.insert(0, str(Path.cwd()))
import networkx as nx
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1

root = Path('.tmp/review')
sha = lambda b: hashlib.sha256(b).hexdigest()
raw = (root / 'wave35-bitmap-source-graph-v2.json').read_bytes()
g = json.loads(raw)
proof = json.loads((root / 'wave35-bitmap-graph-readback-v2.json').read_bytes())
prior_raw = (root / 'wave35-bidirectional-source-graph-v1.json').read_bytes()
prior = json.loads(prior_raw)
prior_proof = json.loads((root / 'wave35-bidirectional-source-graph-readback-v1.json').read_bytes())
if (proof['graphSha256'] != sha(raw) or not proof['bitmapRoundtrip'] or
        prior_proof['inputSha256'] != sha(prior_raw) or g['edges'] != prior['edges'] or
        g['paths'] != prior['paths'] or g['nodes'] != prior['nodes'] or g['seeds'] != prior['seeds']):
    raise ValueError('SOURCE_WITNESS_READBACK_MISMATCH')
nodes = {n['id'] for n in g['nodes']}
seeds = set(g['seeds'])
if not seeds or not seeds <= nodes or len(nodes) > 512 or len(seeds) > 100:
    raise ValueError('GRAPH_SCOPE')
edges = set()
for edge in g['edges']:
    a, b = edge['from'], edge['to']
    if a not in nodes or b not in nodes:
        raise ValueError('EDGE_SCOPE')
    edges.update(((a, b), (b, a)))
graph = nx.DiGraph()
graph.add_nodes_from(nodes)
graph.add_edges_from(sorted(edges))
weights = {s: 1 / len(seeds) for s in seeds}
scores = personalized_pagerank_topk_v1(sorted(nodes), sorted(edges), weights, iters=200, top_k=len(nodes))
oracle = nx.pagerank(graph, alpha=.85, personalization={n: weights.get(n, 0) for n in nodes}, tol=1e-13, max_iter=1000)
error = max(abs(r['pprScore'] - oracle[r['nodeId']]) for r in scores)
if error > 1e-8:
    raise ValueError('NETWORKX_PARITY')
rank = {r['nodeId']: r['pprScore'] for r in scores}
paths = sorted((p for p in g['paths'] if p[-1]['to'] not in seeds),
               key=lambda p: (-rank[p[-1]['to']], p[-1]['to']))
report = {'schema': 'atlas.wave35.bitmap-graph-ppr.v2', 'graphSha256': sha(raw),
          'querySha256': g['querySha256'], 'ordinalMapChecksum': proof['ordinalMapChecksum'],
          'nodes': len(nodes), 'seeds': len(seeds), 'sourceWitnessEdges': len(g['edges']),
          'networkxMaxAbsError': error, 'nonSeedPaths': len(paths), 'scores': scores,
          'rankedPaths': [{'score': rank[p[-1]['to']], 'steps': p} for p in paths],
          'authorizationVerified': False, 'graphAdmission': False, 'productionAdmission': False}
target = root / 'wave35-bitmap-graph-ppr-v2.json'
with target.open('x', encoding='utf8') as f:
    json.dump(report, f, indent=2)
    f.write('\n')
print(json.dumps({k: report[k] for k in ('nodes', 'seeds', 'nonSeedPaths', 'networkxMaxAbsError')}))
