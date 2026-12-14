"""Unit tests for scripts/atlas/atlas_async_rag_pipeline_v2.py."""
from __future__ import annotations

import asyncio
import json

import httpx
import pytest

from scripts.atlas.atlas_async_rag_pipeline_v2 import (
    AtlasAsyncClientsV2,
    Graph8098PagerankContractV2,
    compose_multilane_rag_v2,
    compute_networkx_spectral_features_v2,
)


def test_pagerank_contract_fails_closed_when_unqualified() -> None:
    bad = Graph8098PagerankContractV2(
        graph_revision="",
        projection_revision="proj:1",
        projection_checksum="sha256:abc",
        expected_graph_ordinal_map_checksum="sha256:def",
    )
    with pytest.raises(ValueError, match="UNQUALIFIED_PAGERANK_8098_CONTRACT"):
        bad.to_payload()


def test_pagerank_8098_v2_posts_versioned_route_and_contract() -> None:
    captured: list[tuple[str, dict]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append((request.url.path, json.loads(request.content.decode("utf-8"))))
        return httpx.Response(200, json={"status": "OK", "scores": [0.5, 0.5]})

    contract = Graph8098PagerankContractV2(
        graph_revision="graph:rev1",
        projection_revision="proj:rev1",
        projection_checksum="sha256:1111",
        expected_graph_ordinal_map_checksum="sha256:2222",
        top_k=32,
    )
    orch = AtlasAsyncClientsV2(gpu_8098_url="http://127.0.0.1:8098")

    async def _run() -> dict | None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await orch.pagerank_8098_v2(client, contract)

    res = asyncio.run(_run())
    assert res == {"status": "OK", "scores": [0.5, 0.5]}
    assert captured[0][0] == "/v1/graph/pagerank"
    assert captured[0][1]["graphRevision"] == "graph:rev1"
    assert captured[0][1]["expectedGraphOrdinalMapChecksum"] == "sha256:2222"


def test_compute_networkx_spectral_features_and_multilane_rag_v2() -> None:
    feats = compute_networkx_spectral_features_v2(
        3,
        [(0, 1, 1.0), (1, 2, 1.0), (2, 0, 1.0)],
        spectral_dims=2,
    )
    assert feats["canonicalAuthority"] is False
    assert len(feats["pagerankScores"]) == 3
    assert feats["spectralDims"] == 2

    out = asyncio.run(
        compose_multilane_rag_v2(
            "asynchronously optimize cugraph pagerank retrieval",
            candidates=[
                {"id": "c1", "sourceRef": "a.ts", "score": 0.4},
                {"id": "c2", "sourceRef": "b.ts", "score": 0.9},
            ],
            vertex_count=3,
            weighted_edges=[(0, 1, 1.0), (1, 2, 1.0), (2, 0, 1.0)],
        )
    )
    assert out["schema"] == "atlas.async-rag-multilane-proposal.v2"
    assert out["canonicalAuthority"] is False
    assert out["writesPerformed"] is False
    assert out["hiddenStatePersisted"] is False
    assert out["rankedCandidates"][0]["candidateId"] == "c2"
