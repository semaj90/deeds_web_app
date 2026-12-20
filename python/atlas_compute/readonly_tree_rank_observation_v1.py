"""Bounded parser-observation GraphSAGE/PPR diagnostics using existing CPU owners."""
import re
import numpy as np

from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    encode_tree_nodes_graphsage_v1, personalized_pagerank_topk_v1,
)
from atlas_graph_runtime.chunk_sort_key_helpers_v1 import code_identifier_tokens_v1


def observe_tree_rank_v1(rows, query):
    nodes, edges, owners = [], [], {}
    for row in rows:
        graph = row.get('treeDiagnostic')
        if not graph:
            continue
        if graph.get('qualification') != 'OBSERVED_ONLY':
            raise ValueError('TREE_OBSERVATION_QUALIFICATION_INVALID')
        for node in graph['nodes']:
            key = node['tree_node_id']
            if key in owners or not 0 <= node['byte_start'] < node['byte_end']:
                raise ValueError('TREE_OBSERVATION_NODE_INVALID')
            owners[key] = row['canonicalId']
            nodes.append(node)
        edges.extend(graph['edges'])
    if len(nodes) > 1024 or len(edges) > 4096:
        raise ValueError('TREE_OBSERVATION_SCOPE_EXCEEDED')
    if any(len(e) != 2 or any(k not in owners for k in e) for e in edges):
        raise ValueError('TREE_OBSERVATION_EDGE_INVALID')
    terms = {t.casefold() for t in re.findall(r'[\w]+', query)}
    # Match complete names or all identifier components. A partial token
    # overlap alone cannot establish a structural seed.
    def matches_query(name):
        if not isinstance(name, str) or not name:
            return False
        parts = code_identifier_tokens_v1(name)
        return name.casefold() in terms or bool(parts and all(p.casefold() in terms for p in parts))

    seeds = [n['tree_node_id'] for n in nodes if matches_query(n.get('name')) and not n.get('contextOnly')]
    result = {r['canonicalId']: {'qualification': 'OBSERVED_ONLY', 'ppr': None, 'sageCos': None,
        'seedIds': seeds, 'edgeCount': len(edges), 'status': (
            'NO_OBSERVED_NODES' if not nodes else 'NO_QUERY_SEEDS' if not seeds
            else 'NO_OBSERVED_EDGES' if not edges else 'NO_REACHABLE_CANDIDATE'
        )} for r in rows}
    if not seeds or not edges:
        return result
    ids = [n['tree_node_id'] for n in nodes]
    ppr = {r['nodeId']: r['pprScore'] for r in personalized_pagerank_topk_v1(ids, edges,
        {s: 1.0 for s in seeds}, top_k=len(ids))}
    vectors = encode_tree_nodes_graphsage_v1(nodes, edges, out_dim=64, hops=2, seed=17)['embeddings']
    index = {key: i for i, key in enumerate(ids)}
    context_only = {n['tree_node_id'] for n in nodes if n.get('contextOnly')}
    # Self matches and file roots are useful context, not evidence of a
    # related structural candidate. Require a directed path from a query seed.
    adjacency = {key: [] for key in ids}
    for a, b in edges:
        adjacency[a].append(b)
    reachable, frontier = set(seeds), list(seeds)
    while frontier:
        for nxt in adjacency[frontier.pop()]:
            if nxt not in reachable:
                reachable.add(nxt)
                frontier.append(nxt)
    for key in ids:
        if key in context_only or key in seeds or key not in reachable:
            continue
        entry = result[owners[key]]
        entry['status'] = 'OBSERVED_PATH'
        entry['ppr'] = max(entry['ppr'] or 0.0, ppr[key])
        cos = max(float(np.dot(vectors[index[key]], vectors[index[s]])) for s in seeds)
        entry['sageCos'] = cos if entry['sageCos'] is None else max(entry['sageCos'], cos)
    return result


if __name__ == '__main__':
    import json
    import sys
    payload = json.load(sys.stdin)
    print(json.dumps(observe_tree_rank_v1(payload['rows'], payload['query']), allow_nan=False))
