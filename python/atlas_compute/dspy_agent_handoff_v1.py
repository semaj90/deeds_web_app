"""Cross-agent read-only DSPy handoff packet builder (Claude Code, Codex, Antigravity, OpenCode).

Strictly PROPOSAL_ONLY:
- Never grants write, DB, or GPU permissions.
- Never persists hidden thoughts, KV-cache state, or raw tensors.
- Validates signatureId/policyId against existing KPARAM-04 registry (`atlas_kparam_registry_v1`).
- Gracefully probes :8122 (DSPy) and :8095 (NLP/OAK) with bounded timeouts; works cleanly when :8090 is stopped.
"""
from __future__ import annotations

import datetime
import hashlib
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Literal, Mapping, Sequence

# Reuse existing KPARAM-04 registry owner without duplicating signature/policy definitions.
_PYTHON_DIR = str(Path(__file__).resolve().parents[1])
if _PYTHON_DIR not in sys.path:
    sys.path.insert(0, _PYTHON_DIR)

import atlas_kparam_registry_v1 as _kparam  # noqa: E402

TargetAgentV1 = Literal["claude_code", "codex", "antigravity", "opencode"]
ALLOWED_TARGET_AGENTS_V1: frozenset[str] = frozenset(
    {"claude_code", "codex", "antigravity", "opencode"}
)

_FORBIDDEN_FIELDS_V1: frozenset[str] = frozenset(
    {"hiddenThoughts", "chainOfThought", "kv_cache", "kvCache", "tensor", "rawTensor"}
)

DSPY_DEFAULT_URL_V1 = "http://127.0.0.1:8122"
NLP_DEFAULT_URL_V1 = "http://127.0.0.1:8095"


def _canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _as_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _fetch_json(url: str, payload: Mapping[str, Any] | None = None, timeout_s: float = 5.0) -> tuple[int, dict[str, Any] | None]:
    data = json.dumps(dict(payload)).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                return int(resp.status), {"error": "MALFORMED_NON_OBJECT_JSON"}
            return int(resp.status), parsed
    except urllib.error.HTTPError as err:
        try:
            body = json.loads(err.read().decode("utf-8"))
            if not isinstance(body, dict):
                body = {"error": f"HTTP_{err.code}"}
        except Exception:
            body = {"error": f"HTTP_{err.code}"}
        return int(err.code), body
    except Exception as err:
        return 0, {"error": str(err)[:160]}


def _assert_no_forbidden_keys(obj: Any) -> None:
    if isinstance(obj, Mapping):
        for k, v in obj.items():
            if k in _FORBIDDEN_FIELDS_V1:
                raise ValueError(f"FORBIDDEN_HANDOFF_FIELD:{k}")
            _assert_no_forbidden_keys(v)
    elif isinstance(obj, (list, tuple)):
        for item in obj:
            _assert_no_forbidden_keys(item)


