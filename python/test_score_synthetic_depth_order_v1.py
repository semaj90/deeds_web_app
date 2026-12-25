import numpy as np

from score_synthetic_depth_order_v1 import ordering

# Distance grows to the right only, so picture height says nothing about it.
KNOWN = np.tile(np.linspace(1000, 5000, 40).astype(np.uint16), (30, 1))


def test_right_reversed_and_flat_answers():
    for same_row in (False, True):
        pairs, right, _ = ordering(KNOWN, 1 / KNOWN, 1, same_row)
        assert pairs > 0 and right == pairs
        assert ordering(KNOWN, KNOWN.astype(float), 1, same_row)[1] == 0
        assert ordering(KNOWN, np.ones(KNOWN.shape), 1, same_row)[1] == 0


def test_empty_pixels_and_near_ties_are_not_scored():
    known = KNOWN.copy()
    known[:, 20:] = 0
    known[:, :20] = 1000
    assert ordering(known, 1 / KNOWN, 1, False)[0] == 0
    assert ordering(known, 1 / KNOWN, 1, True)[0] == 0


def test_same_seed_gives_same_counts():
    assert ordering(KNOWN, 1 / KNOWN, 7, False) == ordering(KNOWN, 1 / KNOWN, 7, False)
