from __future__ import annotations

import hashlib
import json

from python.atlas_compute.legal_e2e_06_mcp_lookup_v1 import run_legal_e2e_06_mcp_lookup_step_v1


def _make_valid_env(source_ref: str = "src/lib/evidence.ts#L1-L20") -> dict:
    body = {
        "schema": "atlas.ace-context-envelope.v1",
        "sourceRef": source_ref,
        "ConceptID": "ATLASDOM:database.postgresql",
        "ConfidenceScore": 0.91,
        "ContextBlob": "Verified evidence card from read-only TRACE MCP tool.",
        "canonicalAuthority": False,
    }
    raw = json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")
    body["checksum"] = f"sha256:{hashlib.sha256(raw).hexdigest()}"
    return body


def test_legal_e2e_06_records_tool_call_ids_and_admits_valid_envelope() -> None:
    res = run_legal_e2e_06_mcp_lookup_step_v1(
        tool_calls=[{"toolCallId": "tc-001", "toolName": "build_agentic_rag_context", "arguments": {"query": "evidence"}}],
        call_tool_fn=lambda _name, _args: _make_valid_env(),
    )
    assert res["status"] == "ADMITTED_CONTEXT_READY"
    assert res["fallbackToRawSearchUsed"] is False
    assert res["recordedCalls"][0]["toolCallId"] == "tc-001"
    assert res["recordedCalls"][0]["status"] == "ADMITTED"
    assert len(res["admittedEnvelopes"]) == 1


def test_legal_e2e_06_typed_rejections_without_raw_fallback() -> None:
    # 1. Tool call exception -> TOOL_CALL_FAILED
    def _boom(_name: str, _args: dict) -> dict:
        raise RuntimeError("MCP_TIMEOUT")

    r_err = run_legal_e2e_06_mcp_lookup_step_v1(
        tool_calls=[{"toolCallId": "tc-err", "toolName": "find_source_refs", "arguments": {}}],
        call_tool_fn=_boom,
    )
    assert r_err["status"] == "TYPED_REJECTION"
    assert r_err["rejectionCode"] == "TOOL_CALL_FAILED"
    assert r_err["fallbackToRawSearchUsed"] is False
    assert r_err["admittedEnvelopes"] == []

    # 2. Schema failure (missing ConfidenceScore) -> SCHEMA_VALIDATION_FAILED
    bad_env = _make_valid_env()
    del bad_env["ConfidenceScore"]
    r_schema = run_legal_e2e_06_mcp_lookup_step_v1(
        tool_calls=[{"toolCallId": "tc-schema", "toolName": "build_agentic_rag_context", "arguments": {}}],
        call_tool_fn=lambda _n, _a: bad_env,
    )
    assert r_schema["status"] == "TYPED_REJECTION"
    assert r_schema["rejectionCode"] == "SCHEMA_VALIDATION_FAILED"
    assert r_schema["fallbackToRawSearchUsed"] is False

    # 3. Non-read-only tool -> FORBIDDEN_WRITE_OR_UNKNOWN_TOOL
    r_write = run_legal_e2e_06_mcp_lookup_step_v1(
        tool_calls=[{"toolCallId": "tc-write", "toolName": "mutate_database", "arguments": {}}],
        call_tool_fn=lambda _n, _a: _make_valid_env(),
    )
    assert r_write["status"] == "TYPED_REJECTION"
    assert r_write["rejectionCode"] == "FORBIDDEN_WRITE_OR_UNKNOWN_TOOL"
    assert r_write["fallbackToRawSearchUsed"] is False