def build_dspy_agent_handoff_packet_v1(
    *,
    source_agent: TargetAgentV1,
    target_agent: TargetAgentV1,
    task_id: str,
    query: str,
    signature_id: str = "ace_grounded_recommendation",
    policy_id: str | None = None,
    evidence: Sequence[str] = (),
    patch_targets: Sequence[str] = (),
    safe_next_command: str = "",
    smoke_command: str = "",
    report_path: str = "",
    likely_cause: str = "",
    dspy_url: str = DSPY_DEFAULT_URL_V1,
    nlp_url: str = NLP_DEFAULT_URL_V1,
    probe_live_services: bool = True,
    include_nlp_analyze: bool = False,
    timeout_s: float = 5.0,
) -> dict[str, Any]:
    """Build a deterministic, SHA-256-sealed read-only DSPy handoff packet for MCP/A2A."""
    if source_agent not in ALLOWED_TARGET_AGENTS_V1:
        raise ValueError(f"INVALID_SOURCE_AGENT:{source_agent}")
    if target_agent not in ALLOWED_TARGET_AGENTS_V1:
        raise ValueError(f"INVALID_TARGET_AGENT:{target_agent}")
    if not task_id.strip():
        raise ValueError("TASK_ID_REQUIRED")
    if not query.strip():
        raise ValueError("QUERY_REQUIRED")

    binding = _kparam.resolve_signature_and_policy_v1(signature_id, policy_id)

    dspy_status: dict[str, Any] = {"probed": False, "reachable": False, "httpStatus": None, "packageVersions": None}
    nlp_status: dict[str, Any] = {"probed": False, "reachable": False, "intent": None, "domainCandidates": []}

    if probe_live_services:
        st_d, body_d = _fetch_json(f"{dspy_url.rstrip('/')}/health", timeout_s=timeout_s)
        d_obj = _as_dict(body_d)
        d_malformed = st_d == 200 and d_obj.get("error") == "MALFORMED_NON_OBJECT_JSON"
        dspy_status = {
            "probed": True,
            "reachable": st_d == 200 and not d_malformed,
            "httpStatus": st_d,
            "authority": None if d_malformed else d_obj.get("authority"),
            "packageVersions": None if d_malformed else d_obj.get("packageVersions"),
            **({"error": "MALFORMED_NON_OBJECT_JSON"} if d_malformed else {}),
        }
        st_n, body_n = _fetch_json(
            f"{nlp_url.rstrip('/')}/step1/query-intent",
            payload={"query": query.strip()[:512]},
            timeout_s=timeout_s,
        )
        n_obj = _as_dict(body_n)
        n_malformed = st_n == 200 and n_obj.get("error") == "MALFORMED_NON_OBJECT_JSON"
        n_ok = st_n == 200 and not n_malformed
        nlp_status = {
            "probed": True,
            "reachable": n_ok,
            "httpStatus": st_n,
            "intent": n_obj.get("intent") if n_ok else None,
            "domainCandidates": n_obj.get("domain_candidates", []) if (n_ok and isinstance(n_obj.get("domain_candidates"), list)) else [],
            **({"error": "MALFORMED_NON_OBJECT_JSON"} if n_malformed else {}),
        }
        if include_nlp_analyze:
            st_a, body_a = _fetch_json(
                f"{nlp_url.rstrip('/')}/analyze",
                payload={"text": query.strip()[:2000]},
                timeout_s=max(timeout_s, 15.0),
            )
            a_obj = _as_dict(body_a)
            a_malformed = st_a == 200 and a_obj.get("error") == "MALFORMED_NON_OBJECT_JSON"
            a_ok = st_a == 200 and not a_malformed
            nlp_status["analyze"] = {
                "httpStatus": st_a,
                "reachable": a_ok,
                "providerRevision": a_obj.get("provider_revision") if a_ok else None,
                "entityCount": len(a_obj.get("entities") or []) if (a_ok and isinstance(a_obj.get("entities"), list)) else 0,
                "conceptCount": len(a_obj.get("concepts") or []) if (a_ok and isinstance(a_obj.get("concepts"), list)) else 0,
                "relationshipCount": len(a_obj.get("relationships") or []) if (a_ok and isinstance(a_obj.get("relationships"), list)) else 0,
                "chunkCount": len(a_obj.get("chunks") or []) if (a_ok and isinstance(a_obj.get("chunks"), list)) else 0,
            }

    packet: dict[str, Any] = {
        "schema": "atlas.dspy-agent-handoff.v1",
        "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "sourceAgent": source_agent,
        "targetAgent": target_agent,
        "taskId": task_id.strip(),
        "query": query.strip(),
        "authority": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "grantsWritePermission": False,
        "grantsGpuPermission": False,
        "writesPerformed": False,
        "kparamBinding": {
            "signatureId": binding["signature"]["signatureId"],
            "signatureRevision": binding["signature"]["signatureRevision"],
            "ownerModule": binding["signature"]["ownerModule"],
            "policyId": binding["policy"]["policyId"],
            "policyRevision": binding["policy"]["policyRevision"],
            "bindingSha256": binding["bindingSha256"],
        },
        "dspyWorker": dspy_status,
        "nlpSidecar": nlp_status,
        "handoffContract": {
            "likely_cause": likely_cause.strip(),
            "evidence": [str(e) for e in evidence[:32]],
            "patch_targets": [str(p) for p in patch_targets[:32]],
            "safe_next_command": safe_next_command.strip(),
            "smoke_command": smoke_command.strip(),
            "report_path": report_path.strip(),
        },
    }
    _assert_no_forbidden_keys(packet)
    packet["handoffSha256"] = "sha256:" + hashlib.sha256(_canonical_json(packet).encode("utf-8")).hexdigest()
    return packet


