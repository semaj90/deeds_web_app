import asyncio
import sys
from pathlib import Path

from httpx import ASGITransport, AsyncClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".." / "services" / "atlas-gpu-8098"))

import app as gpu_executor_app  # noqa: E402


def _post(path: str, payload: dict):
    async def send():
        async with AsyncClient(
            transport=ASGITransport(app=gpu_executor_app.app),
            base_url="http://testserver",
        ) as client:
            return await client.post(path, json=payload)

    return asyncio.run(send())


def test_structural_pagerank_route_filters_similarity_and_low_confidence():
    res = _post(
        "/v1/graph/structural-pagerank",
        {
            "candidateOrdinals": [0, 1, 2],
            "edges": [
                {"srcOrdinal": 0, "dstOrdinal": 1, "kind": "imports", "confidence": 0.9},
                {"srcOrdinal": 1, "dstOrdinal": 2, "kind": "semantic_similar", "confidence": 0.99},
                {"srcOrdinal": 0, "dstOrdinal": 2, "kind": "calls", "confidence": 0.4},
            ],
            "graphRevision": "graph:rev1",
            "expectedGraphRevision": "graph:rev1",
            "seedOrdinals": {"0": 1.0},
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["graphAddedRetrievalVote"] is False
    assert body["canonicalAuthority"] is False
    assert body["writesPerformed"] is False
    assert body["writes"] == {"postgres": False, "qdrant": False, "valkey": False}
    assert body["retainedEdgeCount"] == 1
    assert body["excludedSimilarityEdgeCount"] == 1
    assert body["belowConfidenceEdgeCount"] == 1


def test_structural_pagerank_route_fails_closed_on_stale_revision():
    res = _post(
        "/v1/graph/structural-pagerank",
        {
            "candidateOrdinals": [0, 1],
            "edges": [{"srcOrdinal": 0, "dstOrdinal": 1, "kind": "imports", "confidence": 0.9}],
            "graphRevision": "graph:stale",
            "expectedGraphRevision": "graph:current",
        },
    )
    assert res.status_code == 422
    assert "PAGERANK_STALE_GRAPH_REVISION" in res.json()["detail"]
