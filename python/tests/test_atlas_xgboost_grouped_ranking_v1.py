import importlib.util
import math
import sys
from pathlib import Path

import numpy as np
import pytest

MODULE_PATH = Path(__file__).resolve().parents[1] / 'atlas_xgboost_grouped_ranking_v1.py'
spec = importlib.util.spec_from_file_location('atlas_xgboost_grouped_ranking_v1', MODULE_PATH)
module = importlib.util.module_from_spec(spec)
assert spec and spec.loader
# Python 3.13's dataclasses resolves ClassVar/KW_ONLY via sys.modules[cls.__module__];
# the module must be registered before exec_module() or frozen dataclasses in the
# target module raise AttributeError: 'NoneType' object has no attribute '__dict__'.
sys.modules[spec.name] = module
spec.loader.exec_module(module)
prepare_grouped_ranking_dataset_v1 = module.prepare_grouped_ranking_dataset_v1


def test_grouped_dataset_sorts_by_qid_and_candidate_and_is_deterministic():
    rows = [
        {"qid": "q2", "packet_key": "p2", "label": 0, "f1": 2.0},
        {"qid": "q1", "packet_key": "p2", "label": 1, "f1": 1.0},
        {"qid": "q2", "packet_key": "p1", "label": 1, "f1": 3.0},
        {"qid": "q1", "packet_key": "p1", "label": 0, "f1": 4.0},
    ]

    left = prepare_grouped_ranking_dataset_v1(rows, ["f1"])
    right = prepare_grouped_ranking_dataset_v1(reversed(rows), ["f1"])

    assert left.qid_labels == ("q1", "q2")
    assert left.candidate_keys == ("p1", "p2", "p1", "p2")
    assert left.qid.tolist() == [0, 0, 1, 1]
    assert left.dataset_checksum == right.dataset_checksum
    np.testing.assert_array_equal(left.X, right.X)
    np.testing.assert_array_equal(left.y, right.y)


def test_grouped_dataset_preserves_missing_feature_as_nan_not_zero():
    rows = [
        {"qid": "q1", "packet_key": "p1", "label": 1, "domain": None},
        {"qid": "q1", "packet_key": "p2", "label": 0, "domain": 0.0},
    ]
    dataset = prepare_grouped_ranking_dataset_v1(rows, ["domain"])
    assert math.isnan(float(dataset.X[0, 0]))
    assert float(dataset.X[1, 0]) == 0.0


def test_grouped_dataset_rejects_duplicate_candidate_within_qid():
    with pytest.raises(ValueError, match="XGB_DUPLICATE_QID_CANDIDATE"):
        prepare_grouped_ranking_dataset_v1([
            {"qid": "q1", "packet_key": "p1", "label": 1, "f": 1},
            {"qid": "q1", "packet_key": "p1", "label": 0, "f": 2},
        ], ["f"])


def test_grouped_dataset_requires_two_candidates_per_query():
    with pytest.raises(ValueError, match="XGB_QID_REQUIRES_AT_LEAST_TWO_CANDIDATES"):
        prepare_grouped_ranking_dataset_v1([
            {"qid": "q1", "packet_key": "p1", "label": 1, "f": 1},
            {"qid": "q2", "packet_key": "p2", "label": 0, "f": 2},
        ], ["f"])


@pytest.mark.parametrize("missing_label", [None, "", "   "])
def test_grouped_dataset_rejects_missing_labels_without_inventing_negatives(missing_label):
    rows = [
        {"qid": "q1", "packet_key": "p1", "label": missing_label, "f": 1.0},
        {"qid": "q1", "packet_key": "p2", "label": 0.0, "f": 2.0},
    ]
    with pytest.raises(ValueError, match="XGB_LABEL_MISSING"):
        prepare_grouped_ranking_dataset_v1(rows, ["f"])


def test_grouped_dataset_rejects_absent_label_field():
    rows = [
        {"qid": "q1", "packet_key": "p1", "f": 1.0},
        {"qid": "q1", "packet_key": "p2", "label": 0.0, "f": 2.0},
    ]
    with pytest.raises(ValueError, match="XGB_LABEL_MISSING"):
        prepare_grouped_ranking_dataset_v1(rows, ["f"])


def test_logistic_baseline_rejects_qid_leakage():
    ds = prepare_grouped_ranking_dataset_v1([
        {"qid": "q1", "packet_key": "p1", "label": 1, "f1": 1.0},
        {"qid": "q1", "packet_key": "p2", "label": 0, "f1": 2.0},
        {"qid": "q2", "packet_key": "p1", "label": 1, "f1": 3.0},
        {"qid": "q2", "packet_key": "p2", "label": 0, "f1": 4.0},
    ], ["f1"])
    with pytest.raises(ValueError, match="LOGREG_QID_LEAKAGE"):
        module.prepare_logistic_baseline_matrix_v1(ds, train_qids=["q1"], eval_qids=["q1", "q2"])


def test_logistic_baseline_uses_train_only_stats_and_presence_mask():
    ds = prepare_grouped_ranking_dataset_v1([
        {"qid": "q1", "packet_key": "p1", "label": 1, "graph": None, "all_nan": None},
        {"qid": "q1", "packet_key": "p2", "label": 0, "graph": 0.0, "all_nan": None},
        {"qid": "q1", "packet_key": "p3", "label": 1, "graph": 2.0, "all_nan": None},
        # Huge eval value MUST NOT contaminate train_medians or train_stds
        {"qid": "q2", "packet_key": "p1", "label": 1, "graph": 1000.0, "all_nan": 5.0},
        {"qid": "q2", "packet_key": "p2", "label": 0, "graph": None, "all_nan": None},
    ], ["graph", "all_nan"])
    m = module.prepare_logistic_baseline_matrix_v1(ds, train_qids=["q1"], eval_qids=["q2"])

    assert m.feature_names == ("graph", "all_nan", "graph__present", "all_nan__present")
    assert float(m.train_medians[0]) == 1.0   # median([0.0, 2.0]) — unaffected by 1000.0!
    assert float(m.train_medians[1]) == 0.0   # all-NaN train col defaults cleanly
    assert float(m.train_stds[1]) == 1.0
    # Row 0 (q1/p1): graph=None -> mask=0; Row 1 (q1/p2): graph=0.0 -> mask=1
    assert float(m.X_train[0, 2]) == 0.0
    assert float(m.X_train[1, 2]) == 1.0
    # Row 1 (q2/p2): eval graph=None -> imputed to train median (1.0) -> scaled 0.0, mask=0
    assert float(m.X_eval[1, 0]) == 0.0
    assert float(m.X_eval[1, 2]) == 0.0
    assert np.all(np.isfinite(m.X_train)) and np.all(np.isfinite(m.X_eval))
