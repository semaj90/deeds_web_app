"""Parse an ONNX Runtime profile file and report execution-provider node placement (v1).

Read-only. It never starts a session and never touches a running worker. A profile is only
produced when a session ends (`InferenceSession.end_profiling()` or clean worker shutdown), so
an empty or missing file is reported as PROFILE_EMPTY and never as GPU execution proof.

GPU placement is proven only when TensorRT-RTX Node events exist and no CPU Node events do.
A mixed session is reported as MIXED_PLACEMENT, not proof.
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Any

TRT_RTX_PROVIDER = "NvTensorRTRTXExecutionProvider"
CPU_PROVIDER = "CPUExecutionProvider"


def _node_provider(event: dict[str, Any]) -> str | None:
    args = event.get("args")
    if not isinstance(args, dict):
        return None
    provider = args.get("provider")
    return provider if isinstance(provider, str) and provider else None


def read_ort_profile_v1(path: str | Path) -> dict[str, Any]:
    """Return a bounded placement summary for one ORT profile JSON file."""
    p = Path(path)
    if not p.exists() or p.stat().st_size == 0:
        return _result("PROFILE_EMPTY", {}, 0, False, reason="profile file missing or zero bytes")

    try:
        events = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return _result("PROFILE_INVALID", {}, 0, False, reason=f"{type(exc).__name__}: {exc}")

    if not isinstance(events, list):
        return _result("PROFILE_INVALID", {}, 0, False, reason="profile root is not a JSON array")

    node_events = [e for e in events if isinstance(e, dict) and e.get("cat") == "Node"]
    counts: Counter[str] = Counter()
    unattributed = 0
    for event in node_events:
        provider = _node_provider(event)
        if provider is None:
            unattributed += 1
        else:
            counts[provider] += 1

    gpu = counts.get(TRT_RTX_PROVIDER, 0)
    cpu = counts.get(CPU_PROVIDER, 0)
    if not node_events:
        status, proven, reason = "NO_NODE_EVENTS", False, "profile parsed but contains no Node events"
    elif gpu > 0 and cpu == 0 and unattributed == 0:
        status, proven, reason = "GPU_PLACEMENT_PROVEN", True, "all Node events on TensorRT-RTX"
    elif gpu > 0:
        status, proven, reason = "MIXED_PLACEMENT", False, "TensorRT-RTX present but CPU or unattributed Node events remain"
    else:
        status, proven, reason = "CPU_ONLY_OR_UNATTRIBUTED", False, "no TensorRT-RTX Node events"

    return _result(status, dict(counts), unattributed, proven, reason=reason, node_event_count=len(node_events))


def _result(
    status: str,
    counts: dict[str, int],
    unattributed: int,
    proven: bool,
    *,
    reason: str,
    node_event_count: int = 0,
) -> dict[str, Any]:
    return {
        "schema": "atlas.eg2-ort-profile-placement.v1",
        "status": status,
        "gpuExecutionProven": proven,
        "nodeEventCount": node_event_count,
        "providerNodeEventCounts": counts,
        "unattributedNodeEvents": unattributed,
        "reason": reason,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
