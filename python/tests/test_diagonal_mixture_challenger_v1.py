import numpy as np
import pytest

from atlas_compute.diagonal_mixture_challenger_v1 import (
    fit_diagonal_mixture_v1, evaluate_diagonal_mixture_v1,
)


def test_diagonal_mixture_heldout_and_reproducible():
    rng = np.random.default_rng(42)
    x = np.concatenate([rng.normal(-2, .2, (40, 3)), rng.normal(2, .2, (40, 3))])
    a = evaluate_diagonal_mixture_v1(fit_diagonal_mixture_v1(x[:70], clusters=2), x[70:])
    b = evaluate_diagonal_mixture_v1(fit_diagonal_mixture_v1(x[:70], clusters=2), x[70:])
    assert a == b
    assert a["converged"] and a["maxResponsibilityError"] < 1e-10
    with pytest.raises(ValueError, match="GMM_INPUT_INVALID"):
        fit_diagonal_mixture_v1([[np.nan]], clusters=2)
