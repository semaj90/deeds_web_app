"""Bounded source-witness traversal experiment; no graph admission."""
import hashlib
import json
import os
import sys
from pathlib import Path

os.environ['CUDA_VISIBLE_DEVICES'] = ''
sys.path.insert(0, str(Path.cwd()))
sys.path.insert(0, str(Path.cwd() / 'python'))
import networkx as nx
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1

root = Path('.tmp/review')
def sha(b):
    return hashlib.sha256(b).hexdigest()
raw = (root / 'wave35-bidirectional-source-graph-v1.json').read_bytes()
graph = json.loads(raw)
check = json.loads((root / 'wave35-bidirectional-source-graph-readback-v1.json').read_bytes())
if check['inputSha256'] != sha(raw):
    raise ValueError('GRAPH_READBACK_STALE')
nodes = {n['id'] for n in graph['nodes']}
seeds = set(graph['seeds'])
if not seeds or not seeds <= nodes or len(nodes) > 512:
    raise ValueError('SCOPE')
# Reverse traversal is explicitly derived from the same verified source witness.
edges = set()
for edge in graph['edges']:
    a, b = edge['from'], edge['to']
    if a not in nodes or b not in nodes:
        raise ValueError('EDGE_SCOPE')
    edges.update(((a, b), (b, a)))
g = nx.DiGraph()
g.add_nodes_from(nodes)
g.add_edges_from(sorted(edges))
weights = {s: 1 / len(seeds) for s in seeds}
scores = personalized_pagerank_topk_v1(sorted(nodes), sorted(edges), weights, iters=200, top_k=len(nodes))
oracle = nx.pagerank(g, alpha=.85, personalization={n: weights.get(n, 0) for n in nodes}, tol=1e-13, max_iter=1000)
error = max(abs(r['pprScore'] - oracle[r['nodeId']]) for r in scores)
if error > 1e-8:
    raise ValueError('PPR_PARITY')
report = {'schema':'atlas.wave35.bidirectional-ppr.v1','inputSha256':sha(raw),
          'nodes':len(nodes),'seeds':len(seeds),'sourceWitnessEdges':len(graph['edges']),
          'derivedDirectedEdges':len(edges),'reverseTraversal':True,'networkxMaxAbsError':error,
          'nonSeedScored':sum(r['nodeId'] not in seeds and r['pprScore'] > 0 for r in scores),
          'scores':scores,'graphAdmission':False,'productionAdmission':False}
(root / 'wave35-bidirectional-ppr-v1.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf8')
print(json.dumps({k:v for k,v in report.items() if k != 'scores'}))
