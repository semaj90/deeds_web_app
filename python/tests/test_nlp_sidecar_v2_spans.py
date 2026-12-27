import asyncio
import hashlib
import pytest
import httpx

from pydantic import ValidationError

import python.miniforge_nlp_sidecar as legacy
from python.miniforge_nlp_sidecar import AstChunkRequest, AstEvidenceChunk, _ast_evidence
from python.miniforge_nlp_sidecar_v2 import (
    AstEvidenceChunkV2,
    _cst_concrete_token_spans_v1,
    _index_syntax_nodes,
    _native_ast_evidence,
    _span_matches_original,
    app as provenance_v2_app,
    build_ast_chunk_provenance_bindings_v1,
)


def test_crlf_span_accepts_exact_original_bytes_before_lf_fallback():
    source = b'#include <node_api.h>\r\n'

    assert _span_matches_original(
        source,
        0,
        len(source),
        content_bytes=source,
        reported_start_line=None,
        reported_end_line=None,
        allow_lf_normalized_content=True,
    )


def test_crlf_span_accepts_lf_normalized_chunker_content():
    source = b'#include <node_api.h>\r\n'

    assert _span_matches_original(
        source,
        0,
        len(source),
        content_bytes=b'#include <node_api.h>\n',
        reported_start_line=None,
        reported_end_line=None,
        allow_lf_normalized_content=True,
    )


def test_crlf_span_still_rejects_nonmatching_content():
    source = b'#include <node_api.h>\r\n'

    assert not _span_matches_original(
        source,
        0,
        len(source),
        content_bytes=b'#include <other.h>\n',
        reported_start_line=None,
        reported_end_line=None,
        allow_lf_normalized_content=True,
    )


def test_terminal_newline_accepts_chunker_exclusive_end_line_convention():
    source = b"version: 1\nlanguage: yaml\n"

    assert _span_matches_original(
        source,
        0,
        len(source),
        content_bytes=source,
        reported_start_line=1,
        reported_end_line=3,
    )


def test_terminal_newline_line_convention_still_requires_exact_bytes():
    source = b"version: 1\nlanguage: yaml\n"

    assert not _span_matches_original(
        source,
        0,
        len(source),
        content_bytes=b"version: 1\nlanguage: bad\n",
        reported_start_line=1,
        reported_end_line=3,
    )


def test_terminal_newline_line_convention_does_not_apply_to_interior_spans():
    source = b"first: 1\nsecond: 2\n"
    end = len(b"first: 1\n")

    assert not _span_matches_original(
        source,
        0,
        end,
        content_bytes=source[:end],
        reported_start_line=1,
        reported_end_line=2,
    )


def test_matching_terminal_newline_end_line_remains_valid():
    source = b"version: 1\nlanguage: yaml\n"

    assert _span_matches_original(
        source,
        0,
        len(source),
        content_bytes=source,
        reported_start_line=1,
        reported_end_line=2,
    )


def test_yaml_chunker_terminal_newline_fixture_is_clean_and_span_exact():
    source = "version: 1\nlanguage: yaml\n"
    source_bytes = source.encode("utf-8")
    revision = "sha256:" + hashlib.sha256(source_bytes).hexdigest()

    result = _native_ast_evidence(
        AstChunkRequest(
            source=source,
            language="yaml",
            filePath="config.yaml",
            sourceRevision=revision,
        )
    )

    assert result.syntax_status == "CLEAN"
    assert result.scan_completeness == "COMPLETE"
    assert result.chunks
    for chunk in result.chunks:
        span = source_bytes[chunk.start_byte:chunk.end_byte]
        assert span
        span.decode("utf-8")


def test_ast_evidence_echoes_request_source_and_workspace_provenance():
    source = "version: 1\nlanguage: yaml\n"
    revision = "sha256:" + hashlib.sha256(source.encode("utf-8")).hexdigest()
    request = AstChunkRequest(
        source=source,
        language="yaml",
        filePath="docs/config.yaml",
        sourceRef="repo:root/docs/config.yaml",
        sourceRevision=revision,
        workspaceRevision="sha256:" + ("a" * 64),
    )

    result = _ast_evidence(request)

    assert result.file_path == "docs/config.yaml"
    assert result.source_ref == "repo:root/docs/config.yaml"
    assert result.source_revision == revision
    assert result.workspace_revision == "sha256:" + ("a" * 64)


