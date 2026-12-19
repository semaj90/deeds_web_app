import itertools

import numpy as np
import pytest

from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    HMM_STATES_V1, _hmm_emission_probs_v1, forward_backward_cognitive_hmm_v1,
    fit_cognitive_hmm_baum_welch_v1, infer_cognitive_hmm_routing_v1,
)


def test_smoothing_matches_enumerated_paths():
    n = len(HMM_STATES_V1)
    start = np.full(n, 1 / n)
    trans = np.full((n, n), 0.2 / n) + np.eye(n) * 0.8
    obs = [{"exact_symbol_hit": True, "candidate_count": 2},
           {"candidate_count": 0}, {"revision_valid": False}]
    emissions = [_hmm_emission_probs_v1(o) for o in obs]
    expected = np.zeros((len(obs), n))
    total = 0.0
    for path in itertools.product(range(n), repeat=len(obs)):
        p = start[path[0]] * emissions[0][path[0]]
        for t in range(1, len(obs)):
            p *= trans[path[t - 1], path[t]] * emissions[t][path[t]]
        total += p
        for t, state in enumerate(path):
            expected[t, state] += p
    result = forward_backward_cognitive_hmm_v1(obs, start_probs=start, transition_matrix=trans)
    np.testing.assert_allclose(result["posterior"], expected / total, atol=1e-12)
    assert result["logLikelihood"] == pytest.approx(np.log(total))
    assert result["authorizationDecision"] == "DELEGATED_TO_FSM"


def test_smoothing_refuses_invalid_probabilities():
    n = len(HMM_STATES_V1)
    with pytest.raises(ValueError, match="INVALID_HMM_PROBABILITIES"):
        forward_backward_cognitive_hmm_v1([{}], start_probs=np.full(n, np.nan), transition_matrix=np.eye(n))


def test_fixture_em_likelihood_and_stochastic_transitions():
    n = len(HMM_STATES_V1)
    seq = [{"exact_symbol_hit": True, "candidate_count": 2}, {"candidate_count": 0},
           {"revision_valid": False}, {"revision_valid": False}]
    result = fit_cognitive_hmm_baum_welch_v1([seq, seq], start_probs=np.full(n, 1 / n),
              transition_matrix=np.full((n, n), 1 / n), max_iterations=8)
    assert np.all(np.diff(result["logLikelihoodHistory"]) >= -1e-9)
    np.testing.assert_allclose(np.sum(result["transitionMatrix"], axis=1), 1)
    assert result["offlineOnly"] and result["authorizationDecision"] == "DELEGATED_TO_FSM"


def test_viterbi_with_fitted_probabilities_matches_exhaustive_paths():
    n = len(HMM_STATES_V1)
    start = np.arange(1, n + 1, dtype=float)
    start /= start.sum()
    trans = np.full((n, n), 0.3 / n) + np.eye(n) * 0.7
    trans[0] = 0
    trans[0, 1] = 1
    obs = [{"exact_symbol_hit": True, "candidate_count": 2},
           {"revision_valid": False}, {"grant_authorized": False}]
    emissions = [_hmm_emission_probs_v1(o) for o in obs]

    def probability(path):
        p = start[path[0]] * emissions[0][path[0]]
        for t in range(1, len(path)):
            p *= trans[path[t - 1], path[t]] * emissions[t][path[t]]
        return p

    best = max(itertools.product(range(n), repeat=len(obs)), key=probability)
    result = infer_cognitive_hmm_routing_v1(obs, start_probs=start, transition_matrix=trans)
    assert result['statePath'] == [HMM_STATES_V1[i] for i in best]
    assert result['canonicalAuthority'] is False


def test_viterbi_rejects_partial_and_invalid_models():
    n = len(HMM_STATES_V1)
    with pytest.raises(ValueError, match='HMM_MODEL_PROBABILITIES_REQUIRED'):
        infer_cognitive_hmm_routing_v1([{}], start_probs=np.full(n, 1 / n))
    with pytest.raises(ValueError, match='INVALID_HMM_PROBABILITIES'):
        infer_cognitive_hmm_routing_v1([{}], start_probs=np.full(n, 1 / n), transition_matrix=np.zeros((n, n)))
