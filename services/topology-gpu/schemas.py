from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, Field


class WeightedEdge(BaseModel):
    source: str
    target: str
    weight: float = 1.0


class SemanticPathSynthesisRequest(BaseModel):
    query: str
    seed_nodes: list[str] = Field(default_factory=list)
    target_nodes: list[str] = Field(default_factory=list)
    edges: list[WeightedEdge] = Field(default_factory=list)
    vector_scores: dict[str, float] = Field(default_factory=dict)
    authority_scores: dict[str, float] = Field(default_factory=dict)
    recency_scores: dict[str, float] = Field(default_factory=dict)
    test_coverage_scores: dict[str, float] = Field(default_factory=dict)
    max_paths: int = 15
    max_hops: int = 5


class PathScoreBreakdown(BaseModel):
    structural_connectivity: float
    semantic_similarity: float
    authority: float
    recency: float
    test_coverage: float
    final_score: float


class ScoredPath(BaseModel):
    nodes: list[str]
    edges: list[str]
    breakdown: PathScoreBreakdown


class SemanticPathSynthesisResponse(BaseModel):
    stage: Literal["structural_graph_path_search"] = "structural_graph_path_search"
    backend: str
    paths: list[ScoredPath]


class SomNeighborhoodRequest(BaseModel):
    query_embedding: list[float]
    som_weights: list[list[float]]
    som_cells: list[str]
    som_grid_coords: list[tuple[int, int]]
    radius: int = 2
    structural_neighbors: list[str] = Field(default_factory=list)
    semantic_scores: dict[str, float] = Field(default_factory=dict)
    authority_scores: dict[str, float] = Field(default_factory=dict)


class SomCellScore(BaseModel):
    cell_id: str
    grid_coord: tuple[int, int]
    distance_to_bmu: float
    semantic: float
    authority: float
    score: float


class SomNeighborhoodResponse(BaseModel):
    stage: Literal["semantic_vector_neighborhood_search", "som_topological_expansion"]
    backend: str
    bmu_cell: str
    expanded_cells: list[SomCellScore]


class GraphPathwayCard(BaseModel):
    id: str = Field(default_factory=lambda: f"path_{uuid4().hex[:12]}")
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    query: str
    seed_nodes: list[str] = Field(default_factory=list)
    path_nodes: list[str] = Field(default_factory=list)
    path_edges: list[str] = Field(default_factory=list)
    semantic_anchors: list[str] = Field(default_factory=list)
    som_cells: list[str] = Field(default_factory=list)
    manifold4d: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    scores: dict[str, float] = Field(default_factory=dict)
    narrative: str = ""
    source_refs: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class MaterializePathwayRequest(BaseModel):
    query: str
    seed_nodes: list[str] = Field(default_factory=list)
    path_nodes: list[str] = Field(default_factory=list)
    path_edges: list[str] = Field(default_factory=list)
    semantic_anchors: list[str] = Field(default_factory=list)
    som_cells: list[str] = Field(default_factory=list)
    manifold4d: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    scores: dict[str, float] = Field(default_factory=dict)
    narrative: str = ""
    source_refs: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class MaterializePathwayResponse(BaseModel):
    stage: Literal["pathway_card_materialization"] = "pathway_card_materialization"
    pathway: GraphPathwayCard
    qualification: Literal["PROPOSAL_ONLY"] = "PROPOSAL_ONLY"
    materialized: bool = False
    persistence: dict[str, bool]


class ManifoldSynthesisRequest(BaseModel):
    query: str
    node_ids: list[str]
    vectors: list[list[float]]
    edges: list[WeightedEdge] = Field(default_factory=list)
    authority_scores: dict[str, float] = Field(default_factory=dict)
    recency_scores: dict[str, float] = Field(default_factory=dict)
    use_umap: bool = True
    cluster_method: Literal["kmeans", "hdbscan"] = "kmeans"
    cluster_count: int = 8


class ClusterCard(BaseModel):
    cluster_id: str
    members: list[str]
    centroid: list[float]
    manifold4d_centroid: tuple[float, float, float, float]
    authority_mean: float
    recency_mean: float
    edge_cut_score: float


class BridgeCard(BaseModel):
    source_cluster: str
    target_cluster: str
    bridge_nodes: list[str]
    shared_labels: list[str] = Field(default_factory=list)
    semantic_distance: float


class ManifoldSynthesisResponse(BaseModel):
    stage: Literal["pathway_card_and_manifold_synthesis"] = "pathway_card_and_manifold_synthesis"
    backend: str
    manifold_backend: str
    node_manifold4d: dict[str, tuple[float, float, float, float]]
    cluster_cards: list[ClusterCard]
    bridge_cards: list[BridgeCard]
