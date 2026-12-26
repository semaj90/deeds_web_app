from __future__ import annotations

import pytest

from atlas_compute.dspy_agent_handoff_v1 import (
    DSPY_HANDOFF_MCP_TOOL_DESCRIPTOR_V1,
    build_dspy_agent_handoff_packet_v1,
)


def test_handoff_packet_contract_and_authority_bounds() -> None:
    pkt = build_dspy_agent_handoff_packet_v1(
        source_agent="antigravity",
        target_agent="claude_code",
        task_id="KPARAM-05",
        query="Verify :8095 NLP enrichment contract",
        signature_id="ace_grounded_recommendation",
        evidence=[".tmp/review/kparam05-live-8095-enrichment-audit-v1.json"],
        patch_targets=["scripts/atlas/ensure-valkey-hot-vector-index.mjs"],
        safe_next_command="curl.exe -fsS http://127.0.0.1:8095/oak/health",
        smoke_command="py -3.13 -m pytest -q python/tests/test_dspy_agent_handoff_v1.py",
        report_path=".tmp/review/kparam05-live-8095-enrichment-audit-v1.json",
        likely_cause="Cross-agent handoff requested with KPARAM-04 binding.",
        probe_live_services=False,
    )
    assert pkt["schema"] == "atlas.dspy-agent-handoff.v1"
    assert pkt["authority"] == "PROPOSAL_ONLY"
    assert pkt["canonicalAuthority"] is False
    assert pkt["grantsWritePermission"] is False
    assert pkt["grantsGpuPermission"] is False
    assert pkt["writesPerformed"] is False
    assert pkt["handoffSha256"].startswith("sha256:")
    assert pkt["kparamBinding"]["signatureId"] == "ace_grounded_recommendation"
    assert pkt["kparamBinding"]["policyId"] == "read_only_proposal_v1"
    assert DSPY_HANDOFF_MCP_TOOL_DESCRIPTOR_V1["name"] == "dspy_build_agent_handoff"


def test_handoff_rejects_invalid_agent_and_unknown_signature() -> None:
    with pytest.raises(ValueError, match="INVALID_TARGET_AGENT"):
        build_dspy_agent_handoff_packet_v1(
            source_agent="antigravity",
            target_agent="unknown_bot",  # type: ignore[arg-type]
            task_id="T1",
            query="q",
            probe_live_services=False,
        )
    with pytest.raises(ValueError, match="KPARAM_UNKNOWN_SIGNATURE_ID"):
        build_dspy_agent_handoff_packet_v1(
            source_agent="codex",
            target_agent="opencode",
            task_id="T1",
            query="q",
            signature_id="not_a_real_signature",
            probe_live_services=False,
        )


def test_handoff_rejects_nested_forbidden_field_and_detects_tampering() -> None:
    import hashlib
    import json
    from atlas_compute.dspy_agent_handoff_v1 import _assert_no_forbidden_keys, _canonical_json

    with pytest.raises(ValueError, match="FORBIDDEN_HANDOFF_FIELD:kv_cache"):
        _assert_no_forbidden_keys({"outer": [{"inner": {"kv_cache": "secret"}}]})

    with pytest.raises(ValueError, match="FORBIDDEN_HANDOFF_FIELD:hiddenThoughts"):
        _assert_no_forbidden_keys({"items": ["ok", {"hiddenThoughts": "trace"}]})

    pkt = build_dspy_agent_handoff_packet_v1(
        source_agent="antigravity",
        target_agent="codex",
        task_id="T2",
        query="verify digest integrity",
        probe_live_services=False,
    )
    expected_sha = pkt["handoffSha256"]
    body = {k: v for k, v in pkt.items() if k != "handoffSha256"}
    assert "sha256:" + hashlib.sha256(_canonical_json(body).encode("utf-8")).hexdigest() == expected_sha

    tampered = dict(body, query="tampered query")
    assert "sha256:" + hashlib.sha256(_canonical_json(tampered).encode("utf-8")).hexdigest() != expected_sha


def test_handoff_degrades_cleanly_when_dspy_and_nlp_unreachable() -> None:
    # Port 1 is guaranteed closed/refused on loopback without stalling.
    pkt = build_dspy_agent_handoff_packet_v1(
        source_agent="opencode",
        target_agent="antigravity",
        task_id="T3",
        query="degraded probe",
        dspy_url="http://127.0.0.1:1",
        nlp_url="http://127.0.0.1:1",
        probe_live_services=True,
        timeout_s=0.5,
    )
    assert pkt["dspyWorker"]["probed"] is True
    assert pkt["dspyWorker"]["reachable"] is False
    assert pkt["nlpSidecar"]["probed"] is True
    assert pkt["nlpSidecar"]["reachable"] is False
    assert pkt["grantsWritePermission"] is False
    assert pkt["grantsGpuPermission"] is False
    assert pkt["canonicalAuthority"] is False

