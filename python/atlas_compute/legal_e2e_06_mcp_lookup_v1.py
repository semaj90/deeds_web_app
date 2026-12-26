#!/usr/bin/env python3
"""LEGAL-E2E-06: Read-Only TRACE MCP Lookup Step with Typed Rejections.

Builds a bounded ACE context envelope strictly through an injected/read-only
TRACE MCP tool caller, records every `toolCallId` and result digest, validates
against `.okf/schemas/ace-context-envelope-v1.schema.json`, and returns a typed
rejection (`TOOL_CALL_FAILED` | `SCHEMA_VALIDATION_FAILED` | `FORBIDDEN_WRITE_TOOL`)
instead of silently falling back to raw search results.

Zero database writes; `canonicalAuthority: false`.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

import jsonschema

REPO_ROOT = Path(__file__).resolve().parents[2]
ENVELOPE_SCHEMA_PATH = REPO_ROOT / ".okf" / "schemas" / "ace-context-envelope-v1.schema.json"

ALLOWED_READONLY_TRACE_TOOLS_V1 = frozenset({
    "build_agentic_rag_context",
    "find_source_refs",
    "find_feature",
    "find_dependencies",
    "lookup_task_packets",
})


def _sha256_obj(obj: Any) -> str:
    raw = json.dumps(obj, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return f"sha256:{hashlib.sha256(raw).hexdigest()}"


def run_legal_e2e_06_mcp_lookup_step_v1(
    *,
    tool_calls: Sequence[Mapping[str, Any]],
    call_tool_fn: Callable[[str, Mapping[str, Any]], Mapping[str, Any]],
    envelope_schema: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute read-only TRACE MCP lookups, record tool-call IDs, and fail closed on error."""
    schema = dict(envelope_schema) if envelope_schema is not None else json.loads(
        ENVELOPE_SCHEMA_PATH.read_text(encoding="utf-8")
    )
    recorded_calls: list[dict[str, Any]] = []
    admitted_envelopes: list[dict[str, Any]] = []

    for req in tool_calls:
        call_id = str(req.get("toolCallId") or "").strip()
        tool_name = str(req.get("toolName") or "").strip()
        args = req.get("arguments") or {}

        if not call_id or not tool_name:
            return {
                "schema": "atlas.legal-e2e-06-mcp-lookup.v1",
                "status": "TYPED_REJECTION",
                "rejectionCode": "INVALID_TOOL_REQUEST",
                "rejectionDetail": "toolCallId and toolName are required",
                "fallbackToRawSearchUsed": False,
                "recordedCalls": recorded_calls,
                "admittedEnvelopes": [],
                "canonicalAuthority": False,
            }

        if tool_name not in ALLOWED_READONLY_TRACE_TOOLS_V1:
            recorded_calls.append({"toolCallId": call_id, "toolName": tool_name, "status": "REJECTED_NOT_READONLY"})
            return {
                "schema": "atlas.legal-e2e-06-mcp-lookup.v1",
                "status": "TYPED_REJECTION",
                "rejectionCode": "FORBIDDEN_WRITE_OR_UNKNOWN_TOOL",
                "rejectionDetail": tool_name,
                "fallbackToRawSearchUsed": False,
                "recordedCalls": recorded_calls,
                "admittedEnvelopes": [],
                "canonicalAuthority": False,
            }

        try:
            result = call_tool_fn(tool_name, args)
        except Exception as exc:  # noqa: BLE001
            recorded_calls.append({
                "toolCallId": call_id,
                "toolName": tool_name,
                "status": "TOOL_ERROR",
                "error": f"{type(exc).__name__}: {exc}",
            })
            return {
                "schema": "atlas.legal-e2e-06-mcp-lookup.v1",
                "status": "TYPED_REJECTION",
                "rejectionCode": "TOOL_CALL_FAILED",
                "rejectionDetail": f"{type(exc).__name__}: {exc}",
                "fallbackToRawSearchUsed": False,
                "recordedCalls": recorded_calls,
                "admittedEnvelopes": [],
                "canonicalAuthority": False,
            }

        if not isinstance(result, Mapping):
            recorded_calls.append({"toolCallId": call_id, "toolName": tool_name, "status": "SCHEMA_ERROR"})
            return {
                "schema": "atlas.legal-e2e-06-mcp-lookup.v1",
                "status": "TYPED_REJECTION",
                "rejectionCode": "SCHEMA_VALIDATION_FAILED",
                "rejectionDetail": "MCP tool response must be a JSON object",
                "fallbackToRawSearchUsed": False,
                "recordedCalls": recorded_calls,
                "admittedEnvelopes": [],
                "canonicalAuthority": False,
            }

        try:
            jsonschema.validate(instance=dict(result), schema=schema)
        except jsonschema.ValidationError as exc:
            recorded_calls.append({
                "toolCallId": call_id,
                "toolName": tool_name,
                "status": "SCHEMA_ERROR",
                "resultSha256": _sha256_obj(dict(result)),
            })
            return {
                "schema": "atlas.legal-e2e-06-mcp-lookup.v1",
                "status": "TYPED_REJECTION",
                "rejectionCode": "SCHEMA_VALIDATION_FAILED",
                "rejectionDetail": exc.message,
                "fallbackToRawSearchUsed": False,
                "recordedCalls": recorded_calls,
                "admittedEnvelopes": [],
                "canonicalAuthority": False,
            }

        recorded_calls.append({
            "toolCallId": call_id,
            "toolName": tool_name,
            "status": "ADMITTED",
            "resultSha256": _sha256_obj(dict(result)),
        })
        admitted_envelopes.append(dict(result))

    return {
        "schema": "atlas.legal-e2e-06-mcp-lookup.v1",
        "status": "ADMITTED_CONTEXT_READY",
        "rejectionCode": None,
        "rejectionDetail": None,
        "fallbackToRawSearchUsed": False,
        "recordedCalls": recorded_calls,
        "admittedEnvelopes": admitted_envelopes,
        "canonicalAuthority": False,
    }
