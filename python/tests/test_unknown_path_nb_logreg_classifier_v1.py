from __future__ import annotations

from pathlib import Path

import pytest

from python.atlas_graph_runtime.unknown_path_nb_logreg_classifier_v1 import (
    UNKNOWN_PATH_LABEL,
    classify_ndjson_cohort_and_three_outliers_v1,
    classify_or_abstain_v1,
    classify_paths_with_nb_and_logreg_v1,
)


def test_nb_and_logreg_classify_known_and_abstain_on_unknown_path() -> None:
    res = classify_paths_with_nb_and_logreg_v1(
        [
            "sveltekit-frontend/src/routes/(app)/admin/scene-studio/+page.svelte",
            "totally/unseen/mystery_blob_xyz.bin",
            "sveltekit-frontend/tmp/centroids-test.json",
        ],
        abstention_threshold=0.55,
    )
    assert res["canonicalAuthority"] is False
    r0, r1, r2 = res["rows"]
    assert r0["naiveBayes"]["label"] == "svelte_ui"
    assert r0["logisticRegression"]["label"] == "svelte_ui"
    assert r1["naiveBayes"]["label"] == UNKNOWN_PATH_LABEL
    assert r1["logisticRegression"]["label"] == UNKNOWN_PATH_LABEL
    assert r1["naiveBayes"]["abstentionReason"] == "OOV_UNSEEN_PATH"
    # Unseen tmp/*.json path either abstains as UNKNOWN_PATH or stays non-canonical
    assert r2["canonicalAuthority"] is False


def test_classify_1000_cohort_and_three_truncated_outliers() -> None:
    cohort_path = Path(".tmp/review/eg2-reembed-manifest-20261128T090207640Z/tournament-cohort-1000.ndjson")
    if not cohort_path.exists():
        return
    report = classify_ndjson_cohort_and_three_outliers_v1(
        cohort_path,
        [
            "sveltekit-frontend/tmp/centroids-test.json",
            "sveltekit-frontend/docs/reports/graph-probes/codebase-map.2026-09-01T23-32-11-733Z-49216.md",
            "sveltekit-frontend/docs/reports/graph-probes/codebase-map.2026-08-30T18-44-54-123Z-1192.md",
        ],
        abstention_threshold=0.50,
    )
    assert report["cohortCount"] == 1000
    assert len(report["threeOutliers"]) == 3
    assert report["canonicalAuthority"] is False


def test_classify_or_abstain_070_threshold_and_null_accepted_label() -> None:
    classes = ["retrieval", "graph", "gpu"]

    ok = classify_or_abstain_v1([0.78, 0.15, 0.07], classes, source_qualified=True, in_distribution=True)
    assert ok["label"] == "retrieval"
    assert ok["reason"] == "PROPOSAL_ONLY"
    assert ok["acceptedLabel"] is None
    assert ok["canonicalAuthority"] is False

    low_conf = classify_or_abstain_v1([0.65, 0.25, 0.10], classes, source_qualified=True, in_distribution=True)
    assert low_conf["label"] == "UNKNOWN"
    assert low_conf["reason"] == "LOW_CONFIDENCE"
    assert low_conf["acceptedLabel"] is None

    ambiguous = classify_or_abstain_v1([0.48, 0.44, 0.08], classes, source_qualified=True, in_distribution=True, min_confidence=0.40)
    assert ambiguous["label"] == "UNKNOWN"
    assert ambiguous["reason"] == "AMBIGUOUS_DOMAIN"

    unqual = classify_or_abstain_v1([0.90, 0.05, 0.05], classes, source_qualified=False, in_distribution=True)
    assert unqual["reason"] == "SOURCE_UNQUALIFIED"

    ood = classify_or_abstain_v1([0.90, 0.05, 0.05], classes, source_qualified=True, in_distribution=False)
    assert ood["reason"] == "OUT_OF_DISTRIBUTION"

    with pytest.raises(ValueError, match="CLASSIFIER_NONFINITE_OR_OUT_OF_RANGE_PROBABILITY"):
        classify_or_abstain_v1([float("nan"), 0.5, 0.5], classes, source_qualified=True, in_distribution=True)
    with pytest.raises(ValueError, match="CLASSIFIER_INVALID_PROBABILITY_DISTRIBUTION"):
        classify_or_abstain_v1([0.5, 0.1, 0.1], classes, source_qualified=True, in_distribution=True)
    with pytest.raises(ValueError, match="CLASSIFIER_CLASS_PROBABILITY_DIMENSION_MISMATCH"):
        classify_or_abstain_v1([0.8, 0.2], classes, source_qualified=True, in_distribution=True)
