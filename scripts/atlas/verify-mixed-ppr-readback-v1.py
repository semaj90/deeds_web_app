"""Independent sparse CPU readback of a pinned mixed diagnostic PPR receipt."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

import numpy as np
from scipy.sparse import csr_matrix, diags

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'python'))
from atlas_graph_runtime.chunk_sort_key_helpers_v1 import code_identifier_tokens_v1


def verify(path, expected, query):
    payload = Path(path).read_bytes()
    if hashlib.sha256(payload).hexdigest() != expected:
        raise ValueError('REPORT_PIN_MISMATCH')
    report = json.loads(payload)
    if hashlib.sha256(query.encode()).hexdigest() != report['querySha256']:
        raise ValueError('QUERY_PIN_MISMATCH')
    results = report['treeRankDiagnostics']
    nodes, edges, owners, context = {}, set(), {}, set()
    for d in report['structuralDiagnostics']:
        g = (d.get('observation') or {}).get('graphObservation')
        if not g or d['canonicalId'] not in results:
            continue
        if any(g[k] != d[k] for k in ('sourceRevision', 'workspaceRevision')):
            raise ValueError('GRAPH_SCOPE_MISMATCH')
        span = g['candidateSpan']
        for n in g['nodes'] + (g.get('compilerReferenceNodes', []) if g.get('compilerReferenceWitnesses') else []):
            key = n['tree_node_id']
            if key in nodes and nodes[key] != n:
                raise ValueError('NODE_CONFLICT')
            nodes[key] = n
            if n.get('contextOnly'):
                context.add(key)
            if span['startByte'] <= n['byte_start'] and n['byte_end'] <= span['endByte']:
                owners.setdefault(key, set()).add(d['canonicalId'])
        edges.update(map(tuple, g['edges'] + g.get('containmentEdges', [])))
        edges.update((w['from'], w['to']) for w in g.get('compilerReferenceWitnesses', []))
    terms = set(t.casefold() for t in re.findall(r'[\w]+', query))
    def matches(name):
        parts = code_identifier_tokens_v1(name) if isinstance(name, str) else []
        return bool(parts and (name.casefold() in terms or all(p.casefold() in terms for p in parts)))
    seeds = {k for k, n in nodes.items() if k not in context and matches(n.get('name'))}
    if not seeds or any(set(r['seedIds']) != seeds for r in results.values()):
        raise ValueError('SEED_SET_INVALID')
    if len(nodes) > 1024 or len(edges) > 4096 or any(a not in nodes or b not in nodes for a, b in edges):
        raise ValueError('GRAPH_INVALID')
    ids = sorted(nodes)
    idx = {key: i for i, key in enumerate(ids)}
    pairs = [(idx[a], idx[b]) for a, b in sorted(edges) if a != b]
    row, col = zip(*pairs) if pairs else ([], [])
    adjacency = csr_matrix((np.ones(len(row)), (row, col)), shape=(len(ids), len(ids)))
    degree = np.asarray(adjacency.sum(axis=1)).ravel()
    inverse = np.divide(1.0, degree, out=np.zeros_like(degree), where=degree != 0)
    transition = diags(inverse) @ adjacency
    seed = np.array([float(k in seeds) / len(seeds) for k in ids])
    score = seed.copy()
    for _ in range(25):
        score = .15 * seed + .85 * (transition.T @ score + score[degree == 0].sum() * seed)
    reachable, frontier = set(seeds), set(seeds)
    for _ in range(2):
        frontier = {b for a, b in edges if a in frontier} - reachable
        reachable.update(frontier)
    checked = 0
    for candidate, result in results.items():
        eligible = [score[idx[k]] for k in reachable if k not in context and candidate in owners.get(k, ())]
        expected_score = round(float(max(eligible)), 8) if eligible else None
        if result['ppr'] != expected_score:
            raise ValueError(f'PPR_MISMATCH:{candidate}:{result["ppr"]}:{expected_score}')
        checked += 1
    return dict(status='PASS', checked=checked, nodes=len(nodes), edges=len(edges),
                mass=float(score.sum()), graphAdmitted=False, inputSha256=expected)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('report')
    parser.add_argument('sha256')
    parser.add_argument('--query', required=True)
    args = parser.parse_args()
    print(json.dumps(verify(args.report, args.sha256, args.query)))
