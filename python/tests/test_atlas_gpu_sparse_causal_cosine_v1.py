import asyncio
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


def test_sparse_causal_cosine_rejects_non_binary_mask():
    res = _post(
        "/v1/sparse-causal-cosine/rank",
        {
            "features": [[1.0, 0.0], [0.0, 1.0]],
            "query": [1.0, 0.0],
            "binaryMask": [[1, 2], [0, 1]],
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
        "candidateOrdinals": [10, 20],
        "causalMask": True,
        "temperature": 0.5,
        "limit": 2,
        "preferGpu": False,
    }
    res = _post("/v1/sparse-causal-cosine/rank", payload)
    assert res.status_code == 200
    body = res.json()
    assert body["schema"] == "atlas.sparse-causal-cosine-rank.v1"
    assert body["status"] == "SPARSE_CAUSAL_COSINE_RANK_PROVEN"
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
        candidateOrdinals=[12, 5],
        causalMask=False,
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
