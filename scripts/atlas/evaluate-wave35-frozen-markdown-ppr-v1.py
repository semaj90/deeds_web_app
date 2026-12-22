"""CPU diagnostic PPR over source-bound Markdown links, with independent oracle."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path.cwd()
sys.path.insert(0, str(ROOT / 'python'))
sys.path.insert(0, str(ROOT))
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1
import networkx as nx


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    raw = Path('.tmp/review/wave35-frozen-markdown-graph-v1.json').read_bytes()
    graph = json.loads(raw)
    nodes = {n['id']: n for n in graph['nodes']}
    if len(nodes) != len(graph['nodes']) or len(nodes) > 512 or not set(graph['seeds']) <= nodes.keys():
        raise ValueError('INVALID_NODES')
    if not graph['seeds']:
        raise ValueError('NO_SEEDS')
    for n in nodes.values():
        path = (ROOT / n['sourceRef']).resolve()
        if not path.is_relative_to(ROOT):
            raise ValueError('SOURCE_SCOPE')
        data = path.read_bytes()
        if 'sha256:' + sha(data) != n['revision'] or not 0 <= n['start'] < n['end'] <= len(data):
            raise ValueError('SOURCE_DRIFT')
    edges = []
    for e in graph['edges']:
        a, b = nodes[e['from']], nodes[e['to']]
        data = (ROOT / a['sourceRef']).read_bytes()
        if (e['predicate'] != 'MARKDOWN_LINKS_TO' or e['sourceRef'] != a['sourceRef']
                or e['sourceRevision'] != a['revision'] or not a['start'] <= e['start'] < e['end'] <= a['end']
                or sha(data[e['start']:e['end']]) != e['spanSha256'] or a == b):
            raise ValueError('EDGE_BINDING_INVALID')
        edges.append((e['from'], e['to']))
    if len(edges) != len(set(edges)):
        raise ValueError('DUPLICATE_EDGE')
    g = nx.DiGraph()
    g.add_nodes_from(nodes)
    g.add_edges_from(edges)
    if any(g.out_degree(n) > 8 for n in nodes):
        raise ValueError('FANOUT')
    seeds = graph['seeds']
    weights = {n: 1 / len(seeds) for n in seeds}
    scores = personalized_pagerank_topk_v1(sorted(nodes), list(g.edges), weights, iters=200, top_k=len(nodes))
    oracle = nx.pagerank(g, alpha=.85, personalization={n: weights.get(n, 0) for n in nodes}, tol=1e-13, max_iter=1000)
    error = max(abs(r['pprScore'] - oracle[r['nodeId']]) for r in scores)
    if error > 1e-8:
        raise ValueError('PPR_PARITY_FAILED')
    witnesses = []
    for seed in seeds:
        for target, distance in nx.single_source_shortest_path_length(g, seed, cutoff=2).items():
            if distance:
                witnesses.append(nx.shortest_path(g, seed, target))
    if len(witnesses) > 512:
        raise ValueError('CANDIDATE_CAP')
    out = {'schema': 'atlas.wave35.frozen-markdown-ppr.v1', 'inputSha256': sha(raw),
           'querySha256': graph['querySha256'], 'ordinalChecksum': graph['ordinalChecksum'],
           'nodes': len(nodes), 'edges': len(edges), 'seeds': seeds, 'scores': scores,
           'pathWitnesses': witnesses, 'networkxMaxAbsError': error,
           'qualification': 'SOURCE_BOUND_LINK_DIAGNOSTIC_ONLY', 'graphAdmission': False,
           'canonicalAuthority': False, 'productionAdmission': False}
    data = (json.dumps(out, indent=2, allow_nan=False) + '\n').encode()
    Path('.tmp/review/wave35-frozen-markdown-ppr-v1.json').write_bytes(data)
    print(json.dumps({'edges': len(edges), 'paths': len(witnesses), 'maxAbsError': error, 'sha256': sha(data)}))


if __name__ == '__main__':
    main()
