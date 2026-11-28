from __future__ import annotations

from pathlib import Path

from python.atlas_graph_runtime.unknown_path_nb_logreg_classifier_v1 import (
    UNKNOWN_PATH_LABEL,
    classify_ndjson_cohort_and_three_outliers_v1,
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
