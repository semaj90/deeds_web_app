import numpy as np
import pytest

from score_synthetic_masks_v1 import floor_mm, mask_iou, overlap, true_mask


def test_floor_distance_looking_straight_down_and_level():
    down = {"transform_matrix": [[1, 0, 0, 0], [0, 0, 1, 2], [0, -1, 0, 0], [0, 0, 0, 1]]}
    level = {"transform_matrix": [[1, 0, 0, 0], [0, 1, 0, 2], [0, 0, 1, 0], [0, 0, 0, 1]]}
    camera = {"w": 4, "h": 4, "fl_x": 4, "fl_y": 4, "cx": 2, "cy": 2}
    assert np.allclose(floor_mm(camera, down), 2000)
    assert np.isinf(floor_mm(camera, level)[:2]).all() and np.isfinite(floor_mm(camera, level)[2:]).all()


def test_true_mask_is_what_stands_in_front_of_the_floor_inside_the_box():
    depth = np.array([[0.0, 900, 995, 900]])
    assert true_mask(depth, np.full((1, 4), 1000.0), [0, 0, 3, 1]).tolist() == [[False, True, False, False]]


def test_iou_and_overlap():
    a, b = np.array([1, 1, 0], bool), np.array([0, 1, 1], bool)
    assert mask_iou(a, b) == pytest.approx(1 / 3)
    assert mask_iou(a & False, a & False) is None
    assert overlap([0, 0, 2, 2], [1, 1, 3, 3]) and not overlap([0, 0, 2, 2], [2, 0, 3, 3])
