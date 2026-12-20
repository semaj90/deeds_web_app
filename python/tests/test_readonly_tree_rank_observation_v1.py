import pytest
from atlas_compute.readonly_tree_rank_observation_v1 import observe_tree_rank_v1


def test_tree_scores_require_real_edges_and_query_seeds():
    graph = {'qualification': 'OBSERVED_ONLY', 'nodes': [
        dict(tree_node_id='a', node_type='function', name='search', depth=1, byte_start=0, byte_end=8),
        dict(tree_node_id='b', node_type='call', name='lookup', depth=2, byte_start=9, byte_end=15)],
        'edges': [['a', 'b']]}
    rows = [dict(canonicalId='one', treeDiagnostic=graph), dict(canonicalId='two')]
    result = observe_tree_rank_v1(rows, 'search')
    assert 0 < result['one']['ppr'] <= 1 and result['one']['sageCos'] is not None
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
