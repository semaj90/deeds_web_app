"""Evaluate bounded, verified source-link fanout on CPU against NetworkX."""
import hashlib
import json
import sys
from pathlib import Path

root = Path.cwd()
sys.path.insert(0, str(root))
sys.path.insert(0, str(root / 'python'))
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1
import networkx as nx


def sha(data):
    return hashlib.sha256(data).hexdigest()


raw = Path('.tmp/review/wave35-corpus-link-fanout-v1.json').read_bytes()
graph = json.loads(raw)
verified = json.loads(Path('.tmp/review/wave35-corpus-link-fanout-readback-v1.json').read_bytes())
if verified['inputSha256'] != sha(raw) or verified['verifiedEdges'] != len(graph['edges']):
    raise ValueError('READBACK_STALE')
nodes = {n['id'] for n in graph['nodes']}
seeds = graph['seeds']
if len(nodes) != len(graph['nodes']) or len(nodes) > 512 or not 0 < len(seeds) <= 100 or not set(seeds) <= nodes:
    raise ValueError('SCOPE_INVALID')
edges = [(e['from'], e['to']) for e in graph['edges']]
if len(set(edges)) != len(edges) or any(a not in nodes or b not in nodes for a, b in edges):
    raise ValueError('EDGE_INVALID')
g = nx.DiGraph()
g.add_nodes_from(nodes)
g.add_edges_from(edges)
if any(g.out_degree(n) > 8 for n in nodes):
    raise ValueError('FANOUT_EXCEEDED')
weights = {n: 1 / len(seeds) for n in seeds}
scores = personalized_pagerank_topk_v1(sorted(nodes), edges, weights, iters=200, top_k=len(nodes))
oracle = nx.pagerank(g, alpha=.85, personalization={n: weights.get(n, 0) for n in nodes}, tol=1e-13, max_iter=1000)
error = max(abs(r['pprScore'] - oracle[r['nodeId']]) for r in scores)
if error > 1e-8:
    raise ValueError('PPR_PARITY_FAILED')
report = {'schema': 'atlas.wave35.corpus-fanout-ppr.v1', 'inputSha256': sha(raw),
          'taskKey': graph['taskKey'], 'querySha256': graph['querySha256'], 'seeds': len(seeds),
          'nodes': len(nodes), 'edges': len(edges), 'scores': scores, 'networkxMaxAbsError': error,
          'graphAdmission': False, 'canonicalAuthority': False, 'productionAdmission': False}
data = (json.dumps(report, indent=2, allow_nan=False) + '\n').encode()
Path('.tmp/review/wave35-corpus-fanout-ppr-v1.json').write_bytes(data)
print(json.dumps({'nodes': len(nodes), 'edges': len(edges), 'maxAbsError': error, 'sha256': sha(data)}))
