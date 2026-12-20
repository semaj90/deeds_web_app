import pytest
from atlas_compute.qualified_rank_feature_projection_v1 import (
    project_qualified_lexical_rows_v1, observe_readonly_rank_routing_v1, observe_readonly_graph_routing_v1,
)


def test_graph_routing_is_advisory_and_never_authorizes():
    observation = dict(status='ADVISORY_ONLY', canonicalAuthority=False, executionAuthorized=False, candidateCount=5)
    belief = observe_readonly_graph_routing_v1(observation)
    assert belief['fsmAuthorityPreserved'] is True
    assert belief['authorizationDecision'] == 'DELEGATED_TO_FSM'
    assert belief['canonicalAuthority'] is False
    for patch in ({'executionAuthorized': True}, {'canonicalAuthority': True}, {'candidateCount': -1}):
        with pytest.raises(ValueError, match='GRAPH_ROUTING_'):
            observe_readonly_graph_routing_v1({**observation, **patch})


def row(key, score, text):
    return dict(canonicalId=key, sourceRevision='source', workspaceRevision='workspace', bm25CsrScore=score, text=text)


def test_readonly_routing_keeps_execution_under_fsm():
    projection = project_qualified_lexical_rows_v1([row('a', 1, 'postgres')], 'postgres')
    belief = observe_readonly_rank_routing_v1(projection)
    assert belief['authorizationDecision'] == 'DELEGATED_TO_FSM'
    assert belief['fsmAuthorityPreserved'] is True
    assert belief['canonicalAuthority'] is False
    assert belief['topState'] in ('BLOCKED', 'STALE_SOURCE')
    assert belief['posteriorSum'] == pytest.approx(1)
    with pytest.raises(ValueError, match='SCOPE_INVALID'):
        observe_readonly_rank_routing_v1({'identities': []})


def test_projection_keeps_missing_features_unavailable_and_rows_aligned():
    result = project_qualified_lexical_rows_v1([row('a', 4, 'postgres café'), row('b', 0, 'other text')], 'postgres')
    names = result['featureNames']
    assert result['identities'] == [
        dict(canonicalId=k, sourceRevision='source', workspaceRevision='workspace') for k in ('a', 'b')
    ]
    assert result['featureSchemaRevision'] == 'atlas-rank-features-v1'
    assert result['featureSchemaSha256'] == '9e8694089dfbfe2b0b7dea2ce07003148f35f24b7a679e85141362e10d2326a3'
    assert len(names) == 13
    assert result['values'][0][names.index('bm25_csr_norm')] == 1
    assert result['values'][1][names.index('bm25_csr_norm')] == 0
    assert result['availability'][1][names.index('bm25_csr_norm')]
    assert not any(result['availability'][i][names.index('eg2_768_cos')] for i in (0, 1))
    assert sum(result['availability'][0]) == 4
    assert result['values'][0][names.index('user_term_weight_norm')] > 0
    assert result['values'][1][names.index('user_term_weight_norm')] == 0
    assert result['canonicalAuthority'] is False


def test_projection_rejects_duplicate_and_nonfinite_rows():
    with pytest.raises(ValueError, match='IDENTITY_INVALID'):
        project_qualified_lexical_rows_v1([row('a', 1, 'a'), row('a', 1, 'b')], 'a')
    with pytest.raises(ValueError, match='BM25_INVALID'):
        project_qualified_lexical_rows_v1([row('a', float('nan'), 'a')], 'a')


def test_projection_rejects_mixed_workspaces_and_invalid_scores():
    other = row('b', 1, 'b')
    other['workspaceRevision'] = 'other'
    with pytest.raises(ValueError, match='IDENTITY_INVALID'):
        project_qualified_lexical_rows_v1([row('a', 1, 'a'), other], 'a')
    for score in (None, True, float('inf'), -1, '1'):
        with pytest.raises(ValueError, match='BM25_INVALID'):
            project_qualified_lexical_rows_v1([row('a', score, 'a')], 'a')


def test_symbol_hit_requires_explicit_valid_evidence_value():
    candidate = row('a', 1, 'postgres')
    candidate['explicitSymbolHit'] = 1
    result = project_qualified_lexical_rows_v1([candidate], 'postgres')
    index = result['featureNames'].index('explicit_symbol_hit')
    assert result['values'][0][index] == 1 and result['availability'][0][index]
    for invalid in (True, 2, float('nan'), '1'):
        candidate['explicitSymbolHit'] = invalid
        with pytest.raises(ValueError, match='SYMBOL_INVALID'):
            project_qualified_lexical_rows_v1([candidate], 'postgres')


