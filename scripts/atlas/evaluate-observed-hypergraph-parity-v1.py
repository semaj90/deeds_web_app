"""Compare sparse PPR to independent bounded dense/NetworkX oracles."""
import hashlib
import json
import sys
from pathlib import Path

import networkx as nx
import numpy as np
from scipy import sparse

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'python'))
from atlas_compute.spectral_reference import (hypergraph_operators_reference,
    hypergraph_personalized_pagerank_sparse, hypergraph_spectral_sparse_v1)
from atlas_compute.topology_geometry_metrics_v1 import compare_subspaces_v1

source, expected, output = sys.argv[1:]
if not output.startswith('.tmp/review/') or Path(output).exists():
    raise ValueError('NEW_SCRATCH_OUTPUT_REQUIRED')
raw = Path(source).read_bytes()
if hashlib.sha256(raw).hexdigest() != expected:
    raise ValueError('INPUT_CHECKSUM_MISMATCH')
env = json.loads(raw)
if env.get('schema') != 'atlas.observed-hypergraph-input.v1' or env.get('canonicalAuthority') is not False:
    raise ValueError('OBSERVED_GRAPH_REQUIRED')
edges = env['edges']
if not 1 <= len(edges) <= 64:
    raise ValueError('GRAPH_BUDGET_INVALID')
memberships, seeds = [], set()
for edge in edges:
    if edge['lifecycle'] != 'OBSERVED' or edge['graphRevision'] != env['graphRevision'] or edge['workspaceRevision'] != env['workspaceRevision']:
        raise ValueError('GRAPH_SCOPE_MISMATCH')
    members = edge['members']
    keys = [(m['type'], m['id']) for m in members]
    if not 3 <= len(keys) <= 64 or len(set(keys)) != len(keys):
        raise ValueError('GRAPH_MEMBERS_INVALID')
    memberships.append(keys)
    seeds.update(key for key, member in zip(keys, members) if member['role'] == 'Task')
nodes = sorted(set().union(*map(set, memberships)))
if not seeds or len(nodes) + 1 > 2048 or (len(nodes) + 1) * len(edges) > 4_194_304:
    raise ValueError('DENSE_ORACLE_BUDGET_INVALID')
index = {key: i for i, key in enumerate(nodes)}
# Extra isolated vertex exercises the documented isolated-node policy.
h = np.zeros((len(nodes) + 1, len(edges)), dtype=np.float64)
for col, keys in enumerate(memberships):
    for key in keys:
        h[index[key], col] = 1
weights = np.ones(len(edges))
transition, laplacian, _ = hypergraph_operators_reference(h, weights)
cases = []
for seed_ids in ([index[key] for key in sorted(seeds)], [len(nodes)]):
    seed = np.zeros(len(nodes) + 1)
    seed[seed_ids] = 1 / len(seed_ids)
    dense = np.linalg.solve(np.eye(len(seed)) - 0.85 * transition.T, 0.15 * seed)
    result = hypergraph_personalized_pagerank_sparse(sparse.csr_matrix(h), weights, seed_ids)
    graph = nx.from_numpy_array(transition, create_using=nx.DiGraph)
    personalization = dict(enumerate(seed))
    nx_scores = nx.pagerank(graph, alpha=0.85, personalization=personalization,
                             dangling=personalization, tol=1e-12, max_iter=1000)
    nx_vector = np.array([nx_scores[i] for i in range(len(seed))])
    error = float(np.abs(result['scores'] - dense).sum())
    nx_error = float(np.abs(result['scores'] - nx_vector).sum())
    if error > 1e-6 or nx_error > 1e-6 or not result['converged']:
        raise ValueError('HYPERGRAPH_PARITY_FAILED')
    cases.append({'seedCount': len(seed_ids), 'isolatedSeed': seed_ids == [len(nodes)],
                  'denseL1Error': error, 'networkxL1Error': nx_error,
                  'residualL1': result['residualL1'], 'iterations': result['iterations']})
# Compare the nonzero eigenspace only when the cutoff separates it from
# neighboring modes. Degenerate eigenvectors may rotate within their space.
values, vectors = np.linalg.eigh(laplacian)
positive = np.flatnonzero(values > 1e-7)
dimensions = min(4, len(positive))
spectral = {'status': 'INSUFFICIENT_NONZERO_MODES', 'dimensions': dimensions}
if dimensions:
    sparse_modes = hypergraph_spectral_sparse_v1(sparse.csr_matrix(h), weights,
        dimensions=dimensions, isolated_policy='exclude')
    selected = positive[:dimensions]
    gap = float(values[positive[dimensions]] - values[selected[-1]]) if len(positive) > dimensions else None
    stable = gap is None or gap > 1e-7
    spectral = {'status': 'SUBSPACE_COMPARABLE' if stable else 'DEGENERATE_BOUNDARY',
        'dimensions': dimensions, 'denseBoundaryGap': gap,
        'eigenvalueMaxError': float(np.max(np.abs(sparse_modes['eigenvalues'] - values[selected]))),
        'residualFrobenius': sparse_modes['residualFrobenius'],
        'isolatedCount': sparse_modes['isolatedCount'],
        'subspace': compare_subspaces_v1(vectors[:, selected], sparse_modes['vectors']) if stable else None}
    if not stable:
        # Compare the entire tied eigenspace when it fits the solver budget.
        # A four-column slice through a repeated eigenvalue is not unique.
        end = dimensions
        while end < len(positive) and abs(values[positive[end]] - values[selected[-1]]) <= 1e-7:
            end += 1
        if end <= 32:
            expanded = hypergraph_spectral_sparse_v1(sparse.csr_matrix(h), weights,
                dimensions=end, isolated_policy='exclude')
            comparison = compare_subspaces_v1(vectors[:, positive[:end]], expanded['vectors'])
            spectral['completeTiedSubspace'] = {'dimensions': end, **comparison}
            if comparison['maxPrincipalAngle'] > 1e-5 or comparison['procrustesResidual'] > 1e-5:
                raise ValueError('HYPERGRAPH_TIED_SUBSPACE_PARITY_FAILED')
    if spectral['eigenvalueMaxError'] > 1e-7 or spectral['residualFrobenius'] > 1e-7:
        raise ValueError('HYPERGRAPH_SPECTRAL_PARITY_FAILED')
    if stable and (spectral['subspace']['maxPrincipalAngle'] > 1e-5
                   or spectral['subspace']['procrustesResidual'] > 1e-5):
        raise ValueError('HYPERGRAPH_SUBSPACE_PARITY_FAILED')
report = {'schema': 'atlas.observed-hypergraph-parity.v1', 'inputSha256': expected,
          'nodeCount': len(nodes), 'edgeCount': len(edges), 'cases': cases,
          'laplacianSymmetryError': float(np.linalg.norm(laplacian - laplacian.T)), 'spectral': spectral,
          'canonicalAuthority': False, 'writesPerformed': False}
data = (json.dumps(report, sort_keys=True, indent=2, allow_nan=False) + '\n').encode()
with Path(output).open('xb') as out:
    out.write(data)
print(json.dumps({'output': output, 'sha256': hashlib.sha256(data).hexdigest(), 'cases': cases}))
