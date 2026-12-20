"""Bounded paired RBF reference for source-grouped kernel evaluation."""
import torch


def paired_rbf_reference_v1(x, y, sigma):
    if (x.ndim != 2 or x.shape != y.shape or x.shape[0] == 0
            or not torch.isfinite(x).all() or not torch.isfinite(y).all()
            or not 0 < sigma < float("inf")):
        raise ValueError("INVALID_PAIRED_RBF_INPUT")
    return torch.exp(-((x - y) ** 2).sum(dim=1) / (2 * sigma ** 2))
