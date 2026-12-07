"""Read-only graph/tensor benchmark metrics for CPU or optional torch CUDA.
No invented graph revisions, no cache writes, no automatic promotion.
"""
from __future__ import annotations
from dataclasses import asdict, dataclass
from time import perf_counter
from typing import Mapping, Sequence
import hashlib
import json

@dataclass(frozen=True)
class MetricReceipt:
    schema: str
    backend: str
    graph_revision: str
    node_count: int
    edge_count: int
    feature_dimensions: int
    elapsed_ms: float
    max_absolute_error: float
    relative_l2_error: float
    topk_overlap: float
    checksum: str
    verified: bool

def compare_tensors(reference: Sequence[float], actual: Sequence[float], *, k: int = 10) -> dict[str, float]:
    import numpy as np
    a = np.asarray(reference, dtype=np.float64).reshape(-1)
    b = np.asarray(actual, dtype=np.float64).reshape(-1)
    if a.shape != b.shape or not a.size or not np.isfinite(a).all() or not np.isfinite(b).all():
        raise ValueError("GRAPH_TENSOR_INVALID_PAIR")
    if k < 1:
        raise ValueError("GRAPH_TOPK_INVALID")
    indices_a = np.lexsort((np.arange(a.size), -a))[:min(k, a.size)]
    indices_b = np.lexsort((np.arange(b.size), -b))[:min(k, b.size)]
    return {
        "max_absolute_error": float(np.max(np.abs(a-b))),
        "relative_l2_error": float(np.linalg.norm(a-b) / max(np.linalg.norm(a), 1e-12)),
        "topk_overlap": len(set(indices_a.tolist()) & set(indices_b.tolist())) / len(indices_a),
    }

def mean_incoming_neighbor_aggregation_reference(node_features, edge_pairs):
    """Scalar NumPy oracle for directed mean-neighbor aggregation.

    Edges are ``(source_ordinal, destination_ordinal)``. Duplicate edges count
    as repeated observations. Nodes with no incoming edges retain their own
    features. Output row order is exactly the input node ordinal order.
    """
    import numpy as np
    features = np.asarray(node_features, dtype=np.float32)
    edges = np.asarray(edge_pairs, dtype=np.int64).reshape(-1, 2)
    if features.ndim != 2 or features.shape[0] < 1 or features.shape[1] < 1 or not np.isfinite(features).all():
        raise ValueError("GRAPH_FEATURES_INVALID")
    if edges.size and (edges.min() < 0 or edges.max() >= features.shape[0]):
        raise ValueError("GRAPH_EDGE_OUT_OF_RANGE")

    sums = np.zeros(features.shape, dtype=np.float64)
    counts = np.zeros((features.shape[0], 1), dtype=np.int64)
    for source_ordinal, destination_ordinal in edges:
        sums[destination_ordinal] += features[source_ordinal].astype(np.float64)
        counts[destination_ordinal, 0] += 1

    result = features.copy()
    connected = counts[:, 0] > 0
    result[connected] = (sums[connected] / counts[connected]).astype(np.float32)
    return result

