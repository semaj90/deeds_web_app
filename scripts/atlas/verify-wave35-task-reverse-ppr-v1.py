"""Verify task-rooted path witnesses and scores with an independent graph oracle."""
import hashlib
import json
from pathlib import Path

import networkx as nx

root = Path('.tmp/review')
def sha(b):
    return hashlib.sha256(b).hexdigest()
def load(name):
    raw = (root / name).read_bytes()
    return raw, json.loads(raw)

_, report = load('wave35-task-reverse-ppr-v1.json')
fr, forward = load('wave35-triage-import-graph-v1.json')
rr, reverse = load('wave35-task-reverse-imports-v1.json')
_, check = load('wave35-task-reverse-import-readback-v1.json')
if (sha(fr) != report['forwardSha256'] or sha(rr) != report['reverseSha256']
        or sha(rr) != check['inputSha256'] or report['seed'] != forward['seed']):
    raise ValueError('BINDING')
def edge_key(e):
    return e['from'], e['to'], e['spanSha256']
witnesses = {edge_key(e) for e in forward['edges'] + reverse['edges']}
for dest, path in report['paths'].items():
    current = report['seed']
    if len(path) > 2:
        raise ValueError('DEPTH')
    for step in path:
        edge = step['witness']
        if edge_key(edge) not in witnesses or step['from'] != current:
            raise ValueError('WITNESS')
        pair = (edge['from'], edge['to']) if step['direction'] == 'FORWARD' else (edge['to'], edge['from'])
        if pair != (step['from'], step['to']):
            raise ValueError('DIRECTION')
        current = step['to']
    if current != dest:
        raise ValueError('DESTINATION')
g = nx.DiGraph()
g.add_nodes_from(report['paths'])
for path in report['paths'].values():
    for step in path:
        g.add_edge(step['from'], step['to'])
        g.add_edge(step['to'], step['from'])
# The producer can include additional edges between already visited nodes.
# Reconstruct those from the same bounded ordering rather than assume the BFS tree is the graph.
adj = {}
for e in reverse['edges']:
    adj.setdefault(e['to'], []).append((e['from'], 'REVERSE'))
for e in forward['edges']:
    adj.setdefault(e['from'], []).append((e['to'], 'FORWARD'))
for node, path in report['paths'].items():
    if len(path) >= 2:
        continue
    used = set()
    for dest, _ in sorted(adj.get(node, [])):
        if dest in used or len(used) >= 8:
            continue
        used.add(dest)
        if dest not in report['paths']:
            raise ValueError('UNBOUND_TARGET')
        g.add_edge(node, dest)
        g.add_edge(dest, node)
oracle = nx.pagerank(g, alpha=.85, personalization={n: float(n == report['seed']) for n in g}, tol=1e-13, max_iter=1000)
error = max(abs(r['pprScore'] - oracle[r['nodeId']]) for r in report['scores'])
if error > 1e-8:
    raise ValueError('NUMERICAL_PARITY')
result = {'schema': 'atlas.wave35.task-reverse-ppr-readback.v1', 'taskKey': report['taskKey'],
          'verifiedPaths': len(report['paths']), 'reversePaths': report['reversePaths'],
          'networkxMaxAbsError': error, 'graphAdmission': False, 'productionAdmission': False}
(root / 'wave35-task-reverse-ppr-readback-v1.json').write_text(json.dumps(result, indent=2)+'\n', encoding='utf8')
print(json.dumps(result))
