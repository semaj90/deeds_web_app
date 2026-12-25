from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler, HTTPServer
import threading
import pytest

from python.atlas_semantic_policy_v1 import (
    evaluate_semantic_admission_policy_v1,
    verify_utf8_byte_span_v1,
)
from python.atlas_graph_runtime.dspy_predict_ace_recommender_v1 import (
    CANONICAL_DSPY_SIGNATURES_V1,
)


def test_semantic_policy_verifies_exact_utf8_span_and_blocks_eg1_and_cycles() -> None:
    source = "CREATE INDEX idx_gin ON atlas_hyperedges USING GIN (member_tree_node_ids);\n".encode("utf-8")
    quote = "USING GIN (member_tree_node_ids)"
    start = source.index(quote.encode("utf-8"))
    end = start + len(quote.encode("utf-8"))

    # 1. Valid read-only PROPOSAL_ONLY
    ok = evaluate_semantic_admission_policy_v1(
        {
            "sourceRevision": "sha256:abc123",
            "workspaceRevision": "sha256:ws456",
            "representationId": "semantic_768_eg2_trt_rtx_v1",
            "presenceMask13dUint16": 0x0111,
            "pfb1TaxonomyMaskUint64": 1 << 21,
            "byteSpan": {"startByte": start, "endByte": end},
            "exactQuote": quote,
            "symbolBinding": {"symbolId": "sym:gin:1", "qualifiedName": "atlas_hyperedges.idx_gin"},
            "ontologyCuries": ["ATLASFEAT:database.postgresql.indexing.gin", "ATLASDOM:database.postgresql"],
            "dagHasCycle": False,
        },
        source_bytes=source,
        require_symbol_binding=True,
        require_ontology_curies=True,
    )
    assert ok["verdict"] == "PROPOSAL_ONLY"
    assert ok["reasons"] == []
    assert ok["spanVerification"]["ok"] is True
    assert ok["canonicalAuthority"] is False
    assert ok["writesPerformed"] is False

    # 2. Execution mutation without workflow_approvals record -> NEEDS_USER_APPROVAL
    gated = evaluate_semantic_admission_policy_v1(
        {
            "sourceRevision": "sha256:abc123",
            "workspaceRevision": "sha256:ws456",
            "representationId": "semantic_768_eg2_trt_rtx_v1",
            "byteSpan": {"startByte": start, "endByte": end},
            "exactQuote": quote,
        },
        source_bytes=source,
        requires_execution_mutation=True,
        approval_record_id=None,
    )
    assert gated["verdict"] == "NEEDS_USER_APPROVAL"
    assert gated["approvalOwnerTable"] == "workflow_approvals"

    # 3. Refuses legacy EG1, invalid CURIE, quote mismatch, and DAG cycles
    blocked = evaluate_semantic_admission_policy_v1(
        {
            "sourceRevision": "sha256:abc123",
            "workspaceRevision": "sha256:ws456",
            "representationId": "semantic_768_eg1_ollama_v1",
            "presenceMask13dUint16": 0xFFFF,
            "byteSpan": {"startByte": start, "endByte": end},
            "exactQuote": "WRONG QUOTE",
            "ontologyCuries": ["FAKEPREFIX:bad"],
            "dagHasCycle": True,
        },
        source_bytes=source,
    )
    assert blocked["verdict"] == "ADMISSION_BLOCKED"
    joined = " ".join(blocked["reasons"])
    assert "UNQUALIFIED_REPRESENTATION" in joined
    assert "INVALID_13D_PRESENCE_MASK" in joined
    assert "BYTE_SPAN_QUOTE_MISMATCH" in joined
    assert "INVALID_ONTOLOGY_CURIES" in joined
    assert "ONTOLOGY_DAG_CYCLE_QUARANTINED" in joined

    # 4. UTF-8 multi-byte split guard
    utf8_src = "αβγ".encode("utf-8")
    split_res = verify_utf8_byte_span_v1(utf8_src, 0, 1)
    assert split_res["ok"] is False
    assert split_res["reason"] == "BYTE_SPAN_SPLITS_UTF8_CODEPOINT"


def test_canonical_dspy_signature_registry_has_all_11_typed_signatures() -> None:
    expected = {
        "ExtractGroundedFacts",
        "ClassifyFeatureLabel",
        "ResolveCanonicalSymbol",
        "ProposeOntologyTuple",
        "ClassifyTaskDomain",
        "PredictHMMObservation",
        "RecommendTopKActions",
        "BuildACEPacket",
        "ValidateOpenSpecSummary",
        "RequestUserDecision",
        "ExplainAbstention",
    }
    assert set(CANONICAL_DSPY_SIGNATURES_V1.keys()) == expected


def test_nlp_sidecar_live_llama_model_discovery_and_bearer_auth(monkeypatch: pytest.MonkeyPatch) -> None:
    import python.miniforge_nlp_sidecar_v2 as v2

    class _Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            if self.path == "/v1/models":
                body = json.dumps({"data": [{"id": "ornith-1.5-9b"}]}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_response(404)
            self.end_headers()

        def log_message(self, *_args):  # noqa: D401
            return

    server = HTTPServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        monkeypatch.setenv("LANGEXTRACT_BASE_URL", f"http://127.0.0.1:{port}/v1")
        monkeypatch.setenv("LANGEXTRACT_MODEL_ID", "gemma4-stale-env")
        monkeypatch.setenv("ATLAS_NLP_LIVE_MODEL_DISCOVERY", "1")
        probe = v2._probe_live_llama_server_model_v1()
        assert probe["status"] == "LIVE_DISCOVERED"
        assert probe["liveModelId"] == "ornith-1.5-9b"
        assert probe["configuredModelEnv"] == "gemma4-stale-env"
        assert v2._resolve_active_llama_model_id_v1() == "ornith-1.5-9b"

        # Layer-1 HTTP bearer auth middleware + /health test (without starlette/httpx 0.28 TestClient bug)
        import asyncio
        import httpx

        monkeypatch.setenv("ATLAS_NLP_OPERATOR_TOKEN", "secret-test-token")

        async def _exercise_asgi() -> tuple[dict, int, dict, int]:
            transport = httpx.ASGITransport(app=v2.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
                h = await client.get("/health")
                assert h.status_code == 200
                r_unauth = await client.post("/classify", json={"text": "hello"})
                r_auth = await client.get("/capabilities", headers={"Authorization": "Bearer secret-test-token"})
                return h.json(), r_unauth.status_code, r_unauth.json(), r_auth.status_code

        hjson, unauth_status, unauth_body, auth_status = asyncio.run(_exercise_asgi())
        assert hjson["model"] == "ornith-1.5-9b"
        assert hjson["configuredModelEnv"] == "gemma4-stale-env"
        assert hjson["authMiddlewareConfigured"] is True
        assert unauth_status == 401
        assert unauth_body["error"] == "NLP_SIDECAR_UNAUTHORIZED"
        assert auth_status == 200
    finally:
        server.shutdown()
        server.server_close()
