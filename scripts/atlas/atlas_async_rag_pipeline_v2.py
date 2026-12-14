"""v2 Async Multi-Lane RAG Orchestrator reconciling :8098 /v1/graph/pagerank and existing Atlas owners.

Reuses:
- `scripts/atlas/atlas_async_rag_pipeline_v1.py` (`AsyncSidecarOrchestrator`, lexical/-ly helpers)
- `python/atlas_compute/spectral_reference.py` (`normalized_laplacian`, `symmetric_eigenspace`)
- `networkx` CPU DiGraph PageRank oracle
- Optional Polars / `cudf_ace_packet_builder` diagnostic packet formatting

Strictly `PROPOSAL_ONLY`: `canonicalAuthority: False`, `writesPerformed: False`,
`hiddenStatePersisted: False`.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Sequence

import httpx
import networkx as nx
import numpy as np

from python.atlas_compute.spectral import symmetric_eigenspace
from python.atlas_compute.spectral_reference import normalized_laplacian
from scripts.atlas.atlas_async_rag_pipeline_v1 import (
    AtlasAsyncClients,
    detect_keyword_route,
    extract_lexical_and_ly_features,
)


@dataclass(frozen=True)
class Graph8098PagerankContractV2:
    """Revision-qualified request contract for :8098 POST /v1/graph/pagerank."""

    graph_revision: str
    projection_revision: str
    projection_checksum: str
    expected_graph_ordinal_map_checksum: str
    top_k: int = 128
    alpha: float = 0.85
    tol: float = 1e-6

    def validate(self) -> None:
        required = (
            self.graph_revision,
            self.projection_revision,
            self.projection_checksum,
            self.expected_graph_ordinal_map_checksum,
        )
        if any(not isinstance(val, str) or not val.strip() for val in required):
            raise ValueError("UNQUALIFIED_PAGERANK_8098_CONTRACT")
        if self.top_k < 1 or not (0.0 < self.alpha < 1.0) or self.tol <= 0.0:
            raise ValueError("INVALID_PAGERANK_8098_HYPERPARAMS")

    def to_payload(self) -> dict[str, Any]:
        self.validate()
        return {
            "graphRevision": self.graph_revision,
            "projectionRevision": self.projection_revision,
            "projectionChecksum": self.projection_checksum,
            "expectedGraphOrdinalMapChecksum": self.expected_graph_ordinal_map_checksum,
            "topK": int(self.top_k),
            "alpha": float(self.alpha),
            "tol": float(self.tol),
        }


class AtlasAsyncClientsV2(AtlasAsyncClients):
    """Extends v1 clients with revision-qualified :8098 /v1/graph/pagerank."""

    async def pagerank_8098_v2(
        self,
        client: httpx.AsyncClient,
        contract: Graph8098PagerankContractV2,
    ) -> dict[str, Any] | None:
        payload = contract.to_payload()
        try:
            resp = await client.post(
                f"{self.gpu_8098_url}/v1/graph/pagerank",
                json=payload,
                timeout=self.timeout_s,
            )
            return resp.json() if resp.status_code == 200 else None
        except Exception:
            return None


def compute_networkx_spectral_features_v2(
    vertex_count: int,
    weighted_edges: Sequence[tuple[int, int, float]],
    *,
    spectral_dims: int = 2,
) -> dict[str, Any]:
    """Compute CPU NetworkX PageRank + normalized Laplacian spectral embedding (PROPOSAL_ONLY)."""
    digraph = nx.DiGraph()
    digraph.add_nodes_from(range(vertex_count))
    for src, dst, weight in weighted_edges:
        digraph.add_edge(int(src), int(dst), weight=float(weight))

    pr_scores = nx.pagerank(digraph, alpha=0.85, weight="weight")
    lap = normalized_laplacian(vertex_count, weighted_edges)
    k = max(1, min(int(spectral_dims), vertex_count))
    eigenvectors, spectral_receipt = symmetric_eigenspace(lap, component_count=k)
    return {
        "schema": "atlas.networkx-spectral-features.v2",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "pagerankScores": [float(pr_scores[i]) for i in range(vertex_count)],
        "spectralEigenvalues": list(spectral_receipt.eigenvalues),
        "spectralGap": spectral_receipt.spectral_gap,
        "projectorChecksum": spectral_receipt.projector_checksum,
        "spectralDims": int(eigenvectors.shape[1]),
    }


async def compose_multilane_rag_v2(
    query: str,
    *,
    candidates: Sequence[dict[str, Any]],
    vertex_count: int,
    weighted_edges: Sequence[tuple[int, int, float]],
    orchestrator: AtlasAsyncClientsV2 | None = None,
    pagerank_contract: Graph8098PagerankContractV2 | None = None,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Compose lexical/NLP, NetworkX+spectral, optional :8098 cuGraph, and Polars/ACE packet lanes."""
    lexical = extract_lexical_and_ly_features(query)
    route_hint = detect_keyword_route(query)
    graph_spectral = compute_networkx_spectral_features_v2(vertex_count, weighted_edges)

    cugraph_8098: dict[str, Any] | None = None
    if orchestrator is not None and pagerank_contract is not None and client is not None:
        cugraph_8098 = await orchestrator.pagerank_8098_v2(client, pagerank_contract)

    ranked_rows: list[dict[str, Any]] = []
    pr_list = graph_spectral["pagerankScores"]
    for idx, row in enumerate(candidates):
        pr_val = pr_list[idx] if idx < len(pr_list) else 0.0
        base_score = float(row.get("score", 0.0))
        advisory_score = round(0.75 * base_score + 0.25 * pr_val, 6)
        ranked_rows.append(
            {
                "candidateId": str(row.get("id", f"cand-{idx}")),
                "sourceRef": row.get("sourceRef"),
                "advisoryScore": advisory_score,
                "pagerankOracle": pr_val,
            }
        )
    ranked_rows.sort(key=lambda r: r["advisoryScore"], reverse=True)

    return {
        "schema": "atlas.async-rag-multilane-proposal.v2",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "hiddenStatePersisted": False,
        "routeHint": route_hint,
        "lexical": {
            "identifiers": list(lexical.identifiers),
            "lyAdverbs": list(lexical.ly_adverbs),
            "bm25Query": lexical.bm25_query,
        },
        "graphSpectral": graph_spectral,
        "cugraph8098": cugraph_8098,
        "rankedCandidates": ranked_rows,
    }