def typed_mean_incoming_neighbor_aggregation_fixture_v1(
    node_features,
    node_ordinals,
    edges,
    *,
    graph_revision: str,
    feature_revision: str,
    allowed_edge_kinds: Sequence[str] | None = None,
) -> dict:
    """Run the scalar aggregation through an explicit typed ordinal map.

    This is a fixture/reference adapter only. The supplied revisions and
    ordinals are echoed for parity checks; they are not independently admitted
    source or graph authority. Parallel selected edges count independently,
    while excluded edge kinds do not affect aggregation.
    """
    import math
    import numpy as np
    from atlas_graph_runtime.contracts import TypedGraphEdge

    features = np.asarray(node_features, dtype=np.float32)
    ordinals = tuple(node_ordinals)
    if features.ndim != 2 or features.shape[0] < 1 or features.shape[1] < 1 or not np.isfinite(features).all():
        raise ValueError("GRAPH_FEATURES_INVALID")
    if len(ordinals) != features.shape[0] or any(
        not isinstance(value, int) or isinstance(value, bool) for value in ordinals
    ) or len(set(ordinals)) != len(ordinals):
        raise ValueError("GRAPH_ORDINAL_MAP_INVALID")
    if not isinstance(graph_revision, str) or not graph_revision.strip():
        raise ValueError("GRAPH_REVISION_REQUIRED")
    if not isinstance(feature_revision, str) or not feature_revision.strip():
        raise ValueError("GRAPH_FEATURE_REVISION_REQUIRED")
    if allowed_edge_kinds is not None and (
        not allowed_edge_kinds
        or any(not isinstance(kind, str) or not kind.strip() for kind in allowed_edge_kinds)
    ):
        raise ValueError("GRAPH_EDGE_KIND_FILTER_INVALID")

    row_by_ordinal = {ordinal: row for row, ordinal in enumerate(ordinals)}
    selected_pairs: list[tuple[int, int]] = []
    selected_kinds: set[str] = set()
    allowed = None if allowed_edge_kinds is None else set(allowed_edge_kinds)
    for edge in edges:
        if not isinstance(edge, TypedGraphEdge):
            raise ValueError("GRAPH_EDGE_INVALID")
        if edge.src_ordinal not in row_by_ordinal or edge.dst_ordinal not in row_by_ordinal:
            raise ValueError("GRAPH_EDGE_OUT_OF_RANGE")
        if not isinstance(edge.kind, str) or not edge.kind.strip():
            raise ValueError("GRAPH_EDGE_KIND_INVALID")
        if (
            isinstance(edge.weight, bool)
            or not isinstance(edge.weight, (int, float))
            or not math.isfinite(float(edge.weight))
            or edge.weight < 0
        ):
            raise ValueError("GRAPH_EDGE_WEIGHT_INVALID")
        if allowed is None or edge.kind in allowed:
            selected_pairs.append((row_by_ordinal[edge.src_ordinal], row_by_ordinal[edge.dst_ordinal]))
            selected_kinds.add(edge.kind)

    values = mean_incoming_neighbor_aggregation_reference(features, selected_pairs)
    return {
        "schema": "atlas.typed-graph-mean-aggregation-fixture.v1",
        "values": values,
        "graph_revision": graph_revision,
        "feature_revision": feature_revision,
        "node_ordinals": ordinals,
        "edge_kinds": tuple(sorted(selected_kinds)),
        "edge_count": len(selected_pairs),
        "canonical_authority": False,
    }

def benchmark_dense_aggregation(node_features, edge_pairs, *, graph_revision: str, device: str = "cpu") -> MetricReceipt:
    """Mean incoming-neighbor aggregation. Torch scatter_add CPU/CUDA parity probe.

    Edge pairs: (source_ordinal, destination_ordinal), directed. CPU reference always
    runs. The CUDA device must be explicitly requested and available, without fallback.
    """
    import numpy as np
    import torch
    x = np.asarray(node_features, dtype=np.float32)
    edges = np.asarray(edge_pairs, dtype=np.int64).reshape(-1, 2)
    if x.ndim != 2 or x.shape[0] < 1 or x.shape[1] < 1 or not np.isfinite(x).all():
        raise ValueError("GRAPH_FEATURES_INVALID")
    if any(not graph_revision.strip() for _ in [0]):
        raise ValueError("GRAPH_REVISION_REQUIRED")
    if edges.size and (edges.min() < 0 or edges.max() >= x.shape[0]):
        raise ValueError("GRAPH_EDGE_OUT_OF_RANGE")
    if device not in ("cpu", "cuda"):
        raise ValueError("GRAPH_BACKEND_UNSUPPORTED")
    if device == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("GRAPH_CUDA_UNAVAILABLE_NO_FALLBACK")
    def run(target):
        tensor = torch.as_tensor(x, device=target)
        sums = torch.zeros_like(tensor)
        counts = torch.zeros((x.shape[0],1),dtype=tensor.dtype,device=target)
        if edges.size:
            src=torch.as_tensor(edges[:,0].copy(),device=target)
            dst=torch.as_tensor(edges[:,1].copy(),device=target)
            sums.index_add_(0,dst,tensor[src])
            counts.index_add_(0,dst,torch.ones((len(edges),1),device=target))
        result=torch.where(counts>0,sums / counts.clamp(min=1),tensor)
        if target=="cuda":
            torch.cuda.synchronize()
        return result.detach().cpu().numpy()
    oracle = mean_incoming_neighbor_aggregation_reference(x, edges)
    start=perf_counter()
    observed=run(device)
    elapsed=(perf_counter()-start)*1000
    metrics=compare_tensors(oracle,observed,k=min(10,oracle.size))
    digest=hashlib.sha256(observed.tobytes()).hexdigest()
    return MetricReceipt("atlas.graph-tensor-metrics.v1",device,graph_revision,
        int(x.shape[0]),int(len(edges)),int(x.shape[1]),elapsed,
        metrics["max_absolute_error"],metrics["relative_l2_error"],
        metrics["topk_overlap"],digest,bool(np.allclose(oracle,observed,rtol=1e-5,atol=1e-6)))
