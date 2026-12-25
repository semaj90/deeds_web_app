from __future__ import annotations

import asyncio
from typing import Any, Mapping

from python.atlas_nlp_dspy_bridge_v1 import run_nlp_dspy_policy_ace_bridge_v1


def test_nlp_dspy_policy_ace_bridge_happy_path_and_approval_gate() -> None:
    source = b"CREATE INDEX idx_gin ON atlas_hyperedges USING GIN (member_tree_node_ids);\n"
    quote = "USING GIN (member_tree_node_ids)"
    start = source.index(quote.encode("utf-8"))
    end = start + len(quote.encode("utf-8"))
    captured_headers: list[dict[str, str]] = []

    async def fake_post(url: str, payload: Mapping[str, Any], headers: Mapping[str, str]) -> dict[str, Any]:
        captured_headers.append(dict(headers))
        if url.endswith("/ast/chunk"):
            return {"chunks": [{"startByte": start, "endByte": end}], "symbols": ["idx_gin"]}
        if url.endswith("/recommend"):
            return {
                "recommendation": "Use GIN index for array containment queries on member_tree_node_ids.",
                "byteSpan": {"startByte": start, "endByte": end},
                "exactQuote": quote,
                "symbolBinding": {"symbolId": "sym:idx_gin", "qualifiedName": "atlas_hyperedges.idx_gin"},
                "ontologyCuries": ["ATLASFEAT:database.postgresql.indexing.gin"],
            }
        raise AssertionError(f"Unexpected URL: {url}")

    # 1. Read-only PROPOSAL_ONLY packet with Layer-1 bearer header propagated to :8095
    pkt = asyncio.run(
        run_nlp_dspy_policy_ace_bridge_v1(
            task_id="DOCPIPE-07",
            query_text="GIN array containment",
            source_ref="drizzle/001.sql",
            source_revision="sha256:src1",
            workspace_revision="sha256:ws1",
            source_bytes=source,
            pfb1_taxonomy_mask_u64=1 << 0,
            nlp_operator_token="tok-123",
            post_json=fake_post,
        )
    )
    assert pkt["status"] == "PROPOSAL_ONLY"
    assert pkt["recommendation"] is not None
    assert pkt["maskNamespacesDisjoint"] is True
    assert pkt["canonicalAuthority"] is False
    assert pkt["writesPerformed"] is False
    assert captured_headers[0]["Authorization"] == "Bearer tok-123"

    # 2. Execution mutation without approval -> NEEDS_USER_APPROVAL
    gated = asyncio.run(
        run_nlp_dspy_policy_ace_bridge_v1(
            task_id="DOCPIPE-07",
            query_text="GIN array containment",
            source_ref="drizzle/001.sql",
            source_revision="sha256:src1",
            workspace_revision="sha256:ws1",
            source_bytes=source,
            requires_execution_mutation=True,
            approval_record_id=None,
            post_json=fake_post,
        )
    )
    assert gated["status"] == "NEEDS_USER_APPROVAL"
    assert gated["approvalOwnerTable"] == "workflow_approvals"


def test_nlp_dspy_policy_ace_bridge_blocks_bad_quote_and_abstains_when_dspy_down() -> None:
    source = b"SELECT 1;\n"

    async def bad_quote_post(url: str, payload: Mapping[str, Any], headers: Mapping[str, str]) -> dict[str, Any]:
        if url.endswith("/ast/chunk"):
            return {"chunks": []}
        return {
            "recommendation": "Hallucinated recommendation",
            "byteSpan": {"startByte": 0, "endByte": 8},
            "exactQuote": "NOT IN SOURCE",
        }

    blocked = asyncio.run(
        run_nlp_dspy_policy_ace_bridge_v1(
            task_id="T-BAD",
            query_text="test",
            source_ref="a.sql",
            source_revision="sha256:s",
            workspace_revision="sha256:w",
            source_bytes=source,
            post_json=bad_quote_post,
        )
    )
    assert blocked["status"] == "ADMISSION_BLOCKED"
    assert blocked["recommendation"] is None

    async def dspy_down_post(url: str, payload: Mapping[str, Any], headers: Mapping[str, str]) -> dict[str, Any]:
        if url.endswith("/ast/chunk"):
            return {"chunks": []}
        raise ConnectionError("DSPy :8122 refused")

    abstain = asyncio.run(
        run_nlp_dspy_policy_ace_bridge_v1(
            task_id="T-DOWN",
            query_text="test",
            source_ref="a.sql",
            source_revision="sha256:s",
            workspace_revision="sha256:w",
            source_bytes=source,
            post_json=dspy_down_post,
        )
    )
    assert abstain["status"] == "ABSTAIN_DSPY_UNREACHABLE"
    assert abstain["writesPerformed"] is False

    # Rec 4: HTTP 200 with non-empty `error` field must fail closed, never look like valid empty facts
    async def http200_error_post(url: str, payload: Mapping[str, Any], headers: Mapping[str, str]) -> dict[str, Any]:
        return {"facts": [], "error": "Connection error to llama-server :8090"}

    err_pkt = asyncio.run(
        run_nlp_dspy_policy_ace_bridge_v1(
            task_id="T-ERR200",
            query_text="test",
            source_ref="a.sql",
            source_revision="sha256:s",
            workspace_revision="sha256:w",
            source_bytes=source,
            post_json=http200_error_post,
        )
    )
    assert err_pkt["status"] == "ABSTAIN_NLP_EXTRACTION_ERROR"
    assert err_pkt["writesPerformed"] is False
