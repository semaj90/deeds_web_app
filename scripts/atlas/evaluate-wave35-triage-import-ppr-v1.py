"""CPU replay of source-verified task-local import observations, without graph admission."""
from collections import deque
import hashlib
import json
from pathlib import Path
import sys

import networkx as nx

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'python'))
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    root = Path.cwd().resolve()
    raw = Path('.tmp/review/wave35-triage-import-graph-v1.json').read_bytes()
    graph = json.loads(raw)
    nodes = {n['path']: n for n in graph['nodes']}
    if len(nodes) != len(graph['nodes']) or len(nodes) > 512 or graph['seed'] not in nodes:
        raise ValueError('GRAPH_SCOPE_INVALID')
    contents = {}
    for name, node in nodes.items():
        path = (root / name).resolve()
        if not path.is_relative_to(root):
            raise ValueError('SOURCE_OUTSIDE_ROOT')
        contents[name] = path.read_bytes()
        if 'sha256:' + sha(contents[name]) != node['revision']:
            raise ValueError('SOURCE_CHANGED')
    adjacency = {name: [] for name in nodes}
    g = nx.DiGraph()
    g.add_nodes_from(nodes)
    for edge in graph['edges']:
        a, b = edge['from'], edge['to']
        if a not in nodes or b not in nodes or edge['predicate'] != 'STATIC_MODULE_IMPORT':
            raise ValueError('EDGE_INVALID')
        start, end = edge['byteStart'], edge['byteEnd']
        if not 0 <= start < end <= len(contents[a]) or sha(contents[a][start:end]) != edge['spanSha256']:
            raise ValueError('EDGE_SPAN_INVALID')
        if edge['sourceRevision'] != nodes[a]['revision'] or edge['targetRevision'] != nodes[b]['revision']:
            raise ValueError('EDGE_REVISION_INVALID')
        adjacency[a].append(edge)
        g.add_edge(a, b)
    if any(len(v) > 8 for v in adjacency.values()):
        raise ValueError('FANOUT_EXCEEDED')
    seed = graph['seed']
    scores = personalized_pagerank_topk_v1(sorted(nodes), list(g.edges), {seed: 1.0}, iters=200, top_k=len(nodes))
    oracle = nx.pagerank(g, alpha=.85, personalization={n: float(n == seed) for n in nodes},
                         tol=1e-13, max_iter=1000)
    error = max(abs(row['pprScore'] - oracle[row['nodeId']]) for row in scores)
    if error > 1e-8:
        raise ValueError('PPR_ORACLE_MISMATCH')
    witnesses = []
    pending = deque([(seed, [])])
    while pending:
        current, path = pending.popleft()
        if len(path) >= 2:
            continue
        for edge in sorted(adjacency[current], key=lambda e: (e['to'], e['byteStart'])):
            if edge['to'] == seed or any(step['to'] == edge['to'] for step in path):
                continue
            following = path + [edge]
            witnesses.append(following)
            pending.append((edge['to'], following))
            if len(witnesses) > 512:
                raise ValueError('WITNESS_BUDGET_EXCEEDED')
    report = {'schema': 'atlas.wave35.task-import-ppr.v1', 'taskKey': graph['taskKey'],
              'inputSha256': sha(raw), 'seed': seed, 'scores': scores, 'networkxMaxAbsError': error,
              'pathWitnesses': witnesses, 'policy': graph['policy'], 'qualification': 'STATIC_IMPORT_DIAGNOSTIC_ONLY',
              'graphAdmission': False, 'canonicalAuthority': False, 'productionAdmission': False}
    out = (json.dumps(report, indent=2, allow_nan=False) + '\n').encode()
    Path('.tmp/review/wave35-triage-import-ppr-v1.json').write_bytes(out)
    print(json.dumps({'nodes': len(nodes), 'witnesses': len(witnesses), 'maxAbsError': error, 'sha256': sha(out)}))


if __name__ == '__main__':
    main()
