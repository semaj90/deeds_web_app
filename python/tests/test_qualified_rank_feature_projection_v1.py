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


def symbol_fixture(candidate, name):
    candidate['sourceRef'] = 'a.ts'
    candidate['symbolObservation'] = {**{k: candidate[k] for k in ('canonicalId', 'sourceRef', 'sourceRevision', 'workspaceRevision')},
                                      'symbolVersionId': 'symbol:1', 'qualifiedName': name, 'sourceSpanSha256': 'a' * 64}
    candidate['explicitSymbolHit'] = 1
    return candidate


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
    assert sum(result['availability'][0]) == 3
    assert not result['availability'][0][names.index('byte_span_log_norm')]
    assert result['values'][0][names.index('user_term_weight_norm')] > 0
    assert result['values'][1][names.index('user_term_weight_norm')] == 0
    assert result['canonicalAuthority'] is False


def test_projection_rejects_duplicate_and_nonfinite_rows():
    with pytest.raises(ValueError, match='IDENTITY_INVALID'):
        project_qualified_lexical_rows_v1([row('a', 1, 'a'), row('a', 1, 'b')], 'a')
    with pytest.raises(ValueError, match='BM25_INVALID'):
        project_qualified_lexical_rows_v1([row('a', float('nan'), 'a')], 'a')


def test_tree_features_are_computed_from_bounded_observations_not_supplied_scores():
    candidate = row('a', 1, 'search lookup')
    candidate['treeRankDiagnostic'] = {'qualification': 'OBSERVED_ONLY', 'ppr': 1.0, 'sageCos': 1.0}
    with pytest.raises(ValueError, match='TREE_SCORE_SUPPLIED'):
        project_qualified_lexical_rows_v1([candidate], 'search')
    del candidate['treeRankDiagnostic']
    candidate['treeDiagnostic'] = {
        'qualification': 'OBSERVED_ONLY',
        'nodes': [dict(tree_node_id='a', name='search', node_type='function', depth=1, byte_start=0, byte_end=6),
                  dict(tree_node_id='b', name='lookup', node_type='call', depth=2, byte_start=7, byte_end=13)],
        'edges': [['a', 'b']],
    }
    result = project_qualified_lexical_rows_v1([candidate], 'search')
    assert result['availability'][0][result['featureNames'].index('ppr_score')]
    assert not result['availability'][0][result['featureNames'].index('tree_graphsage_cos')]
    assert result['treeRankDiagnostics']['a']['pathWitness'] == ['a', 'b']


def test_projection_rejects_mixed_workspaces_and_invalid_scores():
    other = row('b', 1, 'b')
    other['workspaceRevision'] = 'other'
    with pytest.raises(ValueError, match='IDENTITY_INVALID'):
        project_qualified_lexical_rows_v1([row('a', 1, 'a'), other], 'a')
    for score in (None, True, float('inf'), -1, '1'):
        with pytest.raises(ValueError, match='BM25_INVALID'):
            project_qualified_lexical_rows_v1([row('a', score, 'a')], 'a')


