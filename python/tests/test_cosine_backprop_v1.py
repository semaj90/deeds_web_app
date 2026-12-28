from pathlib import Path

import numpy as np
import pytest

from atlas_graph_runtime.cosine_backprop_v1 import (
    cosine_similarity_backward_v1,
    cosine_similarity_matrix_v1,
    infonce_upstream_grad_v1,
    linear_adapter_step_v1,
    run_cosine_adapter_iterations_v1,
)


def _finite_diff_loss(W, X, C, pos, temperature=0.25, eps=1e-6):
    dW_num = np.zeros_like(W)
    for r in range(W.shape[0]):
        for col in range(W.shape[1]):
            Wp = W.copy(); Wp[r, col] += eps
            Wm = W.copy(); Wm[r, col] -= eps
            Sp, mp, *_ = cosine_similarity_matrix_v1(X @ Wp.T, C @ Wp.T)
            Sm, mm, *_ = cosine_similarity_matrix_v1(X @ Wm.T, C @ Wm.T)
            Lp, _ = infonce_upstream_grad_v1(Sp, pos, mp, temperature=temperature)
            Lm, _ = infonce_upstream_grad_v1(Sm, pos, mm, temperature=temperature)
            dW_num[r, col] = (Lp - Lm) / (2.0 * eps)
    return dW_num


def test_backward_matches_central_finite_differences():
    rng = np.random.default_rng(7)
    X = rng.normal(size=(4, 5))
    C = rng.normal(size=(6, 5))
    W = rng.normal(scale=0.5, size=(4, 5))
    pos = np.array([1, 3, 0, 5], dtype=np.int64)

    step = linear_adapter_step_v1(W, X, C, pos, temperature=0.25, lr=1e-2)
    dW_num = _finite_diff_loss(W, X, C, pos, temperature=0.25)
    assert np.max(np.abs(step["dW"] - dW_num)) < 1e-6
    assert step["authority"] == "PROPOSAL_ONLY"
    assert step["writesPerformed"] is False


def test_backward_matches_pytorch_autograd():
    torch = pytest.importorskip("torch")
    rng = np.random.default_rng(19)
    X_np = rng.normal(size=(5, 8))
    C_np = rng.normal(size=(7, 8))
    pos_np = np.array([2, 0, 6, 3, 1], dtype=np.int64)

    Q_t = torch.tensor(X_np, dtype=torch.float64, requires_grad=True)
    K_t = torch.tensor(C_np, dtype=torch.float64, requires_grad=True)
    Q_hat_t = Q_t / Q_t.norm(dim=1, keepdim=True)
    K_hat_t = K_t / K_t.norm(dim=1, keepdim=True)
    S_t = Q_hat_t @ K_hat_t.T
    loss_t = torch.nn.functional.cross_entropy(S_t / 0.1, torch.tensor(pos_np, dtype=torch.long))
    loss_t.backward()

    S, mask, Q_hat, K_hat, q_norms, k_norms = cosine_similarity_matrix_v1(X_np, C_np)
    loss, G = infonce_upstream_grad_v1(S, pos_np, mask, temperature=0.1)
    dQ, dK = cosine_similarity_backward_v1(G, S, Q_hat, K_hat, q_norms, k_norms, mask)

    assert abs(loss - float(loss_t.item())) < 1e-10
    assert np.max(np.abs(dQ - Q_t.grad.numpy())) < 1e-9
    assert np.max(np.abs(dK - K_t.grad.numpy())) < 1e-9


def test_fail_closed_masks_zero_norm_and_non_finite_rows():
    Q = np.array([[1.0, 0.0], [0.0, 0.0], [np.nan, 1.0]])
    K = np.array([[1.0, 0.0], [0.0, 2.0]])
    S, mask, Q_hat, K_hat, q_norms, k_norms = cosine_similarity_matrix_v1(Q, K)
    assert mask[0].tolist() == [True, True]
    assert mask[1].tolist() == [False, False]
    assert mask[2].tolist() == [False, False]
    assert np.all(np.isfinite(S))

    loss, G = infonce_upstream_grad_v1(S, np.array([0, 0, 1]), mask, temperature=0.1)
    dQ, dK = cosine_similarity_backward_v1(G, S, Q_hat, K_hat, q_norms, k_norms, mask)
    assert np.isfinite(loss)
    assert np.all(np.isfinite(dQ)) and np.all(dQ[1:] == 0.0)
    assert np.all(np.isfinite(dK))


def test_end_to_end_eg2_constitution_slice_reduces_loss():
    pq_path = Path(".tmp/legal-ci/constitutions/constitutions_6_full_eg2_cpu_q8_768.zstd.parquet")
    if not pq_path.exists():
        pytest.skip("EG2 constitution Parquet not present")
    import pyarrow.parquet as pq

    tbl = pq.read_table(pq_path)
    mat = np.asarray(tbl["embedding_768"].to_pylist()[:16], dtype=np.float64)
    # Create noisy query views paired with their own aligned chunk vectors.
    rng = np.random.default_rng(42)
    X = mat[:8] + 0.15 * rng.normal(size=(8, 768))
    C = mat[:16]
    pos = np.arange(8, dtype=np.int64)
    W = np.eye(768, dtype=np.float64)

    losses = []
    for _ in range(5):
        out = linear_adapter_step_v1(
            W, X, C, pos,
            temperature=0.1,
            lr=0.05,
            artifact_manifest_sha256="ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996",
        )
        losses.append(out["loss"])
        W = out["W_next"]

    assert losses[-1] < losses[0], f"loss did not decrease: {losses}"


def test_iterations_loop_enforces_manifest_parity_and_tracks_val_metrics():
    rng = np.random.default_rng(123)
    C_tr = rng.normal(size=(12, 8))
    X_tr = C_tr[:6] + 0.2 * rng.normal(size=(6, 8))
    pos_tr = np.arange(6, dtype=np.int64)
    C_va = rng.normal(size=(10, 8))
    X_va = C_va[:5] + 0.2 * rng.normal(size=(5, 8))
    pos_va = np.arange(5, dtype=np.int64)
    W0 = np.eye(8, dtype=np.float64)

    with pytest.raises(ValueError, match="COSINE_BACKPROP_MANIFEST_MISMATCH"):
        run_cosine_adapter_iterations_v1(
            W0, X_tr, C_tr, pos_tr,
            X_val=X_va, C_val=C_va, pos_val=pos_va,
            train_manifest_sha256="sha256:aaa",
            val_manifest_sha256="sha256:bbb",
        )

    run = run_cosine_adapter_iterations_v1(
        W0, X_tr, C_tr, pos_tr,
        steps=10,
        temperature=0.1,
        lr=0.05,
        X_val=X_va, C_val=C_va, pos_val=pos_va,
        train_manifest_sha256="sha256:same",
        val_manifest_sha256="sha256:same",
    )
    assert run["stepsExecuted"] == 10
    assert run["finalLoss"] < run["initialLoss"]
    assert run["authority"] == "PROPOSAL_ONLY"
    assert run["writesPerformed"] is False
    assert run["trainingEligible"] is False
    assert 0.0 <= run["history"][-1]["valRecallAt1"] <= 1.0
    assert 0.0 <= run["history"][-1]["valRecallAt5"] <= 1.0
