import pytest
import torch
from atlas_compute.source_grouped_kernel_pairs_v1 import paired_rbf_reference_v1
from atlas_compute.rff_transform import rbf_kernel_exact


def test_paired_reference_matches_diagonal():
    x = torch.tensor([[1., 0.], [0., 1.]])
    y = torch.tensor([[0., 1.], [1., 0.]])
    expected = rbf_kernel_exact(x, y, sigma=1.2, normalize_input=False).diagonal()
    assert torch.allclose(paired_rbf_reference_v1(x, y, 1.2), expected)


def test_paired_reference_rejects_invalid_inputs():
    x = torch.ones(2, 3)
    for a, b, sigma in [(x, x[:1], 1), (x, x, 0), (x, x, float("nan")),
                        (x * float("inf"), x, 1)]:
        with pytest.raises(ValueError, match="INVALID_PAIRED_RBF_INPUT"):
            paired_rbf_reference_v1(a, b, sigma)
