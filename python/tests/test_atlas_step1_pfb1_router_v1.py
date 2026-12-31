"""Tests for :8095 CPU NLP sidecar /step1/pack-pfb1 router."""

from __future__ import annotations

import hashlib
from pathlib import Path

from python.atlas_graph_runtime.packed_feature_block_v1 import (
    decode_packed_feature_block_v1,
    unpack_nibble_v1,
)
from python.atlas_step1_pfb1_router_v1 import (
    QueryIntentRequest,
    Step1PackItem,
    Step1PackRequest,
    pack_step1_pfb1,
    pack_step1_pfb1_binary,
    propose_query_intent,
    _obo_query_proposal_v1,
    router as step1_pfb1_router,
)


def test_step1_pack_pfb1_endpoint_roundtrip():
    routes = {r.path for r in step1_pfb1_router.routes}
    assert "/step1/pack-pfb1" in routes

    req = Step1PackRequest(
        workspace_revision="74ac7d8983e",
        feature_map_revision=1,
        items=[
            Step1PackItem(source_ref="src/a.ts", symbol_name="foo", score=1.0, active=True),
            Step1PackItem(source_ref="src/b.cu", symbol_name="bar", score=0.5, active=False),
            Step1PackItem(source_ref="src/c.py", symbol_name="baz", score=0.0, active=True),
        ],
    )
    body = pack_step1_pfb1(req)
    assert body["canonical_authority"] is False
    assert body["writes_performed"] is False
    assert body["lod_tiers"] == ["LOD_1_5", "LOD_6_14", "LOD_15_20"]

    decoded = decode_packed_feature_block_v1(bytes.fromhex(body["pfb1_hex"]), expected_feature_map_rev=1)
    assert decoded.logical_bit_count == 3
    assert decoded.nibble_count == 3
    assert unpack_nibble_v1(decoded.nibble_bytes, 0, 3) == 15
    assert unpack_nibble_v1(decoded.nibble_bytes, 1, 3) == 8
    assert unpack_nibble_v1(decoded.nibble_bytes, 2, 3) == 0


def test_step1_pack_pfb1_binary_halves_hex_payload_and_preserves_parity():
    routes = {r.path for r in step1_pfb1_router.routes}
    assert "/step1/pack-pfb1-binary" in routes

    req = Step1PackRequest(
        workspace_revision="74ac7d8983e",
        feature_map_revision=1,
        items=[
            Step1PackItem(source_ref="src/a.ts", symbol_name="foo", score=1.0, active=True),
            Step1PackItem(source_ref="src/b.cu", symbol_name="bar", score=0.5, active=False),
            Step1PackItem(source_ref="src/c.py", symbol_name="baz", score=0.0, active=True),
        ],
    )
    json_body = pack_step1_pfb1(req)
    bin_resp = pack_step1_pfb1_binary(req)
    assert bin_resp.media_type == "application/octet-stream"
    assert len(bin_resp.body) * 2 == len(json_body["pfb1_hex"])
    assert bin_resp.body == bytes.fromhex(json_body["pfb1_hex"])
    assert bin_resp.headers["x-pfb1-sha256"] == json_body["pfb1_sha256"]
    assert bin_resp.headers["x-canonical-authority"] == "false"
    assert bin_resp.headers["x-writes-performed"] == "false"

    decoded = decode_packed_feature_block_v1(bin_resp.body, expected_feature_map_rev=1)
    assert decoded.logical_bit_count == 3
    assert decoded.nibble_count == 3


def test_step1_query_intent_proposal(monkeypatch):
    ontology_root = Path(__file__).resolve().parents[2] / '.okf' / 'ontologies'
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_ROOT', str(ontology_root))
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_FILE', 'atlas-domain-and-language-terms-v1.obo')
    routes = {r.path for r in step1_pfb1_router.routes}
    assert "/step1/query-intent" in routes

    res = propose_query_intent(QueryIntentRequest(query="Find CUDA functions that launch kernels"))
    assert res["canonical_authority"] is False
    assert res["writes_performed"] is False
    assert res["intent"] == "code_retrieval"
    assert res["domain_candidates"][0]["concept_id"] == "ATLASLANG:cuda_cpp"
    assert res["domain_candidates"][0]["authority"] == "PROPOSAL_ONLY"
    assert res["obo_taxonomy_proposal"]["status"] == "PROPOSED"
    assert res["obo_taxonomy_proposal"]["canonicalAuthority"] is False
    assert res["obo_taxonomy_proposal"]["advisoryOnly"] is True
    assert res["symbol_filters"]["kinds"] == ["function"]
    assert "CALLS" in res["symbol_filters"]["operations"]
    assert "stage1_kv" in res


