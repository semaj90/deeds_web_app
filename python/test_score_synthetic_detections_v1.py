import pytest

from score_synthetic_detections_v1 import iou, match, summarize


def test_iou_known_values():
    assert iou([0, 0, 10, 10], [0, 0, 10, 10]) == 1
    assert iou([0, 0, 10, 10], [5, 0, 15, 10]) == pytest.approx(1 / 3)
    assert iou([0, 0, 10, 10], [10, 0, 20, 10]) == 0


def test_each_box_is_matched_once_with_the_best_overlap():
    assert match([[0, 0, 10, 10]], [[0, 0, 10, 8], [0, 0, 10, 10]]) == [(0, 1, 1.0)]


def test_summary_counts_misses_and_extras():
    result = summarize([([[0, 0, 10, 10]], [[3, 0, 13, 10], [50, 50, 60, 60]]), ([[0, 0, 10, 10]], [])])
    assert (result["known"], result["detected"], result["matched"], result["precision"], result["recall"]) == (2, 2, 1, 0.5, 0.5)
    assert result["centreOffsetPx"] == {"mean": 3.0, "max": 3.0}


def test_no_detections_gives_null_not_zero():
    result = summarize([([[0, 0, 1, 1]], [])])
    assert result["precision"] is None and result["meanIou"] is None and result["recall"] == 0