def test_symbol_hit_requires_explicit_valid_evidence_value():
    candidate = symbol_fixture(row('a', 1, 'postgres'), 'postgres')
    result = project_qualified_lexical_rows_v1([candidate], 'postgres')
    index = result['featureNames'].index('explicit_symbol_hit')
    assert result['values'][0][index] == 1 and result['availability'][0][index]
    candidate['symbolObservation']['sourceRevision'] = 'stale'
    with pytest.raises(ValueError, match='SYMBOL_BINDING_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'postgres')
    candidate['symbolObservation']['sourceRevision'] = candidate['sourceRevision']
    with pytest.raises(ValueError, match='SYMBOL_BINDING_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'other')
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
    candidate = symbol_fixture(row('a', 1, 'postgres'), 'postgres')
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


def test_routing_reports_measured_lexical_ambiguity_without_granting_authority():
    projection = project_qualified_lexical_rows_v1([row('a', 1, 'postgres'), row('b', 1, 'postgres')], 'postgres')
    belief = observe_readonly_rank_routing_v1(projection)
    observations = belief['rankObservations']
    assert observations['topMargin'] == 0
    assert observations['scoreMassEntropyNorm'] == pytest.approx(1)
    assert observations['missingFeatureCounts']['tree_graphsage_cos'] == 2
    assert observations['calibratedRelevance'] is False
    assert belief['authorizationDecision'] == 'DELEGATED_TO_FSM'
    assert belief['canonicalAuthority'] is False


def test_routing_does_not_invent_entropy_for_zero_or_unavailable_scores():
    from atlas_compute.qualified_rank_feature_projection_v1 import summarize_readonly_rank_observations_v1
    values = [[0.0] * 13 for _ in range(2)]
    masks = [[False] * 13 for _ in range(2)]
    result = summarize_readonly_rank_observations_v1(values, masks)
    assert result['topMargin'] is None and result['scoreMassEntropyNorm'] is None
    masks[0][4] = masks[1][4] = True
    result = summarize_readonly_rank_observations_v1(values, masks)
    assert result['topMargin'] == 0 and result['scoreMassEntropyNorm'] is None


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
    assert result['availability'][0][index] is False
    assert result['diagnosticProxies'][0]['value'] == 0.2
    assert result['diagnosticProxies'][0]['qualification'] == 'DIAGNOSTIC_PROXY'
    candidate['frozenLineDepthObservation']['value'] = 0.9
    with pytest.raises(ValueError, match='DEPTH_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'postgres')
    candidate['frozenLineDepthObservation']['recipe'] = 'unknown'
    with pytest.raises(ValueError, match='DEPTH_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'postgres')
def test_eg2_diagnostic_is_bound_to_query_and_source_text():
    import hashlib
    import pytest
    digest = lambda s: hashlib.sha256(s.encode('utf-8')).hexdigest()
    candidate = row('a', 1, 'postgres café')
    candidate['sourceRef'] = 'src/a.ts'
    candidate['eg2Diagnostic'] = {
        'querySha256': digest('postgres'), 'contentSha256': digest(candidate['text']),
        **{k: candidate[k] for k in ('canonicalId', 'sourceRevision', 'workspaceRevision')},
        'inputSha256': digest(f"title: {candidate['sourceRef']} | text: {candidate['text'].strip()}"),
        'pin': {'modelId': 'fixture', 'artifactManifestSha256': 'a' * 64, 'tokenizerSha256': 'b' * 64},
        'qualification': 'DIAGNOSTIC_ONLY',
        'cosines': {f'eg2_{dim}_cos': 0.5 for dim in (768, 512, 256, 128)},
    }
    result = project_qualified_lexical_rows_v1([candidate], 'postgres')
    for dim in (768, 512, 256, 128):
        index = result['featureNames'].index(f'eg2_{dim}_cos')
        assert result['availability'][0][index] and result['values'][0][index] == 0.5
    with pytest.raises(ValueError, match='EG2_BINDING_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'different')
    for key in ('canonicalId', 'sourceRevision', 'workspaceRevision', 'inputSha256'):
        original = candidate['eg2Diagnostic'][key]
        candidate['eg2Diagnostic'][key] = 'substituted'
        with pytest.raises(ValueError, match='EG2_BINDING_INVALID'):
            project_qualified_lexical_rows_v1([candidate], 'postgres')
        candidate['eg2Diagnostic'][key] = original
    candidate['eg2Diagnostic']['pin']['tokenizerSha256'] = ''
    with pytest.raises(ValueError, match='EG2_BINDING_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'postgres')
    candidate['eg2Diagnostic']['pin']['tokenizerSha256'] = 'b' * 64
    candidate['eg2Diagnostic']['cosines']['eg2_512_cos'] = float('nan')
    with pytest.raises(ValueError, match='EG2_SCORE_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'postgres')


def test_ast_depth_requires_bound_enclosing_declaration():
    import pytest
    candidate = row('a', 1, 'postgres')
    candidate['sourceRef'] = 'a.ts'
    graph = dict(qualification='OBSERVED_ONLY', sourceRef='a.ts', sourceRevision=candidate['sourceRevision'],
                 workspaceRevision=candidate['workspaceRevision'], candidateSpan=dict(startByte=10, endByte=20),
                 nodes=[dict(tree_node_id='n', node_type='method', name='search', depth=3,
                             byte_start=5, byte_end=25)], edges=[])
    candidate['treeDiagnostic'] = graph
    result = project_qualified_lexical_rows_v1([candidate], 'postgres')
    index = result['featureNames'].index('ast_depth_norm')
    assert result['availability'][0][index] and result['values'][0][index] == 3 / 16
    graph['candidateSpan']['endByte'] = 30
    assert not project_qualified_lexical_rows_v1([candidate], 'postgres')['availability'][0][index]
    graph['sourceRevision'] = 'stale'
    with pytest.raises(ValueError, match='DEPTH_BINDING_INVALID'):
        project_qualified_lexical_rows_v1([candidate], 'postgres')


def test_eight_state_replay_is_deterministic_and_reaches_every_state():
    from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
        HMM_STATES_V1, update_cognitive_hmm_belief_posterior_v1,
    )
    base = {'separate_execution_policy': True, 'candidate_count': 5, 'revision_valid': True}
    observations = {
        'KNOWN_SYMBOL': {'exact_symbol_hit': True},
        'KNOWN_DOMAIN': {'top_domain_prob': 0.9},
        'AMBIGUOUS_DOMAIN': {'top_domain_prob': 0.2},
        'MISSING_IMPLEMENTATION': {'candidate_count': 0, 'top_domain_prob': 0.5},
        'INSUFFICIENT_EVIDENCE': {'candidate_count': 0},
        'STALE_SOURCE': {'revision_valid': False},
        'BLOCKED': {'grant_authorized': False},
        'RESOLVED': {'exact_symbol_hit': True, 'evidence_sufficient': True},
    }
    assert set(observations) == set(HMM_STATES_V1)

    def replay():
        prior, trace = None, []
        for extra in observations.values():
            belief = update_cognitive_hmm_belief_posterior_v1(prior, {**base, **extra})
            prior = [belief['posteriorByState'][s] for s in HMM_STATES_V1]
            assert abs(sum(prior) - 1.0) < 1e-6
            trace.append(belief)
        return trace

    assert replay() == replay()
    tops = {
        name: update_cognitive_hmm_belief_posterior_v1(None, {**base, **extra})['topState']
        for name, extra in observations.items()
    }
    # A zero candidate count favours INSUFFICIENT_EVIDENCE over MISSING_IMPLEMENTATION.
    assert tops == {**{s: s for s in observations}, 'MISSING_IMPLEMENTATION': 'INSUFFICIENT_EVIDENCE'}


def test_denied_grant_is_not_overridden_by_strong_evidence():
    from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
        update_cognitive_hmm_belief_posterior_v1,
    )
    belief = update_cognitive_hmm_belief_posterior_v1(None, {
        'separate_execution_policy': True, 'grant_authorized': False, 'revision_valid': True,
        'candidate_count': 5, 'exact_symbol_hit': True, 'evidence_sufficient': True,
        'top_domain_prob': 0.95,
    })
    assert belief['topState'] == 'BLOCKED'


@pytest.mark.parametrize('extra,expected', [
    ({}, 'MISSING_IMPLEMENTATION'),
    ({'candidate_count': 0}, 'MISSING_IMPLEMENTATION'),
    ({'exact_symbol_hit': True, 'evidence_sufficient': True}, 'MISSING_IMPLEMENTATION'),
    ({'revision_valid': False}, 'STALE_SOURCE'),
    ({'grant_authorized': False}, 'BLOCKED'),
])
def test_explicit_missing_implementation_signal(extra, expected):
    from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
        infer_cognitive_hmm_routing_v1, update_cognitive_hmm_belief_posterior_v1,
    )
    observation = {'implementation_files_found': False, 'candidate_count': 5,
                   'revision_valid': True, 'grant_authorized': True, **extra}
    belief = update_cognitive_hmm_belief_posterior_v1(
        None, {**observation, 'separate_execution_policy': True})
    assert belief['topState'] == expected
    assert infer_cognitive_hmm_routing_v1([observation])['finalState'] == expected
