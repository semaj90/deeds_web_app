import pytest
from atlas_compute.readonly_tree_rank_observation_v1 import observe_tree_rank_v1


def test_tree_scores_require_real_edges_and_query_seeds():
    graph = {'qualification': 'OBSERVED_ONLY', 'nodes': [
        dict(tree_node_id='a', node_type='function', name='search', depth=1, byte_start=0, byte_end=8),
        dict(tree_node_id='b', node_type='call', name='lookup', depth=2, byte_start=9, byte_end=15)],
        'edges': [['a', 'b']]}
    rows = [dict(canonicalId='one', treeDiagnostic=graph), dict(canonicalId='two')]
    result = observe_tree_rank_v1(rows, 'search')
    assert 0 < result['one']['ppr'] <= 1 and result['one']['sageCos'] is None
    assert result['one']['diagnosticSageCos'] is not None
    assert result['one']['sageQualification'] == 'UNTRAINED_DIAGNOSTIC'
    assert result['two']['ppr'] is None
    assert result['one']['status'] == 'OBSERVED_PATH'
    assert result['two']['status'] == 'NO_REACHABLE_CANDIDATE'
    assert observe_tree_rank_v1(rows, 'unknown')['one']['ppr'] is None
    assert observe_tree_rank_v1(rows, 'unknown')['one']['status'] == 'NO_QUERY_SEEDS'
    graph['edges'] = [['a', 'missing']]
    with pytest.raises(ValueError, match='EDGE_INVALID'):
        observe_tree_rank_v1(rows, 'search')


def test_identifier_components_require_complete_match_and_exclude_context():
    graph = {'qualification': 'OBSERVED_ONLY', 'nodes': [
        dict(tree_node_id='a', node_type='function', name='resolvePacket', depth=1, byte_start=0, byte_end=8),
        dict(tree_node_id='b', node_type='call', name='lookup', depth=2, byte_start=9, byte_end=15),
        dict(tree_node_id='root', node_type='file', name='packet', contextOnly=True, depth=0, byte_start=0, byte_end=15)],
        'edges': [['a', 'b']]}
    rows = [dict(canonicalId='one', treeDiagnostic=graph)]
    assert observe_tree_rank_v1(rows, 'resolve packet')['one']['seedIds'] == ['a']
    assert observe_tree_rank_v1(rows, 'packet')['one']['seedIds'] == []


def test_structural_evidence_stops_after_two_directed_hops():
    nodes = [dict(tree_node_id=key, node_type='function', name=name, depth=1,
                  byte_start=i * 2, byte_end=i * 2 + 1)
             for i, (key, name) in enumerate([('a', 'search'), ('b', 'middle'), ('c', 'next'), ('d', 'far')])]
    graph = dict(qualification='OBSERVED_ONLY', nodes=nodes[:3], edges=[['a', 'b'], ['b', 'c']])
    rows = [dict(canonicalId='near', treeDiagnostic={**graph, 'nodes': nodes[:3], 'edges': graph['edges'][:2]}),
            dict(canonicalId='far', treeDiagnostic={**graph, 'nodes': nodes[3:], 'edges': []})]
    result = observe_tree_rank_v1(rows, 'search')
    assert result['near']['minimumSeedHops'] == 1
    assert result['far']['ppr'] is None
    assert result['far']['sageCos'] is None
    rows[0]['treeDiagnostic']['edges'] = [*graph['edges'], ['c', 'd']]
    assert observe_tree_rank_v1(rows, 'search')['far']['ppr'] is None


def test_overlapping_chunks_share_nodes_without_double_counting():
    a = dict(tree_node_id='a', name='search', node_type='function', depth=1, byte_start=0, byte_end=4)
    b = dict(tree_node_id='b', name='lookup', node_type='call', depth=2, byte_start=5, byte_end=10)
    graph = dict(qualification='OBSERVED_ONLY', nodes=[a, b], edges=[['a', 'b']])
    rows = [dict(canonicalId=k, treeDiagnostic=graph) for k in ('one', 'two')]
    result = observe_tree_rank_v1(rows, 'search')
    assert result['one'] == result['two']
    assert result['one']['edgeCount'] == 1
    rows[1]['treeDiagnostic'] = {**graph, 'nodes': [a, {**b, 'depth': 3}]}
    with pytest.raises(ValueError, match='NODE_CONFLICT'):
        observe_tree_rank_v1(rows, 'search')


def test_query_seed_ppr_is_owned_by_containing_candidate_only():
    nodes = [dict(tree_node_id='a', name='search', node_type='function', depth=1, byte_start=0, byte_end=4),
             dict(tree_node_id='b', name='lookup', node_type='call', depth=2, byte_start=1, byte_end=3)]
    graph = dict(qualification='OBSERVED_ONLY', nodes=nodes, edges=[], containmentEdges=[['a', 'b']],
                 containmentRecipe='strict-byte-span-containment-v1', sourceRef='a.ts', sourceRevision='s',
                 workspaceRevision='w', candidateSpan=dict(startByte=0, endByte=4))
    row = dict(canonicalId='one', sourceRef='a.ts', sourceRevision='s', workspaceRevision='w', treeDiagnostic=graph)
    other = {**row, 'canonicalId': 'two', 'treeDiagnostic': {**graph, 'candidateSpan': dict(startByte=5, endByte=8)}}
    result = observe_tree_rank_v1([row, other], 'search')
    assert result['one']['ppr'] > 0 and result['one']['seedWitness'] == 'a'
    assert result['two']['ppr'] is None
    with pytest.raises(ValueError, match='CONTAINMENT_SCOPE_INVALID'):
        observe_tree_rank_v1([{**row, 'sourceRevision': 'stale'}], 'search')
    graph['containmentEdges'] = [['b', 'a']]
    with pytest.raises(ValueError, match='CONTAINMENT_EDGE_INVALID'):
        observe_tree_rank_v1([row], 'search')


def test_compiler_reference_requires_matching_revision_and_span():
    nodes = [dict(tree_node_id='a', name='search', node_type='function', depth=1, byte_start=0, byte_end=6),
             dict(tree_node_id='b', name='use', node_type='function', depth=1, byte_start=8, byte_end=20)]
    scope = dict(sourceRef='a.ts', sourceRevision='s', workspaceRevision='w')
    witness = dict(**scope, **{'from': 'a', 'to': 'b'}, startByte=12, endByte=18,
                   recipe='ts-morph-same-file-reference-v1', qualification='OBSERVED_ONLY')
    graph = dict(**scope, qualification='OBSERVED_ONLY', nodes=nodes, edges=[],
                 candidateSpan=dict(startByte=8, endByte=20), compilerReferenceWitnesses=[witness], compilerReferenceNodes=nodes)
    candidate = dict(**scope, canonicalId='c', treeDiagnostic=graph)
    assert observe_tree_rank_v1([candidate], 'search')['c']['ppr'] > 0
    witness['sourceRevision'] = 'stale'
    with pytest.raises(ValueError, match='COMPILER_WITNESS_INVALID'):
        observe_tree_rank_v1([candidate], 'search')