def test_ast_evidence_does_not_invent_missing_source_binding_fields():
    source = "version: 1\nlanguage: yaml\n"
    revision = "sha256:" + hashlib.sha256(source.encode("utf-8")).hexdigest()

    result = _ast_evidence(AstChunkRequest(
        source=source,
        language="yaml",
        filePath="docs/config.yaml",
        sourceRevision=revision,
    ))

    assert result.source_ref is None
    assert result.workspace_revision is None


def test_ast_chunk_http_response_echoes_source_ref_and_revision_bindings():
    source = "def retry_job():\n    return True\n"
    revision = "sha256:" + hashlib.sha256(source.encode("utf-8")).hexdigest()
    source_ref = "fixture://ast-response-contract/retry.py"
    workspace_revision = "sha256:" + ("b" * 64)

    async def post_ast_chunk():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=provenance_v2_app),
            base_url="http://testserver",
        ) as client:
            return await client.post("/ast/chunk", json={
                "source": source,
                "language": "python",
                "filePath": "retry.py",
                "sourceRef": source_ref,
                "sourceRevision": revision,
                "workspaceRevision": workspace_revision,
            })

    response = asyncio.run(post_ast_chunk())

    assert response.status_code == 200
    payload = response.json()
    assert payload.get("source_ref", payload.get("sourceRef")) == source_ref
    assert payload.get("source_revision", payload.get("sourceRevision")) == revision
    assert payload.get("workspace_revision", payload.get("workspaceRevision")) == workspace_revision
    assert payload["scan_completeness"] == "COMPLETE"
    chunks = payload["chunks"]
    bindings = payload.get("provenance_bindings", payload.get("provenanceBindings"))
    assert len(bindings) == len(chunks)
    for chunk, binding in zip(chunks, bindings, strict=True):
        assert binding.get("source_ref", binding.get("sourceRef")) == source_ref
        assert binding.get("source_revision", binding.get("sourceRevision")) == revision
        assert binding.get("workspace_revision", binding.get("workspaceRevision")) == workspace_revision
        assert binding.get("node_id", binding.get("nodeId")) == chunk.get(
            "upstream_node_id", chunk.get("upstreamNodeId")
        )
        assert chunk.get("cst_token_span_status") == "COMPLETE"
        token_spans = chunk.get("cst_token_spans")
        assert isinstance(token_spans, list)
        assert token_spans
        assert binding["status"] == "BOUND_OBSERVATION"
        assert binding["parser_engine"] == payload["engine"]
        assert binding["parser_version"] == payload["engine_version"]
        assert binding["cst_parser_engine"] == chunk["cst_parser_engine"]
        assert binding["cst_parser_version"] == chunk["cst_parser_version"]
        assert binding["workspace_revision_status"] == "CALLER_SUPPLIED_NOT_ADMITTED"
        assert binding["byte_start"] == chunk["start_byte"]
        assert binding["byte_end"] == chunk["end_byte"]
        assert len(binding["provenance_digest"]) == 64
        for token in token_spans:
            assert chunk["start_byte"] <= token["byte_start"] < token["byte_end"] <= chunk["end_byte"]
            token_bytes = source.encode("utf-8")[token["byte_start"]:token["byte_end"]]
            assert hashlib.sha256(token_bytes).hexdigest() == token["text_sha256"]