def verify_dspy_agent_handoff_packet_v1(
    packet: Mapping[str, Any],
    *,
    expected_workspace_revision: str | None = None,
) -> dict[str, Any]:
    """Independently validate a received DSPy A2A handoff packet (fail-closed)."""
    if not isinstance(packet, Mapping):
        return {"ok": False, "errorCode": "INVALID_PACKET", "reason": "Packet must be a JSON object"}
    try:
        _assert_no_forbidden_keys(packet)
    except ValueError as err:
        return {"ok": False, "errorCode": str(err).split(":", 1)[0], "reason": str(err)}
    if packet.get("authority") != "PROPOSAL_ONLY" or any(
        bool(packet.get(k))
        for k in ("canonicalAuthority", "grantsWritePermission", "grantsGpuPermission", "writesPerformed")
    ):
        return {
            "ok": False,
            "errorCode": "PERMISSION_ESCALATION_REJECTED",
            "reason": "Handoff must stay PROPOSAL_ONLY with zero canonical/write/GPU/mutation flags",
        }
    stored_sha = packet.get("handoffSha256")
    if not isinstance(stored_sha, str) or not stored_sha.startswith("sha256:"):
        return {"ok": False, "errorCode": "MISSING_DIGEST", "reason": "handoffSha256 missing or malformed"}
    body = {k: v for k, v in packet.items() if k != "handoffSha256"}
    recomputed = "sha256:" + hashlib.sha256(_canonical_json(body).encode("utf-8")).hexdigest()
    if stored_sha != recomputed:
        return {"ok": False, "errorCode": "DIGEST_MISMATCH", "reason": "handoffSha256 does not match payload"}
    if expected_workspace_revision is not None:
        pkt_ws = packet.get("workspaceRevision")
        if pkt_ws != expected_workspace_revision:
            return {
                "ok": False,
                "errorCode": "STALE_WORKSPACE_REVISION",
                "reason": f"Expected {expected_workspace_revision}, got {pkt_ws!r}",
            }
    return {
        "ok": True,
        "status": "ACCEPTED_PROPOSAL_ONLY",
        "taskId": packet.get("taskId"),
        "handoffSha256": stored_sha,
    }


# MCP tool descriptor (compatible with TRACE :8788 / stdio MCP / OpenCode / Claude Code / Codex / Antigravity)
DSPY_HANDOFF_MCP_TOOL_DESCRIPTOR_V1: dict[str, Any] = {
    "name": "dspy_build_agent_handoff",
    "description": (
        "Build a read-only, SHA-256-sealed PROPOSAL_ONLY DSPy handoff packet for "
        "Claude Code, Codex, Antigravity, or OpenCode using KPARAM-04 signature/policy "
        "validation plus optional live :8122 (DSPy) and :8095 (NLP/OAK) probes."
    ),
    "inputSchema": {
        "type": "object",
        "additionalProperties": False,
        "required": ["source_agent", "target_agent", "task_id", "query"],
        "properties": {
            "source_agent": {"type": "string", "enum": sorted(ALLOWED_TARGET_AGENTS_V1)},
            "target_agent": {"type": "string", "enum": sorted(ALLOWED_TARGET_AGENTS_V1)},
            "task_id": {"type": "string", "minLength": 1},
            "query": {"type": "string", "minLength": 1},
            "signature_id": {"type": "string", "default": "ace_grounded_recommendation"},
            "policy_id": {"type": "string"},
            "evidence": {"type": "array", "items": {"type": "string"}, "maxItems": 32},
            "patch_targets": {"type": "array", "items": {"type": "string"}, "maxItems": 32},
            "safe_next_command": {"type": "string"},
            "smoke_command": {"type": "string"},
            "report_path": {"type": "string"},
            "likely_cause": {"type": "string"},
            "probe_live_services": {"type": "boolean", "default": True},
        },
    },
}


def main(argv: Sequence[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(description="Build a read-only DSPy agent handoff packet (MCP/CLI)")
    parser.add_argument("--source", required=True, choices=sorted(ALLOWED_TARGET_AGENTS_V1))
    parser.add_argument("--target", required=True, choices=sorted(ALLOWED_TARGET_AGENTS_V1))
    parser.add_argument("--task-id", required=True)
    parser.add_argument("--query", required=True)
    parser.add_argument("--signature-id", default="ace_grounded_recommendation")
    parser.add_argument("--policy-id", default=None)
    parser.add_argument("--no-probe", action="store_true")
    parser.add_argument("--include-nlp-analyze", action="store_true")
    parser.add_argument("--out", default=None)
    args = parser.parse_args(argv)

    pkt = build_dspy_agent_handoff_packet_v1(
        source_agent=args.source,
        target_agent=args.target,
        task_id=args.task_id,
        query=args.query,
        signature_id=args.signature_id,
        policy_id=args.policy_id,
        probe_live_services=not args.no_probe,
        include_nlp_analyze=args.include_nlp_analyze,
    )
    rendered = json.dumps(pkt, indent=2) + "\n"
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(rendered, encoding="utf-8")
    sys.stdout.write(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
