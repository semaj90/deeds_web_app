"""Bounded graph search and CPU metric references for frozen AST/Graphify data.

Cosine similarity and Manhattan distance are distinct ranking functions and can
order the same candidates differently. Normalize or calibrate scores within a
query group; raw values from different queries are not directly comparable.
These helpers are read-only and never execute CRUD changes against sources.
"""
from __future__ import annotations
import heapq
import math
from collections import deque
from typing import Mapping, Sequence


def build_revision_bound_structural_adjacency_v1(
    manifest: Mapping[str, object],
    node_rows: Sequence[Mapping[str, object]],
    edge_rows: Sequence[Mapping[str, object]],
    *,
    allowed_edge_kinds: Sequence[str],
) -> tuple[dict[str, tuple[str, ...]], dict[str, object]]:
    """Validate an existing Graphify artifact, then expose only typed structural edges.

    This adapter reuses the graph-projection manifest owner for source snapshot,
    edge, and ordinal-map checksum verification. ANN/HNSW neighbor links are never
    admitted as source-code graph edges. Returned adjacency is derived/read-only.
    """
    from atlas_graph_runtime.graph_projection_manifest import validate_graph_projection_artifact_v1

    if not allowed_edge_kinds or any(not isinstance(kind, str) or not kind.strip() for kind in allowed_edge_kinds):
        raise ValueError("STRUCTURAL_EDGE_ALLOWLIST_REQUIRED")
    allowed = {kind.strip().upper() for kind in allowed_edge_kinds}
    if any(kind.startswith(("ANN", "HNSW", "VECTOR_KNN")) for kind in allowed):
        raise ValueError("VECTOR_NEIGHBOR_EDGE_FORBIDDEN")
    snapshot = validate_graph_projection_artifact_v1(manifest, node_rows, edge_rows)
    adjacency: dict[str, list[str]] = {str(ordinal): [] for ordinal in snapshot.node_ordinals}
    weighted_adjacency: dict[str, list[tuple[str, float]]] = {str(ordinal): [] for ordinal in snapshot.node_ordinals}
    selected = []
    for edge in snapshot.edges:
        kind = edge.kind.strip().upper()
        if kind in allowed:
            adjacency[str(edge.src_ordinal)].append(str(edge.dst_ordinal))
            weighted_adjacency[str(edge.src_ordinal)].append((str(edge.dst_ordinal), float(edge.weight)))
            selected.append((edge.src_ordinal, edge.dst_ordinal, kind, float(edge.weight)))
    frozen_adjacency = {
        ordinal: tuple(sorted(set(neighbors)))
        for ordinal, neighbors in adjacency.items()
    }
    frozen_weighted_adjacency = {
        ordinal: tuple(sorted(neighbors, key=lambda item: (item[0], item[1])))
        for ordinal, neighbors in weighted_adjacency.items()
    }
    binding: dict[str, object] = {
        "schema": "atlas.revision-bound-structural-adjacency.v1",
        "graphRevision": snapshot.graph_revision,
        "workspaceRevision": snapshot.workspace_revision,
        "graphOrdinalMapChecksum": snapshot.graph_ordinal_map_checksum,
        "nodeOrdinals": snapshot.node_ordinals,
        "selectedEdges": tuple(selected),
        "weightedAdjacency": frozen_weighted_adjacency,
        "edgeKinds": tuple(sorted({edge[2] for edge in selected})),
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    return frozen_adjacency, binding

def _validated_heuristic(heuristic:Mapping[str,float]|None,error_code:str)->dict[str,float]:
    values={}
    for key,value in (heuristic or {}).items():
        if isinstance(value,bool) or not isinstance(value,(int,float)):
            raise ValueError(error_code)
        try:
            numeric=float(value)
        except (OverflowError,TypeError,ValueError):
            raise ValueError(error_code) from None
        if not math.isfinite(numeric) or numeric<0:
            raise ValueError(error_code)
        values[key]=numeric
    return values

def cosine(a:Sequence[float],b:Sequence[float])->float:
    """Cosine similarity; zero-length vectors are invalid and zero norms score 0."""
    if len(a)!=len(b) or not a: raise ValueError("VECTOR_DIM_MISMATCH")
    if not all(math.isfinite(x) for x in (*a,*b)): raise ValueError("VECTOR_NONFINITE")
    dot=sum(x*y for x,y in zip(a,b))
    na=math.sqrt(sum(x*x for x in a)); nb=math.sqrt(sum(x*x for x in b))
    return dot/(na*nb) if na>0 and nb>0 else 0.0

def similarity_0_100(a,b)->float:
    """Affine cosine display scale, not calibrated relevance or cross-query score."""
    return 50.0*(max(-1.,min(1.,cosine(a,b)))+1.)

def manhattan(a:Sequence[float],b:Sequence[float])->float:
    """L1 distance (lower is closer); not interchangeable with cosine ordering."""
    if len(a)!=len(b) or not a: raise ValueError("VECTOR_DIM_MISMATCH")
    if not all(math.isfinite(x) for x in (*a,*b)): raise ValueError("VECTOR_NONFINITE")
    return sum(abs(x-y) for x,y in zip(a,b))

def binary_polynomial(bits:Sequence[int], *,degree:int=2)->tuple[int,...]:
    """Boolean interactions for degree 1 or 2; reject negative/non-binary features."""
    if degree not in (1,2) or any(x not in (0,1) for x in bits): raise ValueError("BINARY_FEATURE_INVALID")
    out=list(bits)
    if degree==2: out.extend(bits[i]*bits[j] for i in range(len(bits)) for j in range(i+1,len(bits)))
    return tuple(out)

def bfs(adj:Mapping[str,Sequence[str]], start:str, *,max_nodes:int=128)->tuple[str,...]:
    if not 1<=max_nodes<=4096:raise ValueError("BFS_BUDGET")
    seen={start}; queue=deque([start]); out=[]
    while queue and len(out)<max_nodes:
        u=queue.popleft();out.append(u)
        for v in sorted(set(adj.get(u,()))):
            if v not in seen:seen.add(v);queue.append(v)
    return tuple(out)

def astar(adj:Mapping[str,Sequence[tuple[str,float]]],start:str,goal:str, *,
          heuristic:Mapping[str,float]|None=None,max_expansions:int=1024)->tuple[str,...]:
    """Dijkstra when heuristic omitted. Optimal only with admissible consistent heuristic."""
    if not 1<=max_expansions<=100000:raise ValueError("ASTAR_BUDGET")
    heuristic=_validated_heuristic(heuristic,"ASTAR_HEURISTIC_INVALID")
    pq=[(float(heuristic.get(start,0)),0.,start)]
    costs={start:0.};parents={};expanded=0
    while pq and expanded<max_expansions:
        _,g,u=heapq.heappop(pq)
        if g>costs.get(u,float("inf")):continue
        expanded+=1
        if u==goal:
            path=[u]
            while u in parents:u=parents[u];path.append(u)
            return tuple(reversed(path))
        for v,w in sorted(adj.get(u,()),key=lambda p:p[0]):
            if not math.isfinite(w) or w<0:raise ValueError("ASTAR_EDGE_WEIGHT_INVALID")
            cand=g+w
            if cand<costs.get(v,float("inf")):
                costs[v]=cand;parents[v]=u
                heapq.heappush(pq,(cand+heuristic.get(v,0),cand,v))
    return ()

def astar_with_receipt_v1(
    adj: Mapping[str, Sequence[tuple[str, float]]],
    start: str,
    goal: str,
    *,
    graph_revision: str,
    evidence_ids: Sequence[str],
    heuristic: Mapping[str, float] | None = None,
    max_expansions: int = 1024,
) -> dict[str, object]:
    """Run bounded A* and return an honest, non-authoritative execution receipt.

    Consistency over every supplied directed edge is a sufficient admissibility
    proof for this graph, provided h(goal)=0. The receipt does not independently
    authenticate the caller's graph revision or evidence IDs; those remain
    inputs from their existing authority owners. The negative control exercises
    the validator on a deterministic, deliberately overestimating two-node graph.
    """
    if not isinstance(graph_revision, str) or not graph_revision.strip():
        raise ValueError("ASTAR_RECEIPT_GRAPH_REVISION_REQUIRED")
    if isinstance(evidence_ids, (str, bytes)) or not evidence_ids or any(not isinstance(value, str) or not value.strip() for value in evidence_ids):
        raise ValueError("ASTAR_RECEIPT_EVIDENCE_IDS_REQUIRED")
    if isinstance(max_expansions, bool) or not isinstance(max_expansions, int) or not 1 <= max_expansions <= 100000:
        raise ValueError("ASTAR_BUDGET")

    values = _validated_heuristic(heuristic, "ASTAR_HEURISTIC_INVALID")
    consistent = _astar_heuristic_consistent_v1(adj, goal, values)
    negative_control_detected = not _astar_heuristic_consistent_v1(
        {"negative-start": (("negative-goal", 1.0),), "negative-goal": ()},
        "negative-goal",
        {"negative-start": 2.0, "negative-goal": 0.0},
    )

    frontier = [(values.get(start, 0.0), 0.0, start)]
    costs = {start: 0.0}
    parents: dict[str, str] = {}
    visited: set[str] = set()
    expanded = 0
    path: tuple[str, ...] = ()
    path_cost: float | None = None
    while frontier and expanded < max_expansions:
        _, cost, node = heapq.heappop(frontier)
        if cost > costs.get(node, float("inf")):
            continue
        visited.add(node)
        expanded += 1
        if node == goal:
            reversed_path = [node]
            while node in parents:
                node = parents[node]
                reversed_path.append(node)
            path = tuple(reversed(reversed_path))
            path_cost = cost
            break
        for target, weight in sorted(adj.get(node, ()), key=lambda item: (item[0], item[1])):
            if isinstance(weight, bool) or not isinstance(weight, (int, float)):
                raise ValueError("ASTAR_EDGE_WEIGHT_INVALID")
            try:
                numeric_weight = float(weight)
            except (OverflowError, TypeError, ValueError) as exc:
                raise ValueError("ASTAR_EDGE_WEIGHT_INVALID") from exc
            if not math.isfinite(numeric_weight) or numeric_weight < 0:
                raise ValueError("ASTAR_EDGE_WEIGHT_INVALID")
            candidate_cost = cost + numeric_weight
            if candidate_cost < costs.get(target, float("inf")):
                costs[target] = candidate_cost
                parents[target] = node
                heapq.heappush(frontier, (candidate_cost + values.get(target, 0.0), candidate_cost, target))

    cutoff = bool(frontier) and not path and expanded >= max_expansions
    status = "FOUND" if path else ("EXPANSION_LIMIT" if cutoff else "NOT_FOUND")
    admissibility = "PROVEN_CONSISTENT_FOR_SUPPLIED_GRAPH" if consistent else "NOT_PROVEN"
    return {
        "schema": "atlas.graph-search-execution-receipt.v1",
        "algorithm": "A_STAR",
        "graphRevision": graph_revision.strip(),
        "evidenceIds": tuple(sorted(set(value.strip() for value in evidence_ids))),
        "status": status,
        "path": path,
        "pathCost": path_cost,
        "maxExpansions": max_expansions,
        "expandedNodeCount": expanded,
        "visitedNodeCount": len(visited),
        "expansionCutoff": cutoff,
        "heuristicAdmissibility": admissibility,
        "optimalityClaim": bool(path) and not cutoff and consistent,
        "negativeControl": {
            "id": "astar-overestimate-direct-edge-v1",
            "status": "DETECTED" if negative_control_detected else "MISSED",
            "scope": "CONSISTENCY_VALIDATOR_FIXTURE",
        },
        "canonicalAuthority": False,
        "writesPerformed": False,
    }

def _astar_heuristic_consistent_v1(
    adj: Mapping[str, Sequence[tuple[str, float]]], goal: str, heuristic: Mapping[str, float]
) -> bool:
    if heuristic.get(goal, 0.0) != 0.0:
        return False
    for source, neighbors in adj.items():
        source_h = heuristic.get(source, 0.0)
        for target, weight in neighbors:
            if isinstance(weight, bool) or not isinstance(weight, (int, float)):
                raise ValueError("ASTAR_EDGE_WEIGHT_INVALID")
            try:
                numeric_weight = float(weight)
            except (OverflowError, TypeError, ValueError) as exc:
                raise ValueError("ASTAR_EDGE_WEIGHT_INVALID") from exc
            if not math.isfinite(numeric_weight) or numeric_weight < 0:
                raise ValueError("ASTAR_EDGE_WEIGHT_INVALID")
            if source_h > numeric_weight + heuristic.get(target, 0.0) + 1e-12:
                return False
    return True

def greedy_best_first(adj:Mapping[str,Sequence[str]],start:str,goal:str,
                      heuristic:Mapping[str,float],*,max_expansions:int=1024)->tuple[str,...]:
    """Heuristic-only greedy traversal, not guaranteed optimal."""
    if not 1<=max_expansions<=100000:raise ValueError("GREEDY_BUDGET")
    heuristic=_validated_heuristic(heuristic,"GREEDY_HEURISTIC_INVALID")
    pq=[(heuristic.get(start,0.),start)];seen=set();parent={};expanded=0
    while pq and expanded<max_expansions:
        _,u=heapq.heappop(pq)
        if u in seen:continue
        seen.add(u);expanded+=1
        if u==goal:
            path=[u]
            while u in parent:u=parent[u];path.append(u)
            return tuple(reversed(path))
        for v in sorted(set(adj.get(u,()))):
            h=heuristic.get(v,0.)
            if not math.isfinite(h) or h<0:raise ValueError("GREEDY_HEURISTIC_INVALID")
            if v not in seen and v not in parent:parent[v]=u;heapq.heappush(pq,(h,v))
    return ()

def louvain_partition(graph, *,seed:int=42)->tuple[tuple[str,...],...]:
    import networkx as nx
    parts=nx.community.louvain_communities(graph,seed=seed)
    return tuple(sorted(tuple(sorted(str(x) for x in group)) for group in parts))