def test_step1_query_intent_attaches_stage1_kv(monkeypatch):
    ontology_root = Path(__file__).resolve().parents[2] / '.okf' / 'ontologies'
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_ROOT', str(ontology_root))
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_FILE', 'atlas-domain-and-language-terms-v1.obo')
    res = propose_query_intent(
        QueryIntentRequest(
            query="TURBOVEC_UNAVAILABLE 503 port 8793 fuseSearchRuntimeCandidates LMUnsupportedFeatureError ATLASALG:bm25"
        )
    )
    kv = res["stage1_kv"]
    assert kv["curies"] == ["ATLASALG:bm25"]
    assert kv["crosswalkDomains"] == ["ATLASDOM:retrieval"]
    assert kv["errorCodes"] == ["TURBOVEC_UNAVAILABLE"]
    assert kv["portsOrStatuses"] == ["503", "8793"]
    assert kv["symbols"] == ["LMUnsupportedFeatureError", "fuseSearchRuntimeCandidates"]
    assert res["canonical_authority"] is False
    assert res["writes_performed"] is False


def test_step1_obo_proposal_fails_closed_when_ontology_is_missing(monkeypatch):
    monkeypatch.setenv("ATLAS_OAKLIB_ONTOLOGY_ROOT", ".tmp/nonexistent-obo-root")
    result = _obo_query_proposal_v1("qdrant retrieval")
    assert result["status"] == "UNAVAILABLE"
    assert result["canonicalAuthority"] is False
    assert result["advisoryOnly"] is True


def test_step1_configured_resource_tracks_exact_bytes_after_same_path_rewrite(tmp_path, monkeypatch):
    path = tmp_path / 'custom.obo'
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_ROOT', str(tmp_path))
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_FILE', path.name)
    path.write_text('format-version: 1.2\n\n[Term]\nid: ATLAS:one\nname: alphaengine\n', encoding='utf-8')
    first = _obo_query_proposal_v1('alphaengine')
    assert first['matchedTermIds'] == ['ATLAS:one']
    assert first['ontologyRevision'] == 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest()
    path.write_text('format-version: 1.2\n\n[Term]\nid: ATLAS:two\nname: betaengine\n', encoding='utf-8')
    second = _obo_query_proposal_v1('betaengine')
    assert second['matchedTermIds'] == ['ATLAS:two']
    assert second['ontologyRevision'] == 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest()
    assert second['ontologyRevision'] != first['ontologyRevision']


def test_step1_rejects_import_and_path_escape(tmp_path, monkeypatch):
    root = tmp_path / 'root'
    root.mkdir()
    path = root / 'unsafe.obo'
    path.write_text('format-version: 1.2\nimport: https://example.org/remote.obo\n', encoding='utf-8')
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_ROOT', str(root))
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_FILE', path.name)
    assert _obo_query_proposal_v1('anything')['reason'] == 'OAKLIB_SOURCE_INVALID'
    (tmp_path / 'outside.obo').write_text('format-version: 1.2\n', encoding='utf-8')
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_FILE', '../outside.obo')
    assert _obo_query_proposal_v1('anything')['reason'] == 'OAKLIB_SOURCE_INVALID'


def test_step1_rejects_invalid_utf8_and_unconfigured_source(tmp_path, monkeypatch):
    path = tmp_path / 'invalid.obo'
    path.write_bytes(b'format-version: 1.2\n\xff')
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_ROOT', str(tmp_path))
    monkeypatch.setenv('ATLAS_OAKLIB_ONTOLOGY_FILE', path.name)
    assert _obo_query_proposal_v1('anything')['reason'] == 'OAKLIB_SOURCE_INVALID'
    monkeypatch.delenv('ATLAS_OAKLIB_ONTOLOGY_FILE')
    assert _obo_query_proposal_v1('anything')['reason'] == 'OAKLIB_SOURCE_NOT_CONFIGURED'
