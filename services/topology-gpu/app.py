from __future__ import annotations

from typing import Any

from fastapi import FastAPI, HTTPException

from graph_paths import semantic_path_synthesis
from manifold import manifold_synthesis
from schemas import (
    GraphPathwayCard,
    ManifoldSynthesisRequest,
    ManifoldSynthesisResponse,
    MaterializePathwayRequest,
    MaterializePathwayResponse,
    SemanticPathSynthesisRequest,
    SemanticPathSynthesisResponse,
    SomNeighborhoodRequest,
    SomNeighborhoodResponse,
)
from som import search_som_neighborhood


app = FastAPI(
    title="Topology GPU Sidecar",
    version="0.1.0",
    description="Hybrid GPU/CPU graph + vector pipeline sidecar",
)

@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "topology-gpu",
        "executionOnly": True,
        "gpuExecutionProven": False,
        "qualification": "NOT_QUALIFIED",
        "writesPerformed": False,
        "writes": {"postgres": False, "redis": False, "qdrant": False},
    }


@app.post("/semantic-path-synthesis", response_model=SemanticPathSynthesisResponse)
async def semantic_path_endpoint(req: SemanticPathSynthesisRequest) -> SemanticPathSynthesisResponse:
    try:
        backend, paths = semantic_path_synthesis(req)
        return SemanticPathSynthesisResponse(backend=backend, paths=paths)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"semantic-path-synthesis failed: {exc}") from exc


@app.post("/som-neighborhood", response_model=SomNeighborhoodResponse)
async def som_neighborhood_endpoint(req: SomNeighborhoodRequest) -> SomNeighborhoodResponse:
    try:
        backend, bmu_cell, expanded = search_som_neighborhood(req)
        return SomNeighborhoodResponse(
            stage="som_topological_expansion",
            backend=backend,
            bmu_cell=bmu_cell,
            expanded_cells=expanded,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"som-neighborhood failed: {exc}") from exc


@app.post("/materialize-pathway", response_model=MaterializePathwayResponse)
async def materialize_pathway_endpoint(req: MaterializePathwayRequest) -> MaterializePathwayResponse:
    card = GraphPathwayCard(
        query=req.query,
        seed_nodes=req.seed_nodes,
        path_nodes=req.path_nodes,
        path_edges=req.path_edges,
        semantic_anchors=req.semantic_anchors,
        som_cells=req.som_cells,
        manifold4d=req.manifold4d,
        scores=req.scores,
        narrative=req.narrative,
        source_refs=req.source_refs,
        metadata=req.metadata,
    )

    return MaterializePathwayResponse(
        pathway=card,
        qualification="PROPOSAL_ONLY",
        materialized=False,
        persistence={"postgres": False, "redis": False, "qdrant": False},
    )


@app.post("/manifold-synthesis", response_model=ManifoldSynthesisResponse)
async def manifold_synthesis_endpoint(req: ManifoldSynthesisRequest) -> ManifoldSynthesisResponse:
    try:
        cluster_backend, manifold_backend, node_map, cluster_cards, bridge_cards = manifold_synthesis(req)
        return ManifoldSynthesisResponse(
            backend=cluster_backend,
            manifold_backend=manifold_backend,
            node_manifold4d=node_map,
            cluster_cards=cluster_cards,
            bridge_cards=bridge_cards,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"manifold-synthesis failed: {exc}") from exc


if __name__ == "__main__":
    import uvicorn

    import os

    uvicorn.run("app:app", host="0.0.0.0", port=int(os.getenv("TOPOLOGY_GPU_PORT", "8107")), reload=False)
