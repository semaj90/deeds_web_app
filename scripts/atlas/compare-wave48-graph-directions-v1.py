"""Compare directed PPR on the same source-verified diagnostic import graph."""
import hashlib
import json
import sys
from pathlib import Path
from collections import deque

import networkx as nx

sys.path.insert(0, str(Path.cwd().resolve()))
sys.path.insert(0, str(Path('python').resolve()))
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1

def sha(b):
    return hashlib.sha256(b).hexdigest()

raw = Path('.tmp/review/wave35-triage-import-graph-v1.json').read_bytes()
g = json.loads(raw)
root = Path.cwd().resolve()
nodes = {n['path']: n['revision'] for n in g['nodes']}
if len(nodes) != len(g['nodes']) or len(nodes) > 512 or g['seed'] not in nodes:
    raise ValueError('INVALID_NODES')
for name, rev in nodes.items():
    file = (root / name).resolve()
    if not file.is_relative_to(root) or 'sha256:' + sha(file.read_bytes()) != rev:
        raise ValueError('SOURCE_DRIFT')
edges = []
for e in g['edges']:
    a, b = e['from'], e['to']
    if a not in nodes or b not in nodes or e['sourceRevision'] != nodes[a] or e['targetRevision'] != nodes[b]:
        raise ValueError('EDGE_BINDING')
    source = (root / a).read_bytes()
    if sha(source[e['byteStart']:e['byteEnd']]) != e['spanSha256']:
        raise ValueError('SPAN_BINDING')
    edges.append((a,b))
if len(edges) > 4096:
    raise ValueError('EDGE_BUDGET')
seed = g['seed']
results = {}
for direction, pairs in [('forward',edges),('reverse',[(b,a) for a,b in edges])]:
    graph = nx.DiGraph()
    graph.add_nodes_from(nodes)
    graph.add_edges_from(pairs)
    scores = personalized_pagerank_topk_v1(sorted(nodes), list(graph.edges), {seed:1.0}, iters=200, top_k=len(nodes))
    oracle = nx.pagerank(graph, alpha=.85, personalization={n:float(n == seed) for n in nodes}, tol=1e-13, max_iter=1000)
    error = max(abs(s['pprScore']-oracle[s['nodeId']]) for s in scores)
    if error > 1e-8:
        raise ValueError('PPR_PARITY')
    queue, visited, witnesses = deque([(seed, [seed])]), {seed}, []
    while queue:
        node, path = queue.popleft()
        if len(path) >= 3:
            continue
        for dest in sorted(graph.successors(node)):
            if dest not in visited:
                visited.add(dest)
                witnesses.append(path + [dest])
                queue.append((dest, path + [dest]))
    results[direction] = {'scores':scores,'networkxMaxAbsError':error,'paths':witnesses}
report = {'schema':'atlas.wave48.graph-direction-diagnostic.v1','inputSha256':sha(raw),
    'seed':seed,'nodes':len(nodes),'edges':len(edges),'maxHops':2,'results':results,
    'qualification':'SOURCE_VERIFIED_STATIC_IMPORT_ONLY','graphAdmission':False,
    'productionAdmission':False,'trainingEligible':False}
with Path('.tmp/review/wave48-graph-directions-v1.json').open('x',encoding='utf8') as f:
    json.dump(report,f,indent=2,allow_nan=False)
print(json.dumps({k:{'paths':len(v['paths']),'error':v['networkxMaxAbsError']} for k,v in results.items()}))
