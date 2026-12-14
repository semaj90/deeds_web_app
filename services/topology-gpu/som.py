from __future__ import annotations

from typing import Iterable

import numpy as np

from schemas import SomCellScore, SomNeighborhoodRequest

try:
    import cupy as cp  # type: ignore

    HAS_CUPY = True
except Exception:
    HAS_CUPY = False


def _grid_distance(a: tuple[int, int], b: tuple[int, int]) -> float:
    return float(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5)


def _score_cell(
    cell_id: str,
    grid_distance: float,
    semantic_scores: dict[str, float],
    authority_scores: dict[str, float],
    radius: int,
) -> float:
    topology_signal = max(0.0, 1.0 - (grid_distance / max(radius, 1)))
    semantic = semantic_scores.get(cell_id, 0.0)
    authority = authority_scores.get(cell_id, 0.0)
    return float(0.45 * semantic + 0.35 * topology_signal + 0.20 * authority)


def _to_np(vectors: Iterable[Iterable[float]]) -> np.ndarray:
    return np.asarray(list(vectors), dtype=np.float32)


def search_som_neighborhood(req: SomNeighborhoodRequest) -> tuple[str, str, list[SomCellScore]]:
    weights = _to_np(req.som_weights)
    query = np.asarray(req.query_embedding, dtype=np.float32)

    if weights.ndim != 2:
        raise ValueError("som_weights must be a 2D array-like")
    if query.ndim != 1:
        raise ValueError("query_embedding must be a 1D array-like")
    if weights.shape[1] != query.shape[0]:
        raise ValueError("query_embedding dimension must match som_weights columns")
    if len(req.som_cells) != len(req.som_grid_coords) or len(req.som_cells) != weights.shape[0]:
        raise ValueError("som_cells, som_grid_coords, and som_weights rows must align")

    backend = "numpy"

    if HAS_CUPY:
        try:
            backend = "cupy"
            w = cp.asarray(weights)
            q = cp.asarray(query)
            d = cp.sum((w - q[None, :]) ** 2, axis=1)
            bmu_idx = int(cp.argmin(d).item())
            distances = cp.asnumpy(d)
        except Exception:
            backend = "numpy-fallback"
            d = np.sum((weights - query[None, :]) ** 2, axis=1)
            bmu_idx = int(np.argmin(d))
            distances = d
    else:
        d = np.sum((weights - query[None, :]) ** 2, axis=1)
        bmu_idx = int(np.argmin(d))
        distances = d

    bmu_cell = req.som_cells[bmu_idx]
    bmu_coord = req.som_grid_coords[bmu_idx]

    expanded: list[SomCellScore] = []
    for idx, cell_id in enumerate(req.som_cells):
        coord = req.som_grid_coords[idx]
        grid_dist = _grid_distance(coord, bmu_coord)
        if grid_dist <= req.radius or cell_id in req.structural_neighbors:
            score = _score_cell(
                cell_id=cell_id,
                grid_distance=grid_dist,
                semantic_scores=req.semantic_scores,
                authority_scores=req.authority_scores,
                radius=req.radius,
            )
            expanded.append(
                SomCellScore(
                    cell_id=cell_id,
                    grid_coord=coord,
                    distance_to_bmu=float(distances[idx]),
                    semantic=float(req.semantic_scores.get(cell_id, 0.0)),
                    authority=float(req.authority_scores.get(cell_id, 0.0)),
                    score=score,
                )
            )

    expanded.sort(key=lambda c: c.score, reverse=True)
    return backend, bmu_cell, expanded
