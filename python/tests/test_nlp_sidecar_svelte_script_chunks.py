"""Svelte script functions become chunks whose byte spans index the original .svelte file."""
import hashlib

import pytest

sidecar = pytest.importorskip("miniforge_nlp_sidecar")
# The container serves the v2 facade through the OAK app, so every case runs there too.
served = pytest.importorskip("miniforge_nlp_sidecar_oak")
served_v2 = pytest.importorskip("miniforge_nlp_sidecar_v2")


@pytest.fixture(params=["legacy", "served"])
def ast_chunk(request):
    if request.param == "legacy":
        return sidecar.ast_chunk
    return lambda req: served_v2.ast_chunk(req, include_helpers=False, include_tensor_features=False, max_helper_chunks=256)

SOURCE = (
    '<h1>caf\u00e9 \U0001F600</h1>\n'
    '<script lang="ts">\n'
    'let a = $state(0);\n'
    'function bump() { a += 1; }\n'
    '</script>\n'
    '<button onclick={bump}>x</button>\n'
)


@pytest.mark.skipif(not sidecar.TREESITTER_CHUNKER_AVAILABLE, reason="treesitter-chunker not installed")
def test_script_function_span_matches_original_bytes(ast_chunk):
    response = ast_chunk(sidecar.AstChunkRequest(
        source=SOURCE,
        sourceRevision="sha256:" + hashlib.sha256(SOURCE.encode("utf-8")).hexdigest(),
        language="svelte",
        sourceRef="x.svelte",
        filePath="x.svelte",
    ))
    functions = [c for c in response.chunks if c.node_type == "function_declaration"]
    assert len(functions) == 1
    span = SOURCE.encode("utf-8")[functions[0].start_byte:functions[0].end_byte]
    assert span == b"function bump() { a += 1; }"
    assert functions[0].start_line == 4
    handlers = [e for e in response.edges if e.resolution == "template_handler"]
    assert [e.to_evidence_key for e in handlers] == [functions[0].upstream_chunk_id]
    start, end = handlers[0].occurrence_byte_spans[0]
    assert SOURCE.encode("utf-8")[start:end] == b"bump"


@pytest.mark.skipif(not sidecar.TREESITTER_CHUNKER_AVAILABLE, reason="treesitter-chunker not installed")
def test_inline_handlers_link_direct_calls_only(ast_chunk):
    source = (
        "<script>\nfunction go(x){}\nfunction stop(){}\n</script>\n"
        "<!-- <b onclick={go}> -->\n"
        "<p onclick={() => go('\u00e9')} onblur={(stop) => stop()} oninput={() => api.go()} value={go}>x</p>\n"
    )
    response = ast_chunk(sidecar.AstChunkRequest(
        source=source,
        sourceRevision="sha256:" + hashlib.sha256(source.encode("utf-8")).hexdigest(),
        language="svelte",
        sourceRef="y.svelte",
        filePath="y.svelte",
    ))
    handlers = [e for e in response.edges if e.resolution == "template_handler"]
    assert [e.type for e in handlers] == ["CALLS"]
    start, end = handlers[0].occurrence_byte_spans[0]
    assert source.encode("utf-8")[start:end] == b"go"
    assert start > source.encode("utf-8").index(b"<p ")


@pytest.mark.skipif(not sidecar.TREESITTER_CHUNKER_AVAILABLE, reason="treesitter-chunker not installed")
def test_crlf_source_spans_match_original_bytes(ast_chunk):
    source = SOURCE.replace("\n", "\r\n")
    response = ast_chunk(sidecar.AstChunkRequest(
        source=source,
        sourceRevision="sha256:" + hashlib.sha256(source.encode("utf-8")).hexdigest(),
        language="svelte",
        sourceRef="x.svelte",
        filePath="x.svelte",
    ))
    function = next(c for c in response.chunks if c.node_type == "function_declaration")
    assert source.encode("utf-8")[function.start_byte:function.end_byte] == b"function bump() { a += 1; }"
    assert function.start_line == 4


@pytest.mark.skipif(not sidecar.TREESITTER_CHUNKER_AVAILABLE, reason="treesitter-chunker not installed")
def test_handler_links_from_a_retried_parse_are_labelled(ast_chunk):
    source = "<script>\nfunction go(){}\n</script>\n<p onclick={go}>A & B</p>\n"
    response = ast_chunk(sidecar.AstChunkRequest(
        source=source,
        sourceRevision="sha256:" + hashlib.sha256(source.encode("utf-8")).hexdigest(),
        language="svelte",
        sourceRef="z.svelte",
        filePath="z.svelte",
    ))
    assert [e.resolution for e in response.edges if str(e.resolution).startswith("template_handler")] == ["template_handler_retry"]


@pytest.mark.skipif(not sidecar.TREESITTER_CHUNKER_AVAILABLE, reason="treesitter-chunker not installed")
def test_only_real_exports_are_reported(ast_chunk):
    source = "function hidden() {}\nexport function shown() {}\nconst a = 1;\nexport const { b } = a;\nexport { a as c };\n"
    assert sidecar._exported_names(source, "typescript") == {"shown", "b", "a", "c"}
    response = ast_chunk(sidecar.AstChunkRequest(
        source=source,
        sourceRevision="sha256:" + hashlib.sha256(source.encode("utf-8")).hexdigest(),
        language="typescript",
        sourceRef="e.ts",
        filePath="e.ts",
    ))
    targets = {e.to_evidence_key for e in response.edges if e.type == "EXPORTS"}
    assert "hidden" not in targets


def test_served_app_exposes_cluster_candidates():
    assert "/cluster/candidates" in served.app.openapi()["paths"]