def test_cst_tokens_are_real_tree_sitter_leaf_spans_and_revision_bound():
    source_bytes = b"def retry_job():\n    return True\n"
    source = source_bytes.decode("utf-8")
    parser = legacy.get_parser("python")
    root = parser.parse(source_bytes).root_node
    node = next(item for item in root.named_children if item.type == "function_definition")
    spans, status = _cst_concrete_token_spans_v1(
        source_bytes,
        _index_syntax_nodes(root),
        node.type,
        node.start_byte,
        node.end_byte,
        "retry_job",
    )

    assert status == "COMPLETE"
    assert spans
    token_texts = [source_bytes[item.byte_start:item.byte_end].decode("utf-8") for item in spans]
    assert "def" in token_texts
    assert "retry_job" in token_texts
    assert all(item.byte_end > item.byte_start for item in spans)
    assert all(item.text_sha256 == hashlib.sha256(source_bytes[item.byte_start:item.byte_end]).hexdigest() for item in spans)

    first = spans[0]
    chunk = AstEvidenceChunkV2(
        upstream_node_id="native-node-17",
        node_type=node.type,
        kind="function",
        start_byte=node.start_byte,
        end_byte=node.end_byte,
        start_line=1,
        start_column=0,
        end_line=2,
        end_column=16,
        cst_token_spans=spans,
        cst_token_span_status=status,
        cst_parser_engine="tree-sitter-language-pack",
        cst_parser_version=legacy._package_version("tree-sitter-language-pack", "tree_sitter_language_pack"),
    )
    identity = {
        "source_ref": "repo:root/retry.py",
        "source_revision": "sha256:" + hashlib.sha256(source_bytes).hexdigest(),
        "workspace_revision": "sha256:" + "a" * 64,
        "parser_engine": "tree-sitter-language-pack",
        "parser_version": "fixture-tested",
        "chunks": [chunk],
        "source_bytes": source_bytes,
    }
    binding = build_ast_chunk_provenance_bindings_v1(**identity)[0]
    changed_chunk = chunk.model_copy(update={
        "cst_token_spans": [*spans[1:], first.model_copy(update={"byte_start": first.byte_start + 1})],
    })
    changed_binding = build_ast_chunk_provenance_bindings_v1(
        **{**identity, "chunks": [changed_chunk]}
    )[0]

    assert binding.status == "BOUND_OBSERVATION"
    assert binding.provenance_digest is not None
    assert changed_binding.provenance_digest != binding.provenance_digest


def test_ast_chunk_provenance_digest_binds_all_required_observation_identity():
    source_bytes = b"def retry_job():\n    return True\n"
    revision = "sha256:" + hashlib.sha256(source_bytes).hexdigest()
    chunk = AstEvidenceChunkV2(
        upstream_node_id="native-node-17",
        node_type="function_definition",
        kind="function",
        start_byte=0,
        end_byte=len(source_bytes),
        start_line=1,
        start_column=0,
        end_line=2,
        end_column=16,
    )
    identity = {
        "source_ref": "repo:root/retry.py",
        "source_revision": revision,
        "workspace_revision": "sha256:" + "a" * 64,
        "parser_engine": "treesitter-chunker",
        "parser_version": "1.2.3",
        "chunks": [chunk],
        "source_bytes": source_bytes,
    }

    binding = build_ast_chunk_provenance_bindings_v1(**identity)[0]

    assert binding.status == "BOUND_OBSERVATION"
    assert binding.provenance_digest is not None
    assert binding.node_id == "native-node-17"
    assert binding.workspace_revision_status == "CALLER_SUPPLIED_NOT_ADMITTED"
    assert binding.missing_fields == []
    changed = build_ast_chunk_provenance_bindings_v1(
        **{**identity, "workspace_revision": "sha256:" + "b" * 64}
    )[0]
    assert changed.provenance_digest != binding.provenance_digest


def test_ast_chunk_provenance_refuses_missing_caller_or_native_identity():
    source_bytes = b"def retry_job():\n    return True\n"
    revision = "sha256:" + hashlib.sha256(source_bytes).hexdigest()
    chunk = AstEvidenceChunkV2(
        node_type="function_definition",
        kind="function",
        start_byte=0,
        end_byte=len(source_bytes),
        start_line=1,
        start_column=0,
        end_line=2,
        end_column=16,
    )

    binding = build_ast_chunk_provenance_bindings_v1(
        source_ref=None,
        source_revision=revision,
        workspace_revision=None,
        parser_engine="tree-sitter-language-pack",
        parser_version="1.2.3",
        chunks=[chunk],
        source_bytes=source_bytes,
    )[0]

    assert binding.status == "INCOMPLETE_BINDING"
    assert binding.provenance_digest is None
    assert binding.missing_fields == ["sourceRef", "workspaceRevision", "nativeNodeId"]


