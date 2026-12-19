import numpy as np
import pytest

from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    HMM_STATES_V1, _hmm_emission_probs_v1, update_cognitive_hmm_belief_posterior_v1,
    evaluate_cognitive_hmm_calibration_v1,
)


def test_belief_rejects_nonfinite_prior_and_invalid_transition_rows():
    n = len(HMM_STATES_V1)
    for prior in ([float("nan")] * n, [float("inf")] * n):
        with pytest.raises(ValueError, match="INVALID_HMM_PRIOR_PROBS"):
            update_cognitive_hmm_belief_posterior_v1(prior, {})
    for matrix in (np.zeros((n, n)), np.full((n, n), np.nan), np.full((n, n), np.inf)):
        with pytest.raises(ValueError, match="INVALID_HMM_TRANSITION_MATRIX"):
            update_cognitive_hmm_belief_posterior_v1(None, {}, transition_matrix=matrix)


def test_valid_belief_remains_advisory():
    result = update_cognitive_hmm_belief_posterior_v1(
        None, {"grant_authorized": False, "revision_valid": False}
    )
    assert result["posteriorSum"] == 1
    assert result["authorizationDecision"] == "DELEGATED_TO_FSM"
    assert result["canonicalAuthority"] is False


def test_cognitive_symbol_evidence_is_independent_of_execution_grant():
    obs = {"separate_execution_policy": True, "exact_symbol_hit": True,
           "candidate_count": 1, "revision_valid": None, "grant_authorized": False}
    p = _hmm_emission_probs_v1(obs)
    assert p[HMM_STATES_V1.index('KNOWN_SYMBOL')] > p[HMM_STATES_V1.index('STALE_SOURCE')]
    assert p[HMM_STATES_V1.index('BLOCKED')] > p[HMM_STATES_V1.index('STALE_SOURCE')]
    unknown = _hmm_emission_probs_v1({**obs, 'grant_authorized': None})
    assert unknown[HMM_STATES_V1.index('BLOCKED')] < p[HMM_STATES_V1.index('BLOCKED')]
    stale = _hmm_emission_probs_v1({**obs, 'revision_valid': False})
    assert stale[HMM_STATES_V1.index('STALE_SOURCE')] > p[HMM_STATES_V1.index('STALE_SOURCE')]


def test_offline_calibration_uses_sequence_posteriors_and_reviewed_labels():
    n = len(HMM_STATES_V1)
    start, trans = np.full(n, 1 / n), np.eye(n)
    steps = [{"state": "BLOCKED", "observation": {"grant_authorized": False}},
             {"state": "STALE_SOURCE", "observation": {"revision_valid": False}}]
    report = evaluate_cognitive_hmm_calibration_v1([steps], start_probs=start, transition_matrix=trans)
    first = update_cognitive_hmm_belief_posterior_v1(start, steps[0]['observation'], transition_matrix=trans)
    second = update_cognitive_hmm_belief_posterior_v1(
        [first['posteriorByState'][s] for s in HMM_STATES_V1], steps[1]['observation'], transition_matrix=trans)
    expected = []
    for result, step in zip([first, second], steps):
        expected.append(sum((result['posteriorByState'][s] - (s == step['state'])) ** 2 for s in HMM_STATES_V1))
    assert report['multiclassBrier'] == pytest.approx(np.mean(expected))
    assert report['observationCount'] == 2 and report['canonicalAuthority'] is False
    assert 0 <= report['topLabelEce'] <= 1
    with pytest.raises(ValueError, match='LABEL_INVALID'):
        evaluate_cognitive_hmm_calibration_v1([[{'state': 'unknown', 'observation': {}}]],
                                              start_probs=start, transition_matrix=trans)
