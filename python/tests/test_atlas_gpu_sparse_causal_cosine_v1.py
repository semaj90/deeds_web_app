import asyncio
import hashlib
import sys
from pathlib import Path

from httpx import ASGITransport, AsyncClient
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".." / "services" / "atlas-gpu-8098"))

import app as gpu_executor_app  # noqa: E402
from sparse_causal_cosine_v1 import (  # noqa: E402
    SparseCausalCosineRankRequest,
    run_sparse_causal_cosine_rank_v1,
)


def _post(path: str, payload: dict):
    async def send():
        async with AsyncClient(
            transport=ASGITransport(app=gpu_executor_app.app),
            base_url="http://testserver",
        ) as client:
            return await client.post(path, json=payload)

    return asyncio.run(send())


def _bound(features, ordinals):
    matrix = np.asarray(features, dtype=np.float32)
    return {
        "shape": list(matrix.shape),
        "dtype": "float32",
        "workspaceRevision": "sha256:" + "a" * 64,
        "representationRevision": "eg2-test-revision-20261202",
        "expectedMatrixDigest": hashlib.sha256(matrix.tobytes()).hexdigest(),
        "candidateOrdinals": ordinals,
        "candidateOrdinalMapChecksum": "b" * 64,
        "candidateOrdinalSequenceDigest": hashlib.sha256(np.asarray(ordinals, dtype="<u4").tobytes()).hexdigest(),
        "queryNormalization": "L2_NORMALIZE_V1",
    }


def test_sparse_causal_cosine_rejects_non_binary_mask():
    res = _post(
        "/v1/sparse-causal-cosine/rank",
        {
            "features": [[1.0, 0.0], [0.0, 1.0]],
            "query": [1.0, 0.0],
            "binaryMask": [[1, 2], [0, 1]],
            "mode": "causal_sequence",
            **_bound([[1.0, 0.0], [0.0, 1.0]], [0, 1]),
        },
    )
    assert res.status_code == 400
    assert "BINARY_MASK_MUST_BE_EXACT_0_OR_1" in res.json()["detail"]


def test_causal_mask_blocks_future_leakage_and_ranks_cosine():
    # Row 0 only sees row 0 (future row 1 is masked out even though binaryMask[0][1] == 1).
    # Row 1 sees both row 0 and row 1.
    payload = {
        "features": [[1.0, 0.0], [0.0, 1.0]],
        "query": [1.0, 0.0],
        "binaryMask": [[1, 1], [1, 1]],
        "mode": "causal_sequence",
        **_bound([[1.0, 0.0], [0.0, 1.0]], [10, 20]),
        "causalMask": True,
        "temperature": 0.5,
        "limit": 2,
        "preferGpu": False,
    }
    res = _post("/v1/sparse-causal-cosine/rank", payload)
    assert res.status_code == 200
    body = res.json()
    assert body["schema"] == "atlas.sparse-causal-cosine-rank.v1"
    assert body["status"] == "NUMERICAL_RANK_PROPOSAL_ONLY"
    assert body["executionBackend"] == "NUMPY_CPU_ORACLE"
    assert body["canonicalAuthority"] is False
    assert body["logicalLaneVote"] == "NONE"
    assert body["writes"] == {"postgres": False, "qdrant": False, "valkey": False}
    # Row 0 (ordinal 10) stays pure [1.0, 0.0] -> cosine 1.0 with query [1.0, 0.0]
    assert body["rows"][0]["candidateOrdinal"] == 10
    assert abs(body["rows"][0]["cosineScore"] - 1.0) < 1e-6
    assert body["rows"][1]["candidateOrdinal"] == 20
    assert body["rows"][1]["cosineScore"] < body["rows"][0]["cosineScore"]