def test_ast_chunk_provenance_does_not_treat_opaque_source_revision_as_verified():
    source_bytes = b"def retry_job():\n    return True\n"
    chunk = AstEvidenceChunkV2(
        upstream_node_id="native-node-17",
        node_type="function_definition",
        kind="function",
        start_byte=0,
        end_byte=len(source_bytes),
        start_line=1,
        start_column=0,
        end_line=2,
        end_column=16,
    )

    binding = build_ast_chunk_provenance_bindings_v1(
        source_ref="repo:root/retry.py",
        source_revision="git:abc123",
        workspace_revision="sha256:" + "a" * 64,
        parser_engine="treesitter-chunker",
        parser_version="1.2.3",
        chunks=[chunk],
        source_bytes=source_bytes,
    )[0]

    assert binding.status == "INCOMPLETE_BINDING"
    assert binding.provenance_digest is None
    assert "verifiedSourceRevision" in binding.missing_fields


def test_ast_evidence_chunk_requires_valid_upstream_chunk_id():
    valid = {
        "upstream_chunk_id": "4a336c00064ef7a12cbeda4c7180f029c3426d6c",
        "node_type": "snippet_statement",
        "kind": "fragment",
        "start_byte": 130,
        "end_byte": 234,
        "start_line": 7,
        "start_column": 0,
        "end_line": 11,
        "end_column": 0,
    }
    assert AstEvidenceChunk.model_validate(valid).upstream_chunk_id == valid["upstream_chunk_id"]

    for invalid_id in (None, "", "bad id", "bad#id"):
        with pytest.raises(ValidationError):
            AstEvidenceChunk.model_validate({**valid, "upstream_chunk_id": invalid_id})


def test_clean_tree_sitter_fallbacks_emit_observations_without_upstream_ids():
    fixtures = [
        ("powershell", "fixture.ps1", "$Name = 'x'"),
        ("proto", "user.proto", 'syntax = "proto3"; message User { string id = 1; }'),
        ("bash", "build.sh", '#!/usr/bin/env bash\nset -e\necho "ok"'),
    ]

    for language, path, source in fixtures:
        source_bytes = source.encode("utf-8")
        revision = "sha256:" + hashlib.sha256(source_bytes).hexdigest()
        result = _native_ast_evidence(
            AstChunkRequest(
                source=source,
                language=language,
                filePath=path,
                sourceRevision=revision,
            )
        )

        assert result.engine == "tree-sitter-language-pack"
        assert result.syntax_status == "CLEAN"
        assert result.scan_completeness == "COMPLETE"
        assert result.chunks
        for chunk in result.chunks:
            span = source_bytes[chunk.start_byte:chunk.end_byte]
            assert span
            span.decode("utf-8")
            assert chunk.upstream_node_id is None
            assert chunk.upstream_symbol_id is None
            assert chunk.upstream_chunk_id is None


def test_tree_sitter_fallback_abstains_when_syntax_has_errors():
    fixtures = [
        ("bash", "bad.sh", "if then\necho broken\nfi\n"),
        ("proto", "bad.proto", 'syntax = "proto3"; message { broken'),
        ("yaml", "bad.yaml", "a: [unterminated\n"),
    ]

    for language, path, source in fixtures:
        revision = "sha256:" + hashlib.sha256(source.encode("utf-8")).hexdigest()
        result = _native_ast_evidence(
            AstChunkRequest(
                source=source,
                language=language,
                filePath=path,
                sourceRevision=revision,
            )
        )

        assert result.engine == "treesitter-chunker"
        assert result.syntax_status == "RECOVERED_WITH_ERRORS"
        assert result.scan_completeness == "PARTIAL_AST_FAILED"
        assert result.scan_failure == "NO_STRUCTURAL_CHUNKS"
        assert not result.chunks