def test_original_source_span_size_is_used_and_validated():
    candidate = row('a', 1, 'x\ny')
    candidate['sourceSpanBytes'] = 4  # Original CRLF bytes.
    result = project_qualified_lexical_rows_v1([candidate], 'x')
    index = result['featureNames'].index('byte_span_log_norm')
    import math
    assert result['values'][0][index] == pytest.approx(math.log1p(4) / 10)
    for invalid in (0, -1, True, 1.5):
        candidate['sourceSpanBytes'] = invalid
        with pytest.raises(ValueError, match='SPAN_INVALID'):
            project_qualified_lexical_rows_v1([candidate], 'x')


def test_routing_uses_previous_belief_and_keeps_fsm_authority():
    candidate = row('a', 1, 'postgres')
    candidate['explicitSymbolHit'] = 1
    projection = project_qualified_lexical_rows_v1([candidate], 'postgres')
    first = observe_readonly_rank_routing_v1(projection)
    second = observe_readonly_rank_routing_v1(projection, previous_posterior=first['posteriorByState'])
    assert second['posteriorByState'] != first['posteriorByState']
    assert second['posteriorSum'] == pytest.approx(1)
    assert second['authorizationDecision'] == 'DELEGATED_TO_FSM'
    assert second['canonicalAuthority'] is False


def test_routing_rejects_invalid_alignment_and_prior():
    projection = project_qualified_lexical_rows_v1([row('a', 1, 'postgres')], 'postgres')
    with pytest.raises(ValueError, match='PRIOR_INVALID'):
        observe_readonly_rank_routing_v1(projection, previous_posterior={'BLOCKED': 1})
    projection['availability'][0].pop()
    with pytest.raises(ValueError, match='ALIGNMENT_INVALID'):
        observe_readonly_rank_routing_v1(projection)


def test_routing_rejects_wrong_abi_and_nonfinite_values():
    projection = project_qualified_lexical_rows_v1([row('a', 1, 'postgres')], 'postgres')
    projection['featureSchemaSha256'] = 'wrong'
    with pytest.raises(ValueError, match='ABI_INVALID'):
        observe_readonly_rank_routing_v1(projection)
    from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import atlas_rank_feature_schema_sha256_v1
    projection['featureSchemaSha256'] = atlas_rank_feature_schema_sha256_v1()
    projection['values'][0][0] = float('nan')
    with pytest.raises(ValueError, match='VALUE_INVALID'):
        observe_readonly_rank_routing_v1(projection)
def test_frozen_line_depth_proxy_requires_explicit_recipe():
    candidate = row('depth', 1, 'postgres')
    candidate['frozenLineDepthObservation'] = {'recipe': 'frozen-eg2-contextual-ranker-line-start-over-400-v1',
                                             'lineStart': 80, 'qualification': 'DIAGNOSTIC_PROXY'}
    result = project_qualified_lexical_rows_v1([candidate], 'postgres')
    index = result['featureNames'].index('ast_depth_norm')
    assert result['availability'][0][index] is True
    assert abs(result['values'][0][index] - 0.2) < 1e-6
    candidate['frozenLineDepthObservation']['recipe'] = 'unknown'
    with pytest.raises(ValueError, match='DEPTH_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'postgres')
def test_eg2_diagnostic_is_bound_to_query_and_source_text():
    import hashlib
    import pytest
    digest = lambda s: hashlib.sha256(s.encode('utf-8')).hexdigest()
    candidate = row('a', 1, 'postgres café')
    candidate['eg2Diagnostic'] = {
        'querySha256': digest('postgres'), 'contentSha256': digest(candidate['text']),
        'qualification': 'DIAGNOSTIC_ONLY',
        'cosines': {f'eg2_{dim}_cos': 0.5 for dim in (768, 512, 256, 128)},
    }
    result = project_qualified_lexical_rows_v1([candidate], 'postgres')
    for dim in (768, 512, 256, 128):
        index = result['featureNames'].index(f'eg2_{dim}_cos')
        assert result['availability'][0][index] and result['values'][0][index] == 0.5
    with pytest.raises(ValueError, match='EG2_BINDING_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'different')
    candidate['eg2Diagnostic']['cosines']['eg2_512_cos'] = float('nan')
    with pytest.raises(ValueError, match='EG2_SCORE_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'postgres')
