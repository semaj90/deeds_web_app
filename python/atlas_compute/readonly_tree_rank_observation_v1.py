"""Bounded parser-observation GraphSAGE/PPR diagnostics using existing CPU owners."""
import re
import numpy as np

from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    encode_tree_nodes_graphsage_v1, personalized_pagerank_topk_v1,
)
from atlas_graph_runtime.chunk_sort_key_helpers_v1 import code_identifier_tokens_v1


def observe_tree_rank_v1(rows, query):
    nodes, edges, owners = [], [], {}
    node_by_id, edge_set = {}, set()
    for row in rows:
        graph = row.get('treeDiagnostic')
        if not graph:
            continue
        if graph.get('qualification') != 'OBSERVED_ONLY':
            raise ValueError('TREE_OBSERVATION_QUALIFICATION_INVALID')
        containment = graph.get('containmentEdges', [])
        if containment:
            if (graph.get('containmentRecipe') != 'strict-byte-span-containment-v1'
                    or any(not isinstance(graph.get(k), str) or graph[k] != row.get(k)
                           for k in ('sourceRef', 'sourceRevision', 'workspaceRevision'))):
                raise ValueError('TREE_CONTAINMENT_SCOPE_INVALID')
            local = {n['tree_node_id']: n for n in graph['nodes']}
            for edge in containment:
                if not isinstance(edge, (list, tuple)) or len(edge) != 2 or any(k not in local for k in edge):
                    raise ValueError('TREE_CONTAINMENT_EDGE_INVALID')
                a, b = (local[k] for k in edge)
                if not (a['byte_start'] <= b['byte_start'] and a['byte_end'] >= b['byte_end']
                        and (a['byte_start'], a['byte_end']) != (b['byte_start'], b['byte_end'])):
                    raise ValueError('TREE_CONTAINMENT_EDGE_INVALID')
        compiler_witnesses = graph.get('compilerReferenceWitnesses', [])
        extra_nodes = graph.get('compilerReferenceNodes', []) if compiler_witnesses else []
        if compiler_witnesses:
            if (len(compiler_witnesses) > 128 or len(extra_nodes) > 1024 or
                    any(graph.get(k) != row.get(k) for k in ('sourceRef', 'sourceRevision', 'workspaceRevision'))):
                raise ValueError('TREE_COMPILER_SCOPE_INVALID')
            local = {n['tree_node_id']: n for n in extra_nodes}
            for w in compiler_witnesses:
                if (any(w.get(k) != graph.get(k) for k in ('sourceRef', 'sourceRevision', 'workspaceRevision'))
                        or w.get('recipe') != 'ts-morph-same-file-reference-v1'
                        or w.get('qualification') != 'OBSERVED_ONLY' or w.get('from') not in local or w.get('to') not in local
                        or not local[w['to']]['byte_start'] <= w['startByte'] < w['endByte'] <= local[w['to']]['byte_end']):
                    raise ValueError('TREE_COMPILER_WITNESS_INVALID')
        for node in [*graph['nodes'], *extra_nodes]:
            key = node['tree_node_id']
            if not isinstance(key, str) or not key or not 0 <= node['byte_start'] < node['byte_end']:
                raise ValueError('TREE_OBSERVATION_NODE_INVALID')
            if key in node_by_id and node_by_id[key] != node:
                raise ValueError('TREE_OBSERVATION_NODE_CONFLICT')
            if key not in node_by_id:
                node_by_id[key] = node
                nodes.append(node)
            span = graph.get('candidateSpan')
            if span is not None:
                if (not isinstance(span, dict) or type(span.get('startByte')) is not int
                        or type(span.get('endByte')) is not int or not 0 <= span['startByte'] < span['endByte']):
                    raise ValueError('TREE_CANDIDATE_SPAN_INVALID')
                owns = span['startByte'] <= node['byte_start'] and node['byte_end'] <= span['endByte']
            else:
                # Legacy diagnostic fixtures have no candidate span.
                owns = True
            owners.setdefault(key, set())
            if owns:
                owners[key].add(row['canonicalId'])
        for edge in [*graph['edges'], *containment, *[(w['from'], w['to']) for w in compiler_witnesses]]:
            if not isinstance(edge, (list, tuple)) or len(edge) != 2 or not all(isinstance(k, str) for k in edge):
                raise ValueError('TREE_OBSERVATION_EDGE_INVALID')
            edge_set.add(tuple(edge))
    edges = sorted(edge_set)
    nodes.sort(key=lambda node: node['tree_node_id'])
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

    seeds = sorted(n['tree_node_id'] for n in nodes if matches_query(n.get('name')) and not n.get('contextOnly'))
    result = {r['canonicalId']: {'qualification': 'OBSERVED_ONLY', 'ppr': None, 'sageCos': None,
        'seedIds': seeds, 'edgeCount': len(edges), 'pathWitness': None, 'status': (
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
    # A seed's own personalized PageRank is a valid observed score for the
    # candidate containing its declaration. It is not a dependency witness.
    for seed in seeds:
        for owner in owners[seed]:
            entry = result[owner]
            entry['status'] = 'OBSERVED_QUERY_SEED'
            entry['ppr'] = max(entry['ppr'] or 0.0, ppr[seed])
            entry['seedWitness'] = seed
    # Self matches and file roots are useful context, not evidence of a
    # related structural candidate. Require a directed path from a query seed.
    adjacency = {key: [] for key in ids}
    for a, b in edges:
        adjacency[a].append(b)
    reachable, frontier = set(seeds), set(seeds)
    witnesses = {seed: (seed,) for seed in seeds}
    # The KAG observation contract permits at most two relationship hops.
    # Keep shortest directed distances as witnesses for each candidate.
    distance = {seed: 0 for seed in seeds}
    for hop in (1, 2):
        following = set()
        for key in sorted(frontier, key=lambda k: witnesses[k]):
            for nxt in sorted(adjacency[key]):
                if nxt not in reachable and nxt not in following:
                    following.add(nxt)
                    distance[nxt] = hop
                    witnesses[nxt] = (*witnesses[key], nxt)
        reachable.update(following)
        frontier = following
    for key in ids:
        if key in context_only or key in seeds or key not in reachable:
            continue
        path = list(witnesses[key])
        cos = max(float(np.dot(vectors[index[key]], vectors[index[s]])) for s in seeds)
        for owner in owners[key]:
            entry = result[owner]
            entry['status'] = 'OBSERVED_PATH'
            entry['minimumSeedHops'] = min(entry.get('minimumSeedHops', 3), distance[key])
            previous = entry['pathWitness']
            if previous is None or (len(path), path) < (len(previous), previous):
                entry['pathWitness'] = path
            entry['ppr'] = max(entry['ppr'] or 0.0, ppr[key])
            # Seed-initialized weights are diagnostic and cannot qualify the learned feature.
            entry['diagnosticSageCos'] = cos if entry.get('diagnosticSageCos') is None else max(entry['diagnosticSageCos'], cos)
            entry['sageQualification'] = 'UNTRAINED_DIAGNOSTIC'
    return result


if __name__ == '__main__':
    import json
    import sys
    payload = json.load(sys.stdin)
    print(json.dumps(observe_tree_rank_v1(payload['rows'], payload['query']), allow_nan=False))