def test_all_eight_new_language_routes_have_clean_v2_fixtures():
    fixtures = [
        ("sql", "fixture.sql", "CREATE TABLE items (id INTEGER PRIMARY KEY);"),
        ("powershell", "fixture.ps1", "$Name = 'x'"),
        ("proto", "user.proto", 'syntax = "proto3"; message User { string id = 1; }'),
        ("bash", "build.sh", '#!/usr/bin/env bash\nset -e\necho "ok"'),
        ("yaml", "config.yaml", "version: 1\nlanguage: yaml\n"),
        ("c", "main.c", "int main(void) { return 0; }"),
        ("cpp", "main.cpp", "int main() { return 0; }"),
        ("toml", "Cargo.toml", '[package]\nname = "demo"\nversion = "1.0"'),
    ]

    for language, path, source in fixtures:
        source_bytes = source.encode("utf-8")
        revision = "sha256:" + hashlib.sha256(source_bytes).hexdigest()
        result = _native_ast_evidence(
            AstChunkRequest(
                source=source,
                language=language,
                filePath=path,
                sourceRevision=revision,
            )
        )

        assert result.syntax_status == "CLEAN", language
        assert result.scan_completeness == "COMPLETE", language
        assert result.chunks, language
        for chunk in result.chunks:
            span = source_bytes[chunk.start_byte:chunk.end_byte]
            assert span, language
            span.decode("utf-8")


def test_v2_cpp_macro_function_declarations_keep_exact_original_spans():
    source = """#define ATLAS_GEMM_API
extern "C" {
ATLAS_GEMM_API int atlasGemm(int value);
ATLAS_GEMM_API int atlasGemmCpuF32(float value);
}
"""
    source_bytes = source.encode("utf-8")
    revision = "sha256:" + hashlib.sha256(source_bytes).hexdigest()

    result = _native_ast_evidence(
        AstChunkRequest(
            source=source,
            language="cpp",
            filePath="gemm_contract.h",
            sourceRevision=revision,
        )
    )

    declarations = [chunk for chunk in result.chunks if chunk.name in {"atlasGemm", "atlasGemmCpuF32"}]
    assert {chunk.name for chunk in declarations} == {"atlasGemm", "atlasGemmCpuF32"}
    assert len(declarations) == 2
    assert result.scan_completeness == "COMPLETE"
    assert result.syntax_status == "RECOVERED_WITH_ERRORS"
    expected = {
        "atlasGemm": "ATLAS_GEMM_API int atlasGemm(int value);",
        "atlasGemmCpuF32": "ATLAS_GEMM_API int atlasGemmCpuF32(float value);",
    }
    for chunk in declarations:
        assert source_bytes[chunk.start_byte:chunk.end_byte].decode("utf-8").strip() == expected[chunk.name]
        assert chunk.upstream_symbol_id is None
        assert chunk.upstream_node_id is None


def test_v2_cpp_include_emits_exact_unresolved_import_observation():
    source = '#include "local/header.h"\nint run() { return 0; }\n'
    source_bytes = source.encode("utf-8")
    revision = "sha256:" + hashlib.sha256(source_bytes).hexdigest()

    result = _native_ast_evidence(
        AstChunkRequest(
            source=source,
            language="cpp",
            filePath="src/run.cpp",
            sourceRevision=revision,
        )
    )

    includes = [chunk for chunk in result.chunks if "local/header.h" in chunk.imports]
    assert len(includes) == 1
    include = includes[0]
    assert source_bytes[include.start_byte:include.end_byte] == b'#include "local/header.h"\n'
    assert include.kind == "import"
    edge = next(edge for edge in result.edges if edge.type == "IMPORTS" and edge.to_evidence_key == "local/header.h")
    assert edge.resolved is False
    assert edge.resolution == "syntax_only"
