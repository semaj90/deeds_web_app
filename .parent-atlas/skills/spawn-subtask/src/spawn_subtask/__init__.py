from __future__ import annotations

from typing import Any, Literal, Mapping, Protocol, Sequence

ProposedLane = Literal["lexical", "semantic", "ast", "graph", "tool", "validator"]


class AtlasHostBridge(Protocol):
    async def request(self, kind: str, payload: Mapping[str, Any]) -> Mapping[str, Any]: ...


_host: AtlasHostBridge | None = None


def configure(host: AtlasHostBridge) -> None:
    """Bind the authoritative Parent Atlas host bridge for this kernel session."""
    global _host
    _host = host


async def run(
    *,
    objective: str,
    parent_dag_node_id: str,
    proposed_lane: ProposedLane,
    evidence_refs: Sequence[str],
) -> Mapping[str, Any]:
    """Nominate a bounded subtask proposal through SPAWN_SUBTASK."""
    if _host is None:
        raise RuntimeError("spawn_subtask is not configured with an Atlas host bridge")
    if not objective.strip() or not parent_dag_node_id.strip():
        raise ValueError("objective and parent_dag_node_id must be non-empty")
    if proposed_lane not in {"lexical", "semantic", "ast", "graph", "tool", "validator"}:
        raise ValueError(f"unsupported proposed_lane: {proposed_lane}")
    return await _host.request(
        "SPAWN_SUBTASK",
        {
            "objective": objective,
            "parentDagNodeId": parent_dag_node_id,
            "proposedLane": proposed_lane,
            "evidenceRefs": sorted({str(r) for r in evidence_refs if str(r)}),
            "requiresHostAdmission": True,
            "canonicalWritesRequested": False,
        },
    )