def test_feedforward_mlp_and_deterministic_tie_break():
    # Identical rows -> identical cosine scores -> tie-break ascending by candidateOrdinal (5 before 12)
    req = SparseCausalCosineRankRequest(
        features=[[1.0, 0.0], [1.0, 0.0]],
        query=[1.0, 0.0],
        binaryMask=[[1, 0], [0, 1]],
        mode="causal_sequence",
        **_bound([[1.0, 0.0], [1.0, 0.0]], [12, 5]),
        feedforward={
            "w1": [[1.0, 0.0], [0.0, 1.0]],
            "b1": [0.0, 0.0],
            "w2": [[0.5, 0.0], [0.0, 0.5]],
            "b2": [0.0, 0.0],
            "activation": "gelu",
            "residual": True,
        },
        preferGpu=False,
    )
    out = run_sparse_causal_cosine_rank_v1(req)
    assert out["feedforwardApplied"] is True
    assert [r["candidateOrdinal"] for r in out["rows"]] == [5, 12]
    assert np.isclose(out["rows"][0]["cosineScore"], out["rows"][1]["cosineScore"])


def test_eligibility_cosine_excludes_masked_row_without_attention():
    features = [[1.0, 0.0], [0.0, 1.0], [1.0, 0.0]]
    payload = {"features": features, "query": [1.0, 0.0], "validityMask": [1, 0, 1], "limit": 3,
               **_bound(features, [9, 5, 2])}
    res = _post("/v1/sparse-causal-cosine/rank", payload)
    assert res.status_code == 200
    body = res.json()
    assert body["denseAttentionBytes"] == 0
    assert body["weightsChecksum"] is None
    assert [row["candidateOrdinal"] for row in body["rows"]] == [2, 9]
    assert len(body["receiptSha256"]) == 64


def test_missing_lineage_and_gpu_request_fail_closed():
    features = [[1.0, 0.0]]
    res = _post("/v1/sparse-causal-cosine/rank", {"features": features, "query": [1.0, 0.0], "validityMask": [1]})
    assert res.status_code == 422
    gpu = _post("/v1/sparse-causal-cosine/rank", {"features": features, "query": [1.0, 0.0], "validityMask": [1], "preferGpu": True, **_bound(features, [7])})
    assert gpu.status_code == 428
    assert gpu.json()["detail"] == "PROCESS_BOUND_GPU_LEASE_REQUIRED"


def test_matrix_and_ordinal_mismatch_rejected():
    features = [[1.0, 0.0]]
    payload = {"features": features, "query": [1.0, 0.0], "validityMask": [1], **_bound(features, [7])}
    payload["expectedMatrixDigest"] = "0" * 64
    assert "MATRIX_DIGEST_MISMATCH" in _post("/v1/sparse-causal-cosine/rank", payload).json()["detail"]
    payload["expectedMatrixDigest"] = _bound(features, [7])["expectedMatrixDigest"]
    payload["candidateOrdinalSequenceDigest"] = "0" * 64
    assert "CANDIDATE_ORDINAL_SEQUENCE_MISMATCH" in _post("/v1/sparse-causal-cosine/rank", payload).json()["detail"]


def test_all_masked_returns_no_candidates_and_zero_query_rejected():
    features = [[1.0, 0.0]]
    payload = {"features": features, "query": [1.0, 0.0], "validityMask": [0], **_bound(features, [7])}
    result = _post("/v1/sparse-causal-cosine/rank", payload)
    assert result.status_code == 200
    assert result.json()["rows"] == []
    assert result.json()["canonicalAuthority"] is False
    payload["query"] = [0.0, 0.0]
    invalid = _post("/v1/sparse-causal-cosine/rank", payload)
    assert invalid.status_code == 400
    assert "INVALID_QUERY_VECTOR" in invalid.json()["detail"]


def test_runtime_attestation_freezes_imported_source_hashes_without_gpu_probe():
    receipt = gpu_executor_app.source_attestation()
    assert receipt["schema"] == "atlas.gpu-8098-startup-sources.v1"
    assert receipt["gpuExecutionProof"] is False
    assert receipt["writesPerformed"] is False
    for name in ("app", "shared_residency", "sparse_causal_cosine_v1", "knn_contract", "atlas_rapids_graph_runtime", "atlas_semantic512_runtime"):
        entry = receipt["modules"][name]
        assert hashlib.sha256(Path(entry["path"]).read_bytes()).hexdigest() == entry["sha256"]
